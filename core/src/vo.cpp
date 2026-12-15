// Visual odometry behind the tracker handle (see vo.h). Parameter names and values follow DEFAULT_CONFIG of
// prototypes/visual-tracking/src/tracker.ts; the step numbers in comments are those of VisualTracker.process.
#include "vo.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <new>

#include "ar_map/vision.h"
#include "ba_internal.h"
#include "reloc.h"
#include "vision_internal.h"

namespace ar_map_internal {
namespace {

// tracker.ts DEFAULT_CONFIG
constexpr int kLevels = 3;
constexpr int kKltRadius = 4;
constexpr int kTplRadius = 5;            // AffineTemplate default
constexpr uint32_t kMaxTracks = 160;
constexpr uint32_t kMaxLandmarks = 3000;
constexpr double kCellFrac = 1.0 / 13;
constexpr uint32_t kMinInliers = 20;
constexpr uint32_t kLimitedInliers = 8;
constexpr double kAssumedSigmaPx = 0.5;
constexpr double kMaxRelStd = 0.02;
constexpr double kLimitedMapFactor = 3.5;
constexpr double kReprojPx = 2;
constexpr double kMinParallaxDeg = 3;
constexpr double kMaxTriDepthM = 20;
constexpr double kMarkerWeight = 30;  // tracker.ts uses 10; at 320 px 30 is better over 3 noise seeds (docs/native-tracker.md)
constexpr double kMinMarkerSidePx = 14;
constexpr double kMaxMarkerRmsPx = 1.5;
constexpr int64_t kMarkerGapUs = 400000;
constexpr int64_t kMaxPredictUs = 250000;
constexpr double kConflictGateM = 0.15, kConflictGatePerM = 0.15;
constexpr double kConflictGateDeg = 6, kConflictGateDegPerM = 3;
// Local bundle adjustment (tracker.ts localBA; no gyroscope here, so a turn alone never makes a window frame).
constexpr uint32_t kBaWindow = 8;
constexpr double kBaMinMoveM = 0.1;
constexpr int64_t kBaMaxGapUs = 700000;
constexpr double kBaMaxStepM = 0.05, kBaMaxStepDeg = 2;
constexpr uint32_t kBaIterations = 5;
constexpr uint32_t kBaMaxPoints = kBaWindow * kMaxTracks, kBaMaxObs = kBaWindow * kMaxTracks;
// Relocalisation by descriptors when lost (tracker.ts relocalize, in-session: one image scale).
constexpr uint32_t kRelocEvery = 2;
constexpr uint32_t kRelocMaxCorners = 300;
constexpr int kRelocMaxDist = 70;
constexpr double kRelocRatio = 0.85;
constexpr uint32_t kRelocMaxIterations = 400;
constexpr double kPi = 3.141592653589793;
constexpr double kDeg = kPi / 180;

struct Track {
  double x, y;
  int32_t lm;    // landmark index or -1
  int32_t slot;  // template record
  bool has_birth;
  double bx, by, bT[12];  // first sighting and the pose then (for triangulation)
  int outlier_run;
};

struct Landmark {
  double X[3];
  double A[9], b[3];  // ray accumulator: A = Σ w (I − d dᵀ), b = Σ w (I − d dᵀ) C
  int32_t n_obs, seen, outliers, uses;
  int64_t created_us, last_seen_us;
  uint32_t gen;      // bumped when the slot is reused, so old references can tell
  int32_t ba_pt;     // scratch: point index in the current BA problem, or -1
  int32_t ba_count;  // scratch: window frames that see it
  uint32_t desc[kDescWords];  // brief256-v1 at creation (for relocalisation)
  int64_t recorr_us;  // the reacquisition whose late correction moved it (recorrect_after_reacq), 0: none
  bool alive, anchored;
};

struct BaObs {
  int32_t lm;
  uint32_t gen;
  double x, y;
};

struct BaFrame {
  int64_t us;
  double T[12];
  bool anchored;  // the marker was in view: the frame carries the metric frame
  uint32_t n_obs;
  BaObs obs[kMaxTracks];
};

// ------------------------------------------------------------------ small geometry (T = R row-major, then t)

void mat_mul(const double* A, const double* B, double* C) {
  for (int r = 0; r < 3; r++)
    for (int c = 0; c < 3; c++) C[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c];
}
void mat_mul_bt(const double* A, const double* B, double* C) {  // A · Bᵀ
  for (int r = 0; r < 3; r++)
    for (int c = 0; c < 3; c++) C[r * 3 + c] = A[r * 3] * B[c * 3] + A[r * 3 + 1] * B[c * 3 + 1] + A[r * 3 + 2] * B[c * 3 + 2];
}
void mat_vec(const double* A, const double* v, double* o) {
  for (int r = 0; r < 3; r++) o[r] = A[r * 3] * v[0] + A[r * 3 + 1] * v[1] + A[r * 3 + 2] * v[2];
}
void mat_t_vec(const double* A, const double* v, double* o) {
  for (int r = 0; r < 3; r++) o[r] = A[r] * v[0] + A[3 + r] * v[1] + A[6 + r] * v[2];
}
double dot3(const double* a, const double* b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
double len3(const double* a) { return std::sqrt(dot3(a, a)); }

void center(const double* T, double* c) {  // −Rᵀ t
  mat_t_vec(T, T + 9, c);
  for (int i = 0; i < 3; i++) c[i] = -c[i];
}

double rot_angle(const double* R) {
  const double c = (R[0] + R[4] + R[8] - 1) / 2;
  return std::acos(std::max(-1.0, std::min(1.0, c)));
}

void exp_so3(const double* w, double* R) {
  const double th = len3(w);
  if (th < 1e-12) {
    const double I[9] = {1, -w[2], w[1], w[2], 1, -w[0], -w[1], w[0], 1};
    std::memcpy(R, I, sizeof I);
    return;
  }
  const double k[3] = {w[0] / th, w[1] / th, w[2] / th};
  const double s = std::sin(th), c = 1 - std::cos(th);
  const double K[9] = {0, -k[2], k[1], k[2], 0, -k[0], -k[1], k[0], 0};
  double K2[9];
  mat_mul(K, K, K2);
  for (int i = 0; i < 9; i++) R[i] = (i % 4 == 0 ? 1.0 : 0.0) + s * K[i] + c * K2[i];
}

void log_so3(const double* R, double* w) {
  const double th = rot_angle(R);
  const double v[3] = {R[7] - R[5], R[2] - R[6], R[3] - R[1]};
  if (th < 1e-9) {
    for (int i = 0; i < 3; i++) w[i] = v[i] / 2;
    return;
  }
  const double s = std::sin(th);
  if (s > 1e-6) {
    for (int i = 0; i < 3; i++) w[i] = v[i] * th / (2 * s);
    return;
  }
  // Near π: axis from the diagonal.
  double a[3] = {std::sqrt(std::max(0.0, (R[0] + 1) / 2)), std::sqrt(std::max(0.0, (R[4] + 1) / 2)),
                 std::sqrt(std::max(0.0, (R[8] + 1) / 2))};
  if (R[1] < 0) a[1] = -a[1];
  if (R[2] < 0) a[2] = -a[2];
  for (int i = 0; i < 3; i++) w[i] = a[i] * th;
}

void orthonormalize(double* R) {  // Gram–Schmidt on the rows
  double* a = R;
  double* b = R + 3;
  double* c = R + 6;
  double n = len3(a);
  for (int i = 0; i < 3; i++) a[i] /= n;
  const double d = dot3(a, b);
  for (int i = 0; i < 3; i++) b[i] -= d * a[i];
  n = len3(b);
  for (int i = 0; i < 3; i++) b[i] /= n;
  c[0] = a[1] * b[2] - a[2] * b[1];
  c[1] = a[2] * b[0] - a[0] * b[2];
  c[2] = a[0] * b[1] - a[1] * b[0];
}

// geometry.ts rtExtrapolate: the motion prev → last, repeated alpha times.
void rt_extrapolate(const double* prev, const double* last, double alpha, double* out) {
  double dR[9], w[3], Rs[9];
  mat_mul_bt(last, prev, dR);
  double Rp[3];
  mat_vec(dR, prev + 9, Rp);
  const double dt[3] = {last[9] - Rp[0], last[10] - Rp[1], last[11] - Rp[2]};
  log_so3(dR, w);
  for (double& v : w) v *= alpha;
  exp_so3(w, Rs);
  mat_mul(Rs, last, out);
  orthonormalize(out);
  double Rt[3];
  mat_vec(Rs, last + 9, Rt);
  for (int i = 0; i < 3; i++) out[9 + i] = Rt[i] + dt[i] * alpha;
}

// geometry.ts rtInterpolate: rotation along the geodesic, camera centre linearly.
void rt_interpolate(const double* A, const double* B, double s, double* out) {
  double dR[9], w[3], Rs[9];
  mat_mul_bt(B, A, dR);
  log_so3(dR, w);
  for (double& v : w) v *= s;
  exp_so3(w, Rs);
  mat_mul(Rs, A, out);
  orthonormalize(out);
  double ca[3], cb[3], c[3], Rc[3];
  center(A, ca);
  center(B, cb);
  for (int i = 0; i < 3; i++) c[i] = ca[i] * (1 - s) + cb[i] * s;
  mat_vec(out, c, Rc);
  for (int i = 0; i < 3; i++) out[9 + i] = -Rc[i];
}

void rt_inverse(const double* T, double* out) {
  for (int r = 0; r < 3; r++)
    for (int c = 0; c < 3; c++) out[r * 3 + c] = T[c * 3 + r];
  center(T, out + 9);
}

void rt_compose(const double* A, const double* B, double* out) {  // A ∘ B
  double R[9], t[3];
  mat_mul(A, B, R);
  mat_vec(A, B + 9, t);
  std::memcpy(out, R, sizeof R);
  for (int i = 0; i < 3; i++) out[9 + i] = t[i] + A[9 + i];
}

void rt_apply(const double* T, const double* X, double* out) {
  mat_vec(T, X, out);
  for (int i = 0; i < 3; i++) out[i] += T[9 + i];
}

void rt_distance(const double* A, const double* B, double* dt, double* dr) {
  double ca[3], cb[3], R[9];
  center(A, ca);
  center(B, cb);
  const double d[3] = {ca[0] - cb[0], ca[1] - cb[1], ca[2] - cb[2]};
  *dt = len3(d);
  mat_mul_bt(A, B, R);
  *dr = rot_angle(R);
}

bool project(const double* K, const double* T, const double* X, double min_z, double* u, double* v, double* z) {
  double c[3];
  rt_apply(T, X, c);
  if (!(c[2] >= min_z)) return false;
  *u = K[0] * c[0] / c[2] + K[2];
  *v = K[1] * c[1] / c[2] + K[3];
  *z = c[2];
  return std::isfinite(*u) && std::isfinite(*v);
}

bool in_image(uint32_t w, uint32_t h, double x, double y, double border) {
  return x >= border && y >= border && x < w - border && y < h - border;
}

// Unit viewing ray of pixel p in map axes.
void ray_in_map(const double* K, const double* T, double x, double y, double* d) {
  double b[3] = {(x - K[2]) / K[0], (y - K[3]) / K[1], 1};
  const double n = len3(b);
  for (double& v : b) v /= n;
  mat_t_vec(T, b, d);
}

bool solve3(const double* A, const double* b, double* x) {  // Cramer, symmetric or not
  const double det = A[0] * (A[4] * A[8] - A[5] * A[7]) - A[1] * (A[3] * A[8] - A[5] * A[6]) + A[2] * (A[3] * A[7] - A[4] * A[6]);
  if (!(std::fabs(det) > 1e-18)) return false;
  for (int k = 0; k < 3; k++) {
    double M[9];
    std::memcpy(M, A, sizeof M);
    for (int r = 0; r < 3; r++) M[r * 3 + k] = b[r];
    x[k] = (M[0] * (M[4] * M[8] - M[5] * M[7]) - M[1] * (M[3] * M[8] - M[5] * M[6]) + M[2] * (M[3] * M[7] - M[4] * M[6])) / det;
  }
  return std::isfinite(x[0]) && std::isfinite(x[1]) && std::isfinite(x[2]);
}

// Smallest eigenvalue of a symmetric 3×3 matrix (trigonometric closed form).
double min_eigen_sym3(const double* A) {
  const double p1 = A[1] * A[1] + A[2] * A[2] + A[5] * A[5];
  const double q = (A[0] + A[4] + A[8]) / 3;
  if (p1 < 1e-30) return std::min(A[0], std::min(A[4], A[8]));
  const double p2 = (A[0] - q) * (A[0] - q) + (A[4] - q) * (A[4] - q) + (A[8] - q) * (A[8] - q) + 2 * p1;
  const double p = std::sqrt(p2 / 6);
  double B[9];
  for (int i = 0; i < 9; i++) B[i] = (A[i] - (i % 4 == 0 ? q : 0)) / p;
  const double r = (B[0] * (B[4] * B[8] - B[5] * B[7]) - B[1] * (B[3] * B[8] - B[5] * B[6]) + B[2] * (B[3] * B[7] - B[4] * B[6])) / 2;
  const double phi = r <= -1 ? kPi / 3 : r >= 1 ? 0 : std::acos(r) / 3;
  return q + 2 * p * std::cos(phi + 2 * kPi / 3);
}

}  // namespace

struct Vo {
  uint32_t max_w, max_h;
  double marker_size;

  // Pyramids: two slots of kLevels levels each; `cur` is the latest frame.
  float* pyr[2];
  int32_t dims[2][2 * kLevels];
  uint32_t levels[2];
  int cur;
  bool has_prev;

  Track* tracks;
  uint32_t n_tracks;
  Landmark* lms;
  uint32_t n_lm_used;  // high-water mark of the landmark array
  uint32_t n_lm_alive;
  double* tpl;  // kMaxTracks template records
  uint32_t tpl_rs;
  int32_t* free_slots;
  uint32_t n_free;

  // Scratch (sized in vo_create).
  double* klt_buf;
  double *pts, *guesses, *klt_out;
  uint8_t* klt_ok;
  void* corner_scratch;
  double* corner_out;
  uint32_t corner_cap;
  uint8_t* occ;
  double *pX, *pp, *pw, *pdepth;
  uint8_t* pinl;
  int32_t* pidx;  // track index of each mapped correspondence

  // Local BA window (ring in order: oldest first) and the problem buffers.
  BaFrame* ba;
  uint32_t n_ba;
  double* ba_poses;
  uint8_t* ba_pose_fixed;
  double* ba_points;
  uint8_t* ba_point_fixed;
  int32_t* ba_point_lm;
  int32_t* ba_obs_idx;
  double* ba_obs_xy;
  void* ba_scratch;
  size_t ba_scratch_cap;

  // Blurred level 0 for descriptors (computed at most once per frame) and relocalisation buffers.
  float* blurred;
  float* blur_tmp;
  bool blurred_valid;
  uint32_t* q_desc;
  double* q_xy;
  uint32_t* t_desc;
  int32_t* t_ids;
  int32_t* match_scratch;
  DescMatch* matches;
  double *r_X, *r_p, *r_w, *r_depth, *r_bear;
  uint8_t* r_inl;
  uint32_t lost_frames;
  Rng rng;

  // Motion and session state.
  bool initialized;
  bool has_last, has_prev_pose;
  // Gyroscope rotation accumulated from the last posed frame to the previous frame (valid while every frame since
  // then came with gyroscope data).
  double gyro_acc[9];
  bool gyro_acc_ok;
  double lastT[12], prevT[12];
  int64_t last_us, prev_us, last_frame_us;
  bool has_frame_ts;
  int64_t last_marker_us;
  // Last reacquisition (camera time) and the marker sighting before it: points made in between carry the drift.
  int64_t reacq_us, reacq_prev_marker_us;
  double path_since_marker;
  bool was_tracking;
};

namespace {

const float* blurred_level0(Vo* v, const VoFrame& f);

uint32_t corner_cells(uint32_t w, uint32_t h) {
  const uint32_t cell = 10;  // smallest grid cell used (relocalisation: max(10, w/20); new tracks: max(12, w/13))
  return ((w + cell - 1) / cell) * ((h + cell - 1) / cell);
}

void release_track(Vo* v, uint32_t i) {
  Track& t = v->tracks[i];
  if (t.lm >= 0) v->lms[t.lm].uses--;
  v->free_slots[v->n_free++] = t.slot;
  v->tracks[i] = v->tracks[--v->n_tracks];
}

void clear_tracks(Vo* v) {
  while (v->n_tracks) release_track(v, v->n_tracks - 1);
}

void remove_landmark(Vo* v, int32_t id) {
  Landmark& l = v->lms[id];
  if (!l.alive) return;
  l.alive = false;
  v->n_lm_alive--;
  for (uint32_t i = 0; i < v->n_tracks; i++)
    if (v->tracks[i].lm == id) {
      v->tracks[i].lm = -1;
      l.uses--;
    }
}

// A free landmark index, evicting the weakest unused landmark when the map is full (tracker.ts evictLandmarks).
int32_t alloc_landmark(Vo* v) {
  if (v->n_lm_used < kMaxLandmarks) return static_cast<int32_t>(v->n_lm_used++);  // fresh slot: gen 0
  int32_t best = -1;
  for (uint32_t i = 0; i < v->n_lm_used; i++) {
    const Landmark& l = v->lms[i];
    if (!l.alive) return static_cast<int32_t>(i);
    if (l.uses > 0) continue;
    if (best < 0) {
      best = static_cast<int32_t>(i);
      continue;
    }
    const Landmark& b = v->lms[best];
    const int wl = l.seen < 3 ? 0 : 1, wb = b.seen < 3 ? 0 : 1;
    if (wl < wb || (wl == wb && (l.last_seen_us < b.last_seen_us || (l.last_seen_us == b.last_seen_us && l.seen < b.seen))))
      best = static_cast<int32_t>(i);
  }
  if (best >= 0) {
    v->lms[best].alive = false;
    v->n_lm_alive--;
  }
  return best;
}

void add_ray(Landmark& l, const double* K, const double* T, double x, double y) {
  double C[3], d[3];
  center(T, C);
  ray_in_map(K, T, x, y, d);
  const double e[3] = {l.X[0] - C[0], l.X[1] - C[1], l.X[2] - C[2]};
  const double w = 1 / std::max(0.01, dot3(e, e));
  for (int i = 0; i < 3; i++)
    for (int j = 0; j < 3; j++) {
      const double P = (i == j ? 1.0 : 0.0) - d[i] * d[j];
      l.A[i * 3 + j] += w * P;
      l.b[i] += w * P * C[j];
    }
  l.n_obs++;
}

// Pyramid of an 8-bit frame into slot s (image.ts Pyramid.build: copy, then 2× box downsampling).
void build_pyramid(Vo* v, int s, const VoFrame& f) {
  float* d = v->pyr[s];
  const uint32_t w = f.width, h = f.height;
  for (uint32_t y = 0; y < h; y++) {
    const uint8_t* row = f.data + static_cast<size_t>(y) * f.stride;
    float* o = d + static_cast<size_t>(y) * w;
    for (uint32_t x = 0; x < w; x++) o[x] = row[x];
  }
  v->dims[s][0] = static_cast<int32_t>(w);
  v->dims[s][1] = static_cast<int32_t>(h);
  uint32_t n = 1;
  const float* src = d;
  float* dst = d + static_cast<size_t>(w) * h;
  int W = static_cast<int>(w), H = static_cast<int>(h);
  while (n < kLevels && W >= 16 && H >= 16) {
    const int w2 = W >> 1, h2 = H >> 1;
    for (int y = 0; y < h2; y++) {
      const float* r0 = src + static_cast<size_t>(2 * y) * W;
      const float* r1 = r0 + W;
      for (int x = 0; x < w2; x++) {
        const int c = 2 * x;
        dst[y * w2 + x] = 0.25f * (r0[c] + r0[c + 1] + r1[c] + r1[c + 1]);
      }
    }
    v->dims[s][2 * n] = w2;
    v->dims[s][2 * n + 1] = h2;
    src = dst;
    dst += static_cast<size_t>(w2) * h2;
    W = w2;
    H = h2;
    n++;
  }
  v->levels[s] = n;
}

// tracker.ts spawnTracks: a Shi–Tomasi corner per free grid cell, each with its template and birth pose.
void spawn_tracks(Vo* v, const VoFrame& f, const double* T) {
  if (v->n_tracks >= kMaxTracks) return;
  const float* g = v->pyr[v->cur];
  const int w = static_cast<int>(f.width), h = static_cast<int>(f.height);
  const int cell = std::max(12, static_cast<int>(std::lround(w * kCellFrac)));
  const int cols = (w + cell - 1) / cell, rows = (h + cell - 1) / cell;
  std::memset(v->occ, 0, static_cast<size_t>(cols) * rows);
  uint32_t filled = 0;
  for (uint32_t i = 0; i < v->n_tracks; i++) {
    const int cx = static_cast<int>(std::floor(v->tracks[i].x / cell)), cy = static_cast<int>(std::floor(v->tracks[i].y / cell));
    if (cx >= 0 && cy >= 0 && cx < cols && cy < rows && !v->occ[cy * cols + cx]) {
      v->occ[cy * cols + cx] = 1;
      filled++;
    }
  }
  if (filled >= static_cast<uint32_t>(cols * rows)) return;
  const double opts[5] = {static_cast<double>(cell), 2, 60, 10, static_cast<double>(kMaxTracks - v->n_tracks)};
  uint32_t n = 0;
  if (corners_detect(g, w, h, opts, v->occ, v->corner_cap, v->corner_out, &n, v->corner_scratch) != AR_OK) return;
  for (uint32_t i = 0; i < n && v->n_tracks < kMaxTracks && v->n_free; i++) {
    const int32_t slot = v->free_slots[v->n_free - 1];
    const double xy[2] = {v->corner_out[3 * i], v->corner_out[3 * i + 1]};
    ar_tpl_init(g, w, h, kTplRadius, 1, xy, v->tpl, &slot);
    if (v->tpl[static_cast<size_t>(slot) * v->tpl_rs] == 0) continue;  // flat patch: no template
    v->n_free--;
    Track& t = v->tracks[v->n_tracks++];
    t.x = xy[0];
    t.y = xy[1];
    t.lm = -1;
    t.slot = slot;
    t.has_birth = true;
    t.bx = xy[0];
    t.by = xy[1];
    std::memcpy(t.bT, T, sizeof t.bT);
    t.outlier_run = 0;
  }
}

// Step 2: KLT of every track from the previous frame (guess: the mapped point projected through the prediction),
// then the drift-free refinement against the track's own template.
void track_klt(Vo* v, const VoFrame& f, const double* pred) {
  if (!v->n_tracks) return;
  const int p = 1 - v->cur, c = v->cur;
  for (uint32_t i = 0; i < v->n_tracks; i++) {
    const Track& t = v->tracks[i];
    v->pts[2 * i] = t.x;
    v->pts[2 * i + 1] = t.y;
    v->guesses[2 * i] = t.x;
    v->guesses[2 * i + 1] = t.y;
    double u, q, z;
    if (t.lm >= 0 && pred && project(f.K, pred, v->lms[t.lm].X, 1e-6, &u, &q, &z) && in_image(f.width, f.height, u, q, 2)) {
      v->guesses[2 * i] = u;
      v->guesses[2 * i + 1] = q;
    }
  }
  const double opts[5] = {kKltRadius, 15, 14, 0.75, 2};
  if (klt_track(v->pyr[p], v->dims[p], v->levels[p], v->pyr[c], v->dims[c], v->levels[c], v->n_tracks, v->pts, v->guesses,
                opts, v->klt_out, v->klt_ok, v->klt_buf) != AR_OK) {
    clear_tracks(v);
    return;
  }
  const float* g = v->pyr[c];
  const int w = static_cast<int>(f.width), h = static_cast<int>(f.height);
  const double aopts[2] = {12, 8};
  // Walk backwards: release_track moves the last track into the freed place.
  for (uint32_t k = v->n_tracks; k-- > 0;) {
    const double x = v->klt_out[4 * k], y = v->klt_out[4 * k + 1];
    if (!v->klt_ok[k] || !in_image(f.width, f.height, x, y, 3)) {
      release_track(v, k);
      continue;
    }
    Track& t = v->tracks[k];
    const double xy[2] = {x, y};
    double out[3];
    uint8_t ok = 0;
    ar_tpl_align(g, w, h, kTplRadius, 1, xy, v->tpl, &t.slot, aopts, out, &ok);
    if (ok) {
      t.x = out[0];
      t.y = out[1];
      continue;
    }
    // The patch changed too much (scale, occlusion edge): restart the template there.
    t.x = x;
    t.y = y;
    ar_tpl_init(g, w, h, kTplRadius, 1, xy, v->tpl, &t.slot);
    if (v->tpl[static_cast<size_t>(t.slot) * v->tpl_rs] == 0) release_track(v, k);
  }
}

struct Refine {
  bool ok;
  double T[12];
  uint32_t n_inl;
  double rms, rel_std;
};

// Robust refinement over the first n correspondences in pX/pp/pw (inliers to pinl).
Refine refine(Vo* v, const double* K, uint32_t n, const double* init, double inlier_px) {
  Refine r{};
  double H[36], stats[4];
  const double opts[3] = {10, kReprojPx, inlier_px};
  if (pnp_refine(K, n, v->pX, v->pp, v->pw, init, opts, r.T, v->pinl, H, stats, v->pdepth) != AR_OK) return r;
  for (double x : r.T)
    if (!std::isfinite(x)) return r;
  r.ok = true;
  r.n_inl = static_cast<uint32_t>(stats[0]);
  r.rms = stats[1];
  r.rel_std = stats[3];
  return r;
}

void put_corr(Vo* v, uint32_t k, const double* X, double x, double y, double w) {
  v->pX[3 * k] = X[0];
  v->pX[3 * k + 1] = X[1];
  v->pX[3 * k + 2] = X[2];
  v->pp[2 * k] = x;
  v->pp[2 * k + 1] = y;
  v->pw[k] = w;
}

double mean_side_px(const double* c) {
  double s = 0;
  for (int i = 0; i < 4; i++) {
    const int j = (i + 1) & 3;
    s += std::hypot(c[2 * j] - c[2 * i], c[2 * j + 1] - c[2 * i + 1]);
  }
  return s / 4;
}

// tracker.ts correctDriftingLandmarks: spread the correction measured at reacquisition over the points made since
// the marker was last seen, linearly in creation time.
void correct_drifting(Vo* v, const double* voT, const double* trueT, int64_t now) {
  double inv[12], full[12], I[12] = {1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0};
  rt_inverse(trueT, inv);
  rt_compose(inv, voT, full);
  const int64_t t0 = v->last_marker_us;
  const double span = std::max<double>(1, static_cast<double>(now - t0));
  for (uint32_t i = 0; i < v->n_lm_used; i++) {
    Landmark& l = v->lms[i];
    if (!l.alive || l.anchored || l.created_us <= t0) continue;
    const double s = std::min(1.0, std::max(0.0, (l.created_us - t0) / span));
    double D[12], X[3];
    rt_interpolate(I, full, s, D);
    rt_apply(D, l.X, X);
    std::memcpy(l.X, X, sizeof X);
    l.anchored = true;
    // The rays were taken in the drifted frame: restart the accumulator at the corrected point.
    std::memset(l.A, 0, sizeof l.A);
    std::memset(l.b, 0, sizeof l.b);
    l.n_obs = 0;
  }
}

// tracker.ts recorrectAfterReacq: in the first seconds after a reacquisition the map pose may still sit off the marker
// (the joint fit is a compromise when few points were steady). Once, per point: the inliers made while the marker was
// away get inv(marker) ∘ map, so the map follows the marker instead of pulling the pose back.
constexpr int64_t kPostReacqUs = 3000000;
constexpr double kPostReacqGateM = 0.04;
void recorrect_after_reacq(Vo* v, const double* voT, const double* mkT, const uint8_t* inl, uint32_t nm) {
  double dt, dr;
  rt_distance(voT, mkT, &dt, &dr);
  if (dt <= kPostReacqGateM) return;
  double inv[12], full[12];
  rt_inverse(mkT, inv);
  rt_compose(inv, voT, full);
  for (uint32_t i = 0; i < nm; i++) {
    if (!inl[i]) continue;
    const Track& t = v->tracks[v->pidx[i]];
    if (t.lm < 0) continue;
    Landmark& l = v->lms[t.lm];
    if (l.recorr_us == v->reacq_us || l.created_us <= v->reacq_prev_marker_us || l.created_us > v->reacq_us) continue;
    double X[3];
    rt_apply(full, l.X, X);
    std::memcpy(l.X, X, sizeof X);
    l.recorr_us = v->reacq_us;
    l.anchored = true;
    std::memset(l.A, 0, sizeof l.A);
    std::memset(l.b, 0, sizeof l.b);
    l.n_obs = 0;
  }
}

uint32_t drop_drifting(Vo* v) {
  uint32_t n = 0;
  for (uint32_t i = 0; i < v->n_lm_used; i++) {
    const Landmark& l = v->lms[i];
    if (!l.alive || l.anchored || l.created_us <= v->last_marker_us) continue;
    remove_landmark(v, static_cast<int32_t>(i));
    n++;
  }
  return n;
}

// tracker.ts refineLandmark: add the observation to the ray accumulator; move the point once the rays span enough
// angle. Points made with the marker in view only change while it is in view.
void refine_landmark(Vo* v, const double* K, const Track& t, const double* T, bool marker_visible) {
  Landmark& l = v->lms[t.lm];
  if (l.anchored && !marker_visible) return;
  double u, q, z;
  if (!project(K, T, l.X, 1e-6, &u, &q, &z) || std::hypot(u - t.x, q - t.y) > kReprojPx) return;
  add_ray(l, K, T, t.x, t.y);
  if (l.n_obs < 3) return;
  const double e = min_eigen_sym3(l.A);
  const double wsum = l.A[0] + l.A[4] + l.A[8];
  const double s = std::sin(kMinParallaxDeg * kDeg);
  if (e / (wsum / 2) < s * s / 4) return;
  double X[3];
  if (solve3(l.A, l.b, X)) std::memcpy(l.X, X, sizeof X);
}

// tracker.ts extendMap (room parameters): triangulate tracks with enough ray angle since their birth.
uint32_t extend_map(Vo* v, const VoFrame& f, const double* T, bool marker_visible) {
  const double* K = f.K;
  uint32_t created = 0;
  for (uint32_t i = 0; i < v->n_tracks; i++) {
    Track& t = v->tracks[i];
    if (t.lm >= 0) {
      refine_landmark(v, K, t, T, marker_visible);
      continue;
    }
    if (!t.has_birth) {
      // Birth forgotten while lost: the track is (re-)born at this mappable pose.
      t.has_birth = true;
      t.bx = t.x;
      t.by = t.y;
      std::memcpy(t.bT, T, sizeof t.bT);
      continue;
    }
    double da[3], db[3];
    ray_in_map(K, t.bT, t.bx, t.by, da);
    ray_in_map(K, T, t.x, t.y, db);
    const double par = std::acos(std::max(-1.0, std::min(1.0, dot3(da, db)))) / kDeg;
    if (par < kMinParallaxDeg) continue;
    // Two-ray least squares (the accumulator of add_ray with unit weights).
    double A[9] = {0}, b[3] = {0}, ca[3], cb[3], X[3];
    center(t.bT, ca);
    center(T, cb);
    for (int r = 0; r < 2; r++) {
      const double* d = r ? db : da;
      const double* C = r ? cb : ca;
      for (int a = 0; a < 3; a++)
        for (int c = 0; c < 3; c++) {
          const double P = (a == c ? 1.0 : 0.0) - d[a] * d[c];
          A[a * 3 + c] += P;
          b[a] += P * C[c];
        }
    }
    bool good = solve3(A, b, X);
    double ua, va, za, ub, vb, zb;
    if (good) good = project(K, t.bT, X, 0.05, &ua, &va, &za) && project(K, T, X, 0.05, &ub, &vb, &zb);
    if (good) {
      const double ra[3] = {X[0] - ca[0], X[1] - ca[1], X[2] - ca[2]}, rb[3] = {X[0] - cb[0], X[1] - cb[1], X[2] - cb[2]};
      const double cosp = dot3(ra, rb) / (len3(ra) * len3(rb));
      const double tri_par = std::acos(std::max(-1.0, std::min(1.0, cosp))) / kDeg;
      const double reproj = std::max(std::hypot(ua - t.bx, va - t.by), std::hypot(ub - t.x, vb - t.y));
      good = reproj <= 2 * kReprojPx && zb <= kMaxTriDepthM && tri_par >= kMinParallaxDeg * 0.8;
    }
    if (!good) {
      // Not triangulable well (moving object, bad track): the track is re-born here.
      t.bx = t.x;
      t.by = t.y;
      std::memcpy(t.bT, T, sizeof t.bT);
      continue;
    }
    if (!can_describe(static_cast<int>(f.width), static_cast<int>(f.height), t.x, t.y)) continue;
    const int32_t id = alloc_landmark(v);
    if (id < 0) continue;
    Landmark& l = v->lms[id];
    const uint32_t gen = l.gen + 1;
    std::memset(&l, 0, sizeof l);
    l.gen = gen;
    std::memcpy(l.X, X, sizeof X);
    l.alive = true;
    l.anchored = marker_visible;
    l.created_us = f.ts_us;
    l.last_seen_us = f.ts_us;
    l.seen = 1;
    l.uses = 1;
    add_ray(l, K, t.bT, t.bx, t.by);
    add_ray(l, K, T, t.x, t.y);
    describe(blurred_level0(v, f), static_cast<int>(f.width), static_cast<int>(f.height), t.x, t.y, l.desc);
    v->n_lm_alive++;
    t.lm = id;
    created++;
  }
  return created;
}


const float* blurred_level0(Vo* v, const VoFrame& f) {
  if (!v->blurred_valid) {
    blur121x2(v->pyr[v->cur], static_cast<int>(f.width), static_cast<int>(f.height), v->blurred, v->blur_tmp);
    v->blurred_valid = true;
  }
  return v->blurred;
}

// tracker.ts relocalize: corners of this frame described with brief256-v1, matched against every map point, P3P +
// RANSAC; the inlier matches become the new (mapped) tracks.
bool relocalize(Vo* v, const VoFrame& f, double* T, double* stats) {
  const int w = static_cast<int>(f.width), h = static_cast<int>(f.height);
  const float* g = v->pyr[v->cur];
  const int cell = std::max(10, static_cast<int>(std::lround(w / 20.0)));
  const double opts[5] = {static_cast<double>(cell), 2, 60, 18, kRelocMaxCorners};
  uint32_t nc = 0;
  if (corners_detect(g, w, h, opts, nullptr, v->corner_cap, v->corner_out, &nc, v->corner_scratch) != AR_OK) return false;
  const float* bl = blurred_level0(v, f);
  uint32_t nq = 0;
  for (uint32_t i = 0; i < nc && nq < kRelocMaxCorners; i++) {
    const double x = v->corner_out[3 * i], y = v->corner_out[3 * i + 1];
    if (!can_describe(w, h, x, y)) continue;
    describe(bl, w, h, x, y, v->q_desc + kDescWords * nq);
    v->q_xy[2 * nq] = x;
    v->q_xy[2 * nq + 1] = y;
    nq++;
  }
  if (nq < kMinInliers) return false;
  uint32_t nt = 0;
  for (uint32_t i = 0; i < v->n_lm_used; i++) {
    if (!v->lms[i].alive) continue;
    std::memcpy(v->t_desc + kDescWords * nt, v->lms[i].desc, sizeof v->lms[i].desc);
    v->t_ids[nt++] = static_cast<int32_t>(i);
  }
  const uint32_t nm = match_descriptors(v->q_desc, nq, v->t_desc, nt, kRelocMaxDist, kRelocRatio, v->match_scratch, v->matches);
  if (nm < kMinInliers) return false;
  for (uint32_t k = 0; k < nm; k++) {
    const Landmark& l = v->lms[v->t_ids[v->matches[k].t]];
    std::memcpy(v->r_X + 3 * k, l.X, sizeof l.X);
    v->r_p[2 * k] = v->q_xy[2 * v->matches[k].q];
    v->r_p[2 * k + 1] = v->q_xy[2 * v->matches[k].q + 1];
    v->r_w[k] = 1;
  }
  if (!ransac_pnp(f.K, nm, v->r_X, v->r_p, v->r_w, kReprojPx * 1.5, kRelocMaxIterations, kMinInliers, v->rng, T, stats,
                  v->r_inl, v->r_depth, v->r_bear))
    return false;
  // Rebuild tracks: inlier matches become mapped tracks.
  clear_tracks(v);
  for (uint32_t k = 0; k < nm && v->n_tracks < kMaxTracks && v->n_free; k++) {
    if (!v->r_inl[k]) continue;
    const int32_t slot = v->free_slots[v->n_free - 1];
    const double xy[2] = {v->r_p[2 * k], v->r_p[2 * k + 1]};
    ar_tpl_init(g, w, h, kTplRadius, 1, xy, v->tpl, &slot);
    if (v->tpl[static_cast<size_t>(slot) * v->tpl_rs] == 0) continue;
    v->n_free--;
    Track& t = v->tracks[v->n_tracks++];
    t.x = xy[0];
    t.y = xy[1];
    t.lm = v->t_ids[v->matches[k].t];
    v->lms[t.lm].uses++;
    t.slot = slot;
    t.has_birth = false;
    t.outlier_run = 0;
  }
  return true;
}

// tracker.ts localBA: a window of up to 8 frames taken every 10 cm (or 0.7 s), points seen twice in it are free
// unless they carry the metric frame (made with the marker or older than the window); the two oldest frames and
// every frame with the marker are fixed. Returns true and writes T when the adjustment is accepted.
bool local_ba(Vo* v, const double* K, int64_t now, double* T, bool marker_in_view) {
  if (v->n_ba) {
    const BaFrame& last = v->ba[v->n_ba - 1];
    double dt, dr;
    rt_distance(last.T, T, &dt, &dr);
    if (dt < kBaMinMoveM && now - last.us < kBaMaxGapUs) return false;
  }
  if (v->n_ba == kBaWindow) {
    std::memmove(v->ba, v->ba + 1, sizeof(BaFrame) * (kBaWindow - 1));
    v->n_ba--;
  }
  BaFrame& fr = v->ba[v->n_ba++];
  fr.us = now;
  std::memcpy(fr.T, T, sizeof fr.T);
  fr.anchored = marker_in_view;
  fr.n_obs = 0;
  for (uint32_t i = 0; i < v->n_tracks; i++) {
    const Track& t = v->tracks[i];
    if (t.lm < 0) continue;
    const Landmark& l = v->lms[t.lm];
    double u, q, z;
    if (project(K, T, l.X, 1e-6, &u, &q, &z) && std::hypot(u - t.x, q - t.y) <= kReprojPx)
      fr.obs[fr.n_obs++] = BaObs{t.lm, l.gen, t.x, t.y};
  }
  if (marker_in_view || v->n_ba < 4) return false;

  const uint32_t nW = v->n_ba;
  auto valid = [&](const BaObs& o) { return v->lms[o.lm].alive && v->lms[o.lm].gen == o.gen; };
  for (uint32_t i = 0; i < nW; i++)
    for (uint32_t k = 0; k < v->ba[i].n_obs; k++) {
      const BaObs& o = v->ba[i].obs[k];
      v->lms[o.lm].ba_pt = -1;
      v->lms[o.lm].ba_count = 0;
    }
  for (uint32_t i = 0; i < nW; i++)
    for (uint32_t k = 0; k < v->ba[i].n_obs; k++)
      if (valid(v->ba[i].obs[k])) v->lms[v->ba[i].obs[k].lm].ba_count++;
  uint32_t nX = 0, nO = 0, nFree = 0;
  for (uint32_t i = 0; i < nW; i++) {
    const BaFrame& f = v->ba[i];
    std::memcpy(v->ba_poses + 12 * i, f.T, sizeof f.T);
    v->ba_pose_fixed[i] = (i < 2 || f.anchored) ? 1 : 0;
    if (!v->ba_pose_fixed[i]) nFree++;
    for (uint32_t k = 0; k < f.n_obs; k++) {
      const BaObs& o = f.obs[k];
      if (!valid(o)) continue;
      Landmark& l = v->lms[o.lm];
      if (l.ba_pt < 0) {
        l.ba_pt = static_cast<int32_t>(nX);
        std::memcpy(v->ba_points + 3 * nX, l.X, sizeof l.X);
        v->ba_point_fixed[nX] = (l.anchored || l.created_us < v->ba[0].us || l.ba_count < 2) ? 1 : 0;
        v->ba_point_lm[nX] = o.lm;
        nX++;
      }
      v->ba_obs_idx[2 * nO] = static_cast<int32_t>(i);
      v->ba_obs_idx[2 * nO + 1] = l.ba_pt;
      v->ba_obs_xy[2 * nO] = o.x;
      v->ba_obs_xy[2 * nO + 1] = o.y;
      nO++;
    }
  }
  double stats[4];
  const ar_status s = ba_solve_planes(K, nW, v->ba_poses, v->ba_pose_fixed, nX, v->ba_points, v->ba_point_fixed, nO,
                                      v->ba_obs_idx, v->ba_obs_xy, 0, nullptr, nullptr, 0, nullptr, nullptr, kAssumedSigmaPx,
                                      kReprojPx, kBaIterations, stats, v->ba_scratch, v->ba_scratch_cap, nullptr);
  (void)nFree;
  if (s != AR_OK || !(stats[1] < stats[0]) || stats[3] > nO * 0.2) return false;
  // Sanity: a local adjustment nudges; a jump means the window was ill-posed.
  const double* Tn = v->ba_poses + 12 * (nW - 1);
  for (uint32_t i = 0; i < 12 * nW; i++)
    if (!std::isfinite(v->ba_poses[i])) return false;
  for (uint32_t j = 0; j < 3 * nX; j++)
    if (!std::isfinite(v->ba_points[j])) return false;
  double dt, dr;
  rt_distance(v->ba[nW - 1].T, Tn, &dt, &dr);
  if (dt > kBaMaxStepM || dr / kDeg > kBaMaxStepDeg) return false;
  for (uint32_t i = 0; i < nW; i++) {
    std::memcpy(v->ba[i].T, v->ba_poses + 12 * i, sizeof v->ba[i].T);
    orthonormalize(v->ba[i].T);
  }
  for (uint32_t j = 0; j < nX; j++) {
    if (v->ba_point_fixed[j]) continue;
    Landmark& l = v->lms[v->ba_point_lm[j]];
    std::memcpy(l.X, v->ba_points + 3 * j, sizeof l.X);
    // The ray accumulator holds rays from the old poses.
    std::memset(l.A, 0, sizeof l.A);
    std::memset(l.b, 0, sizeof l.b);
    l.n_obs = 0;
  }
  std::memcpy(T, v->ba[nW - 1].T, sizeof v->ba[nW - 1].T);
  return true;
}
}  // namespace

Vo* vo_create(uint32_t max_w, uint32_t max_h, double marker_size_m) {
  Vo* v = static_cast<Vo*>(std::calloc(1, sizeof(Vo)));
  if (!v) return nullptr;
  v->max_w = max_w;
  v->max_h = max_h;
  v->marker_size = marker_size_m;
  const size_t px = static_cast<size_t>(max_w) * max_h;
  const size_t pyr = px + px / 4 + px / 16 + 16;
  v->tpl_rs = ar_tpl_record_size(kTplRadius);
  v->corner_cap = corner_cells(max_w, max_h);
  const uint32_t nc = kMaxTracks + 4;  // pose correspondences: tracks plus the marker corners
  v->pyr[0] = static_cast<float*>(std::calloc(pyr, sizeof(float)));
  v->pyr[1] = static_cast<float*>(std::calloc(pyr, sizeof(float)));
  v->tracks = static_cast<Track*>(std::calloc(kMaxTracks, sizeof(Track)));
  v->lms = static_cast<Landmark*>(std::calloc(kMaxLandmarks, sizeof(Landmark)));
  v->tpl = static_cast<double*>(std::calloc(static_cast<size_t>(kMaxTracks) * v->tpl_rs, sizeof(double)));
  v->free_slots = static_cast<int32_t*>(std::calloc(kMaxTracks, sizeof(int32_t)));
  v->klt_buf = static_cast<double*>(std::calloc(3 * (2 * kKltRadius + 1) * (2 * kKltRadius + 1), sizeof(double)));
  v->pts = static_cast<double*>(std::calloc(2 * kMaxTracks, sizeof(double)));
  v->guesses = static_cast<double*>(std::calloc(2 * kMaxTracks, sizeof(double)));
  v->klt_out = static_cast<double*>(std::calloc(4 * kMaxTracks, sizeof(double)));
  v->klt_ok = static_cast<uint8_t*>(std::calloc(kMaxTracks, 1));
  v->corner_scratch = std::calloc(1, corners_scratch_bytes(static_cast<int32_t>(max_w), static_cast<int32_t>(max_h), 10));
  v->corner_out = static_cast<double*>(std::calloc(3 * static_cast<size_t>(v->corner_cap), sizeof(double)));
  v->occ = static_cast<uint8_t*>(std::calloc(v->corner_cap, 1));
  v->pX = static_cast<double*>(std::calloc(3 * nc, sizeof(double)));
  v->pp = static_cast<double*>(std::calloc(2 * nc, sizeof(double)));
  v->pw = static_cast<double*>(std::calloc(nc, sizeof(double)));
  v->pdepth = static_cast<double*>(std::calloc(nc, sizeof(double)));
  v->pinl = static_cast<uint8_t*>(std::calloc(nc, 1));
  v->pidx = static_cast<int32_t*>(std::calloc(nc, sizeof(int32_t)));
  v->blurred = static_cast<float*>(std::calloc(px + 1, sizeof(float)));
  v->blur_tmp = static_cast<float*>(std::calloc(px + 1, sizeof(float)));
  v->q_desc = static_cast<uint32_t*>(std::calloc(static_cast<size_t>(kDescWords) * kRelocMaxCorners, sizeof(uint32_t)));
  v->q_xy = static_cast<double*>(std::calloc(2 * kRelocMaxCorners, sizeof(double)));
  v->t_desc = static_cast<uint32_t*>(std::calloc(static_cast<size_t>(kDescWords) * kMaxLandmarks, sizeof(uint32_t)));
  v->t_ids = static_cast<int32_t*>(std::calloc(kMaxLandmarks, sizeof(int32_t)));
  v->match_scratch = static_cast<int32_t*>(std::calloc(3 * kRelocMaxCorners + 2 * kMaxLandmarks, sizeof(int32_t)));
  v->matches = static_cast<DescMatch*>(std::calloc(kRelocMaxCorners, sizeof(DescMatch)));
  v->r_X = static_cast<double*>(std::calloc(3 * kRelocMaxCorners, sizeof(double)));
  v->r_p = static_cast<double*>(std::calloc(2 * kRelocMaxCorners, sizeof(double)));
  v->r_w = static_cast<double*>(std::calloc(kRelocMaxCorners, sizeof(double)));
  v->r_depth = static_cast<double*>(std::calloc(kRelocMaxCorners, sizeof(double)));
  v->r_bear = static_cast<double*>(std::calloc(3 * kRelocMaxCorners, sizeof(double)));
  v->r_inl = static_cast<uint8_t*>(std::calloc(kRelocMaxCorners, 1));
  v->ba = static_cast<BaFrame*>(std::calloc(kBaWindow, sizeof(BaFrame)));
  v->ba_poses = static_cast<double*>(std::calloc(12 * kBaWindow, sizeof(double)));
  v->ba_pose_fixed = static_cast<uint8_t*>(std::calloc(kBaWindow, 1));
  v->ba_points = static_cast<double*>(std::calloc(3 * kBaMaxPoints, sizeof(double)));
  v->ba_point_fixed = static_cast<uint8_t*>(std::calloc(kBaMaxPoints, 1));
  v->ba_point_lm = static_cast<int32_t*>(std::calloc(kBaMaxPoints, sizeof(int32_t)));
  v->ba_obs_idx = static_cast<int32_t*>(std::calloc(2 * kBaMaxObs, sizeof(int32_t)));
  v->ba_obs_xy = static_cast<double*>(std::calloc(2 * kBaMaxObs, sizeof(double)));
  v->ba_scratch_cap = ba_scratch_bytes(kBaWindow, kBaMaxPoints, kBaMaxObs, kBaWindow);
  v->ba_scratch = std::calloc(1, v->ba_scratch_cap);
  if (!v->blurred || !v->blur_tmp || !v->q_desc || !v->q_xy || !v->t_desc || !v->t_ids || !v->match_scratch || !v->matches ||
      !v->r_X || !v->r_p || !v->r_w || !v->r_depth || !v->r_bear || !v->r_inl || !v->ba || !v->ba_poses || !v->ba_pose_fixed || !v->ba_points || !v->ba_point_fixed || !v->ba_point_lm ||
      !v->ba_obs_idx || !v->ba_obs_xy || !v->ba_scratch || !v->pyr[0] || !v->pyr[1] || !v->tracks || !v->lms || !v->tpl || !v->free_slots || !v->klt_buf || !v->pts ||
      !v->guesses || !v->klt_out || !v->klt_ok || !v->corner_scratch || !v->corner_out || !v->occ || !v->pX || !v->pp ||
      !v->pw || !v->pdepth || !v->pinl || !v->pidx) {
    vo_destroy(v);
    return nullptr;
  }
  vo_reset(v);
  return v;
}

void vo_destroy(Vo* v) {
  if (!v) return;
  std::free(v->pyr[0]);
  std::free(v->pyr[1]);
  std::free(v->tracks);
  std::free(v->lms);
  std::free(v->tpl);
  std::free(v->free_slots);
  std::free(v->klt_buf);
  std::free(v->pts);
  std::free(v->guesses);
  std::free(v->klt_out);
  std::free(v->klt_ok);
  std::free(v->corner_scratch);
  std::free(v->corner_out);
  std::free(v->occ);
  std::free(v->pX);
  std::free(v->pp);
  std::free(v->pw);
  std::free(v->pdepth);
  std::free(v->pinl);
  std::free(v->pidx);
  std::free(v->ba);
  std::free(v->ba_poses);
  std::free(v->ba_pose_fixed);
  std::free(v->ba_points);
  std::free(v->ba_point_fixed);
  std::free(v->ba_point_lm);
  std::free(v->ba_obs_idx);
  std::free(v->ba_obs_xy);
  std::free(v->ba_scratch);
  std::free(v->blurred);
  std::free(v->blur_tmp);
  std::free(v->q_desc);
  std::free(v->q_xy);
  std::free(v->t_desc);
  std::free(v->t_ids);
  std::free(v->match_scratch);
  std::free(v->matches);
  std::free(v->r_X);
  std::free(v->r_p);
  std::free(v->r_w);
  std::free(v->r_depth);
  std::free(v->r_bear);
  std::free(v->r_inl);
  std::free(v);
}

void vo_reset(Vo* v) {
  v->n_tracks = 0;
  for (uint32_t i = 0; i < kMaxTracks; i++) v->free_slots[i] = static_cast<int32_t>(kMaxTracks - 1 - i);
  v->n_free = kMaxTracks;
  std::memset(v->lms, 0, sizeof(Landmark) * kMaxLandmarks);
  v->n_lm_used = 0;
  v->n_lm_alive = 0;
  v->cur = 0;
  v->has_prev = false;
  v->initialized = false;
  v->has_last = v->has_prev_pose = false;
  v->last_us = v->prev_us = 0;
  v->gyro_acc_ok = false;
  v->has_frame_ts = false;
  v->last_frame_us = 0;
  v->last_marker_us = 0;
  v->reacq_us = v->reacq_prev_marker_us = 0;
  v->path_since_marker = 0;
  v->was_tracking = false;
  v->n_ba = 0;
  v->lost_frames = 0;
  v->rng = Rng{1};  // tracker.ts seed 1
}

void vo_step(Vo* v, const VoFrame& f, VoResult* out) {
  VoResult r{};
  const double* K = f.K;
  VoMarker m{};
  if (f.n_cands == 1 && !f.duplicate) m = f.cands[0];
  // A marker strong enough to define the map frame (tracker.ts: maxMarkerRmsPx, minMarkerSidePx).
  const auto strong = [](const VoMarker& c) { return c.posed && c.rms <= kMaxMarkerRmsPx && mean_side_px(c.corners) >= kMinMarkerSidePx; };
  bool mk = strong(m);
  const bool gap = v->has_frame_ts && f.ts_us - v->last_frame_us > kMaxPredictUs;
  // Gyroscope rotation from the last posed frame to this one.
  double gyro_now[9];
  const bool gyro_now_ok = f.has_gyro && v->has_last && v->gyro_acc_ok;
  if (gyro_now_ok) mat_mul(f.gyro_dR, v->gyro_acc, gyro_now);

  // Pyramid of this frame; the previous one stays usable if the size did not change.
  const int prev_slot = v->cur;
  const int slot = 1 - v->cur;
  build_pyramid(v, slot, f);
  v->blurred_valid = false;
  const bool same_size = v->has_prev && v->dims[prev_slot][0] == static_cast<int32_t>(f.width) &&
                         v->dims[prev_slot][1] == static_cast<int32_t>(f.height);
  v->cur = slot;
  if (!same_size) clear_tracks(v);

  double T[12];
  bool posed = false;

  if (!v->initialized) {
    // 1. Not initialised: wait for a good marker; a weaker one still gives a pose (phase 1 behaviour).
    if (mk) {
      v->initialized = true;
      v->last_marker_us = f.ts_us;
      v->path_since_marker = 0;
      std::memcpy(T, m.T, sizeof T);
      spawn_tracks(v, f, T);
      r.state = m.rms <= 2 ? kVoTracking : kVoLimited;
      r.source = kVoSrcMarker;
      r.marker_used = true;
      r.rms = m.rms;
      r.inliers = 4;
      posed = true;
    } else if (m.posed) {
      std::memcpy(T, m.T, sizeof T);
      r.state = m.rms <= 2 ? kVoTracking : kVoLimited;
      r.source = kVoSrcMarker;
      r.marker_used = true;
      r.rms = m.rms;
      r.inliers = 4;
      posed = true;
    }
  } else {
    // Constant-velocity prediction.
    double pred_buf[12];
    const double* pred = nullptr;
    if (v->has_last) {
      if (v->has_prev_pose && !gap && v->last_us > v->prev_us) {
        const double alpha = std::min(2.0, static_cast<double>(f.ts_us - v->last_us) / static_cast<double>(v->last_us - v->prev_us));
        rt_extrapolate(v->prevT, v->lastT, alpha, pred_buf);
        pred = pred_buf;
      } else {
        pred = v->lastT;
      }
      if (gyro_now_ok) {
        // The gyroscope knows the rotation (also across a gap); the position stays the motion model's.
        double c[3], R[9];
        center(pred, c);
        mat_mul(gyro_now, v->lastT, R);
        if (pred != pred_buf) std::memcpy(pred_buf, pred, sizeof pred_buf);
        std::memcpy(pred_buf, R, sizeof R);
        mat_vec(R, c, pred_buf + 9);
        for (int i = 0; i < 3; i++) pred_buf[9 + i] = -pred_buf[9 + i];
        pred = pred_buf;
      }
    }

    // 2. KLT.
    if (same_size) track_klt(v, f, pred);

    // 3. VO pose from mapped tracks.
    uint32_t nm = 0;
    for (uint32_t i = 0; i < v->n_tracks; i++) {
      const Track& t = v->tracks[i];
      if (t.lm < 0) continue;
      put_corr(v, nm, v->lms[t.lm].X, t.x, t.y, 1);
      v->pidx[nm] = static_cast<int32_t>(i);
      nm++;
    }
    Refine vo{};
    if (nm >= kLimitedInliers && pred) vo = refine(v, K, nm, pred, kReprojPx);
    uint8_t vo_inl[kMaxTracks + 4];
    if (vo.ok) std::memcpy(vo_inl, v->pinl, nm);
    const bool vo_good = vo.ok && vo.n_inl >= kMinInliers && vo.rel_std * kAssumedSigmaPx <= kMaxRelStd;
    const bool vo_limited = vo.ok && vo.n_inl >= kLimitedInliers;

    // Several copies of the marker in view: take the one copy the live map pose agrees with (within the drift gate),
    // if exactly one does; otherwise none.
    if (f.duplicate && vo_limited) {
      const double gate_m = kConflictGateM + kConflictGatePerM * v->path_since_marker;
      const double gate_deg = kConflictGateDeg + kConflictGateDegPerM * v->path_since_marker;
      int agree = 0, pick = -1;
      for (uint32_t c = 0; c < f.n_cands; c++) {
        double dt, dr;
        rt_distance(vo.T, f.cands[c].T, &dt, &dr);
        if (dt <= gate_m && dr / kDeg <= gate_deg) {
          agree++;
          pick = static_cast<int>(c);
        }
      }
      if (agree == 1) {
        m = f.cands[pick];
        mk = strong(m);
      }
    } else if (f.duplicate && pred && !gap && v->lost_frames == 0) {
      // No map pose yet (a young map), but the motion model still knows where the camera is: take the one copy
      // near the predicted pose. Refusing all copies here left the tracker without a pose and dropped the young map
      // (moved-marker: 91 % / 7.7 cm → 100 % / 2.1 cm). After a gap or a lost frame nothing is guessed.
      int agree = 0, pick = -1;
      for (uint32_t c = 0; c < f.n_cands; c++) {
        double dt, dr;
        rt_distance(pred, f.cands[c].T, &dt, &dr);
        if (dt <= kConflictGateM && dr / kDeg <= kConflictGateDeg) {
          agree++;
          pick = static_cast<int>(c);
        }
      }
      if (agree == 1) {
        m = f.cands[pick];
        mk = strong(m);
      }
    }

    // 4. Fusion / state.
    bool conflict = false;
    double ref_n_inl = 0, ref_rel_std = INFINITY;
    const bool reacquire = mk && f.ts_us - v->last_marker_us > kMarkerGapUs;
    if (mk) {
      if (vo_limited) {
        double dt, dr;
        rt_distance(vo.T, m.T, &dt, &dr);
        const double path = v->path_since_marker;
        const double gate_m = kConflictGateM + kConflictGatePerM * path;
        const double gate_deg = kConflictGateDeg + kConflictGateDegPerM * path;
        const bool within = dt <= gate_m && dr / kDeg <= gate_deg;
        const bool plausible = dt <= 3 * gate_m && dr / kDeg <= 3 * gate_deg;
        if (within || (!vo_good && plausible)) {
          // On reacquisition fuse only points that do not carry the drift being measured. With too few of them in
          // view, a lone marker pose is no better a reference than the map (a small marker far away is off by
          // centimetres): fuse everything and let the map follow the marker point by point instead of moving it
          // all at once.
          uint32_t k = 0;
          bool steady_only = reacquire;
          for (int pass = 0; pass < 2; pass++) {
            k = 0;
            for (uint32_t i = 0; i < nm; i++) {
              if (!vo_inl[i]) continue;
              const Landmark& l = v->lms[v->tracks[v->pidx[i]].lm];
              if (steady_only && !l.anchored && l.created_us > v->last_marker_us) continue;
              put_corr(v, k, l.X, v->tracks[v->pidx[i]].x, v->tracks[v->pidx[i]].y, 1);
              k++;
            }
            if (!steady_only || k >= kLimitedInliers) break;
            steady_only = false;
          }
          const double h = v->marker_size / 2;
          const double X[4][3] = {{-h, 0, -h}, {h, 0, -h}, {h, 0, h}, {-h, 0, h}};
          for (int c = 0; c < 4; c++) put_corr(v, k + c, X[c], m.corners[2 * c], m.corners[2 * c + 1], kMarkerWeight);
          const Refine fused = refine(v, K, k + 4, m.T, kReprojPx * 1.5);
          double fused_off = 0, vo_off = 0, unused;
          if (fused.ok) {
            rt_distance(fused.T, m.T, &fused_off, &unused);
            rt_distance(vo.T, m.T, &vo_off, &unused);
          }
          if (fused.ok && fused_off > 1.5 * vo_off + 0.01) {
            // The fit landed farther from the marker than the map pose alone: the drifted points won over the marker
            // corners (large-area reacquisition: map 10 cm off, fused 19 cm). Trust the marker for this frame.
            std::memcpy(T, m.T, sizeof T);
            r.rms = m.rms;
            r.inliers = 4;
          } else if (fused.ok) {
            std::memcpy(T, fused.T, sizeof T);
            r.rms = fused.rms;
            r.inliers = fused.n_inl;
            ref_n_inl = fused.n_inl;
            ref_rel_std = fused.rel_std;
          } else {
            std::memcpy(T, m.T, sizeof T);
            r.rms = m.rms;
            r.inliers = 4;
          }
          r.source = within ? kVoSrcMarkerMap : kVoSrcMarker;
          r.state = kVoTracking;
          r.marker_used = true;
          if (reacquire && steady_only) correct_drifting(v, vo.T, T, f.ts_us);
          if (reacquire) {
            v->reacq_us = f.ts_us;
            v->reacq_prev_marker_us = v->last_marker_us;
          } else if (within && v->reacq_us > 0 && f.ts_us - v->reacq_us <= kPostReacqUs) {
            recorrect_after_reacq(v, vo.T, m.T, vo_inl, nm);
          }
          v->last_marker_us = f.ts_us;
        } else {
          // A confident map disagrees with the marker (moved marker, a copy, or drift beyond the gate): report the
          // map pose, do not correct.
          std::memcpy(T, vo.T, sizeof T);
          r.source = kVoSrcMap;
          r.state = vo_good ? kVoTracking : kVoLimited;
          r.rms = vo.rms;
          r.inliers = vo.n_inl;
          ref_n_inl = vo.n_inl;
          ref_rel_std = vo.rel_std;
          conflict = true;
        }
      } else {
        // No usable map pose: the marker is the fallback.
        std::memcpy(T, m.T, sizeof T);
        r.source = kVoSrcMarker;
        r.state = kVoTracking;
        r.marker_used = true;
        r.rms = m.rms;
        r.inliers = 4;
        if (reacquire) drop_drifting(v);
        v->last_marker_us = f.ts_us;
      }
      posed = true;
    } else if (vo_limited) {
      std::memcpy(T, vo.T, sizeof T);
      r.source = kVoSrcMap;
      r.state = vo_good ? kVoTracking : kVoLimited;
      r.rms = vo.rms;
      r.inliers = vo.n_inl;
      ref_n_inl = vo.n_inl;
      ref_rel_std = vo.rel_std;
      posed = true;
    } else if (m.posed) {
      // A marker too weak to define the map is still better than no pose (limited, nothing mapped from it).
      std::memcpy(T, m.T, sizeof T);
      r.source = kVoSrcMarker;
      r.state = kVoLimited;
      r.marker_used = true;
      r.rms = m.rms;
      r.inliers = 4;
      posed = true;
    }

    // 6. Relocalisation by descriptors when nothing else gives a pose.
    bool reloc = false;
    if (!posed) {
      v->lost_frames++;
      if (v->n_lm_alive >= kMinInliers && v->lost_frames % kRelocEvery == 1) {
        double stats[4];
        if (relocalize(v, f, T, stats)) {
          reloc = true;
          posed = true;
          r.source = kVoSrcReloc;
          r.state = stats[3] * kAssumedSigmaPx <= kMaxRelStd ? kVoTracking : kVoLimited;
          r.rms = stats[1];
          r.inliers = static_cast<uint32_t>(stats[0]);
          ref_n_inl = stats[0];
          ref_rel_std = stats[3];
          v->n_ba = 0;  // a relocalised pose breaks the BA window's chain
        }
      }
    }
    if (posed) v->lost_frames = 0;

    if (posed) {
      if (v->has_last && !gap) {
        double c0[3], c1[3];
        center(T, c1);
        center(v->lastT, c0);
        const double d[3] = {c1[0] - c0[0], c1[1] - c0[1], c1[2] - c0[2]};
        v->path_since_marker += len3(d);
      }
      if (r.marker_used && !conflict) v->path_since_marker = 0;
    }

    // Outlier bookkeeping for mapped tracks (the indices of this frame's correspondences are still valid: no track
    // was added or removed since step 3).
    if (posed && vo.ok && (r.source == kVoSrcMap || r.source == kVoSrcMarkerMap)) {
      for (uint32_t i = 0; i < nm; i++) {
        Track& t = v->tracks[v->pidx[i]];
        if (t.lm < 0) continue;
        Landmark& l = v->lms[t.lm];
        if (vo_inl[i]) {
          t.outlier_run = 0;
          l.seen++;
          l.last_seen_us = f.ts_us;
        } else {
          t.outlier_run++;
          l.outliers++;
          const int32_t id = t.lm;
          if (t.outlier_run >= 2) {
            t.lm = -1;
            l.uses--;
          }
          if (l.outliers > 5 && l.outliers > l.seen) remove_landmark(v, id);
        }
      }
    }

    // 5. Mapping (also in a mildly degraded state, so the map keeps growing as old points leave the view).
    const bool mappable = posed && (r.state == kVoTracking ||
                                    (r.state == kVoLimited && ref_n_inl >= kLimitedInliers + 2 &&
                                     ref_rel_std * kAssumedSigmaPx <= kMaxRelStd * kLimitedMapFactor));
    if (mappable) {
      // 5a. Local bundle adjustment when a new window frame is taken (no marker in view).
      if (vo.ok && !conflict && !reloc && local_ba(v, K, f.ts_us, T, mk)) r.ba = true;
      // With the marker in view, map from the marker-only pose: its errors are independent frame to frame.
      const double* mapT = T;
      if (mk && !conflict) {
        double dt, dr;
        rt_distance(m.T, T, &dt, &dr);
        // tracker.ts maps from the marker pose within 5 cm at 640 px; a marker of the same size in a smaller image
        // is fewer pixels across and its pose proportionally noisier, so the gate shrinks with the image width.
        const double gate_m = std::clamp(0.05 * f.width / 640.0, 0.02, 0.05);
        if (dt < gate_m && dr < 2 * kDeg) mapT = m.T;
      }
      r.new_landmarks = extend_map(v, f, mapT, mapT == m.T);
      spawn_tracks(v, f, mapT);
    } else if (!posed) {
      // Lost: tracks keep following the image; unmapped tracks lose their (unknown) birth pose.
      for (uint32_t i = 0; i < v->n_tracks; i++) v->tracks[i].has_birth = false;
    }
  }

  if (posed) {
    if (v->has_last && !gap) {
      std::memcpy(v->prevT, v->lastT, sizeof v->prevT);
      v->prev_us = v->last_us;
      v->has_prev_pose = true;
    } else {
      v->has_prev_pose = false;
    }
    std::memcpy(v->lastT, T, sizeof v->lastT);
    v->last_us = f.ts_us;
    v->has_last = true;
    const double I[9] = {1, 0, 0, 0, 1, 0, 0, 0, 1};
    std::memcpy(v->gyro_acc, I, sizeof I);
    v->gyro_acc_ok = true;
    std::memcpy(r.T, T, sizeof r.T);
  } else {
    r.state = kVoNone;
    r.source = kVoSrcNone;
    v->has_prev_pose = false;
    v->n_ba = 0;  // a frame without a pose breaks the window's chain
    if (gyro_now_ok) std::memcpy(v->gyro_acc, gyro_now, sizeof gyro_now);
    else v->gyro_acc_ok = false;
  }
  v->has_prev = true;
  v->has_frame_ts = true;
  v->last_frame_us = f.ts_us;
  r.tracks = v->n_tracks;
  r.landmarks = v->n_lm_alive;
  *out = r;
}

}  // namespace ar_map_internal
