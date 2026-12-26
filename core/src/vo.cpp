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
static_assert(kMaxLandmarks == kVoMaxPriorPoints, "vo.h states the prior map capacity");
constexpr double kCellFrac = 1.0 / 13;
constexpr uint32_t kMinInliers = 20;
constexpr uint32_t kLimitedInliers = 8;
constexpr double kAssumedSigmaPx = 0.5;
constexpr double kMaxRelStd = 0.02;
constexpr double kLimitedMapFactor = 3.5;
constexpr double kReprojPx = 2;
constexpr double kMinParallaxDeg = 3;
// Corner threshold (features.ts cornerMinScore): an image darker than the reference on average scores its corners
// lower by the square of that, so the threshold goes down with it, but not into the sensor noise (kNoiseScore * sigma^2);
// above the reference nothing changes. Finding a map again needs its own corners (cornerRefLuma); new tracks do well on
// the strong ones until it is really dark (spawnRefLuma).
constexpr double kCornerMinScore = 60, kCornerMinScoreDark = 5, kCornerRefLuma = 90, kSpawnRefLuma = 60, kNoiseScore = 1.5;
constexpr uint32_t kStarvingTracks = 20;     // fewer mapped tracks than this: the map is running out
constexpr double kStarvingParallaxDeg = 2.5;  // ... and new points may be made from this ray angle (gyro only)
constexpr double kMaxTriDepthM = 20;
// Far scene (tracker.ts farScene*): when the median depth of the tracked map points exceeds kFarSceneDepthM (back
// below 0.7×), mapping takes far points (≥ kFarPointDepthM) from a smaller ray angle and farther away, and accepts a
// poorer limited pose: walking towards points 5–40 m away never gives them 3°, so the room rules stop mapping and the
// tracks die out (a street). Rooms never switch to it.
constexpr double kFarSceneDepthM = 6;
constexpr double kFarPointDepthM = 6;
constexpr double kFarMinParallaxDeg = 1.5;
constexpr double kFarMaxTriDepthM = 60;
// tracker.ts uses 5; native: 8 keeps the pose through the turn at the end of the street on 8/8 noise seeds (5: 6/8).
constexpr double kFarLimitedMapFactor = 8;
// Outdoor mode (AR_TRACKER_CONFIG_OUTDOOR, tracker.ts outdoor): the floor (map y = 0, where the marker lies) as a soft
// prior on free BA points near it, and floor seeding: an unmapped track whose ray meets the floor within
// kFloorSeedMaxM becomes a landmark at once. Off indoors (the prior made rooms worse in tracker.ts's bench).
constexpr double kFloorPriorSigmaM = 0.05;
constexpr double kFloorBandM = 0.3;
constexpr double kFloorMinBelowM = 0.8;
constexpr double kFloorSeedMaxM = 6;
constexpr double kFloorSeedMinDown = 0.14;  // ray at least ~8° below the horizon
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
// With the gyroscope (tracker.ts baGyro): a turn alone also makes a window frame, and consecutive window frames get
// a relative rotation prior from the gyroscope, σ² = (σ_bias·dt)² + σ_noise²·dt + 1e-6.
constexpr double kBaMinTurnDeg = 5;
constexpr double kGyroBiasSigma = 0.003, kGyroNoise = 0.006;
constexpr uint32_t kBaMaxPoints = kBaWindow * kMaxTracks, kBaMaxObs = kBaWindow * kMaxTracks;
// Relocalisation by descriptors when lost (tracker.ts relocalize, in-session: one image scale).
constexpr uint32_t kRelocEvery = 2;
constexpr uint32_t kRelocMaxCorners = 300;
constexpr int kRelocMaxDist = 70;
constexpr double kRelocRatio = 0.85;
constexpr uint32_t kRelocMaxIterations = 400;
// Finding a loaded prior map before the session's first pose (tracker.ts priorRelocScales): the map's descriptors
// were taken from wherever its device stood, and BRIEF does not survive a 1.5× change of scale, so the query corners
// come from five image scales (s > 1 shrinks the image, s < 1 enlarges it), at most 200 per extra scale.
constexpr double kPriorScales[] = {0.64, 0.8, 1, 1.25, 1.56};
constexpr uint32_t kPriorScaleCount = sizeof kPriorScales / sizeof kPriorScales[0];
constexpr uint32_t kRelocMaxScaledCorners = 200;
constexpr uint32_t kRelocMaxQuery = kRelocMaxCorners + (kPriorScaleCount - 1) * kRelocMaxScaledCorners;
// The first pose in that map (tracker.ts priorHypInliers, priorMinPoints, priorWinRatio; find_in_prior_map).
constexpr uint32_t kPriorHypInliers = 8, kPriorMinPoints = 30;
constexpr double kPriorWinRatio = 1.5, kPriorLookupPx = 8;
constexpr int64_t kPriorCreatedUs = -(int64_t{1} << 60);  // older than any frame, without overflow in differences
// Markerless loop closure (tracker.ts tryLoop / applyCorrection; plane-rectified descriptors not ported).
constexpr uint32_t kMaxKeyframes = 600;
constexpr uint32_t kLoopEvery = 4;
constexpr int64_t kLoopMinAgeUs = 8000000;
constexpr double kLoopRadiusM = 8;
constexpr uint32_t kLoopMinInliers = 25;
constexpr double kLoopSearchPx = 40;
constexpr int64_t kLoopCooldownUs = 5000000;
constexpr double kLoopRelStdFactor = 2.5;
constexpr double kLoopGateM = 0.1, kLoopGatePerM = 0.08;
constexpr double kLoopGateDeg = 4, kLoopGateDegPerM = 2;
constexpr uint32_t kLoopConfirm = 3;
constexpr double kLoopAgreeM = 0.03, kLoopAgreeDeg = 1.5;
constexpr double kLoopMinCorrectionM = 0.01;
constexpr double kLoopMinCorrectionSigma = 0.5;
constexpr int64_t kLoopCandsUs = 2000000;
constexpr uint32_t kMaxLoopCands = 16;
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
  int64_t kf;         // keyframe that made it (Vo::next_kf at creation), −1: none
  // Plane-rectified descriptor (plane-desc.ts), when the neighbouring map points show a flat surface around it.
  bool has_plane;
  double pl_u[3], pl_v[3], pl_n[3], pl_s;
  uint32_t pl_desc[kDescWords];
  bool alive, anchored;
  bool prior;  // loaded from a prior map: frozen (never refined, moved or evicted)
};

// Mapping keyframe: a frame that created landmarks, with its pose and the odometer then (pose-graph node).
struct Keyframe {
  int64_t id;
  int64_t us;
  double T[12];
  double odo;
};

struct LoopCand {
  int64_t us;
  double dC[3], dR[3];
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
  bool has_prior;    // gyroscope rotation from the previous window frame known
  double prior_R[9];  // R_this · R_previousᵀ (camera from map) by the gyroscope
  double prior_dt;    // seconds since the previous window frame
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

// Symmetric 3×3 eigen decomposition (cyclic Jacobi): values ascending, vectors as rows of V.
void sym_eigen3(const double* A, double* vals, double* V) {
  double a[9];
  std::memcpy(a, A, sizeof a);
  double v[9] = {1, 0, 0, 0, 1, 0, 0, 0, 1};  // columns are eigenvectors
  for (int sweep = 0; sweep < 30; sweep++) {
    const double off = a[1] * a[1] + a[2] * a[2] + a[5] * a[5];
    if (off < 1e-30) break;
    for (int p = 0; p < 2; p++)
      for (int q = p + 1; q < 3; q++) {
        const double apq = a[p * 3 + q];
        if (std::fabs(apq) < 1e-300) continue;
        const double theta = (a[q * 3 + q] - a[p * 3 + p]) / (2 * apq);
        const double t = (theta >= 0 ? 1.0 : -1.0) / (std::fabs(theta) + std::sqrt(theta * theta + 1));
        const double c = 1 / std::sqrt(t * t + 1), sn = t * c;
        for (int k = 0; k < 3; k++) {  // A ← A·J
          const double akp = a[k * 3 + p], akq = a[k * 3 + q];
          a[k * 3 + p] = c * akp - sn * akq;
          a[k * 3 + q] = sn * akp + c * akq;
        }
        for (int k = 0; k < 3; k++) {  // A ← Jᵀ·A
          const double apk = a[p * 3 + k], aqk = a[q * 3 + k];
          a[p * 3 + k] = c * apk - sn * aqk;
          a[q * 3 + k] = sn * apk + c * aqk;
        }
        for (int k = 0; k < 3; k++) {
          const double vkp = v[k * 3 + p], vkq = v[k * 3 + q];
          v[k * 3 + p] = c * vkp - sn * vkq;
          v[k * 3 + q] = sn * vkp + c * vkq;
        }
      }
  }
  int idx[3] = {0, 1, 2};
  std::sort(idx, idx + 3, [&](int x, int y) { return a[x * 4] < a[y * 4]; });
  for (int i = 0; i < 3; i++) {
    vals[i] = a[idx[i] * 4];
    for (int k = 0; k < 3; k++) V[i * 3 + k] = v[k * 3 + idx[i]];
  }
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
  int32_t ba_prior_idx[2 * kBaWindow];
  double ba_prior_rel[10 * kBaWindow];
  double ba_gacc[9];  // gyroscope rotation since the last window frame
  bool ba_gacc_ok;
  void* ba_scratch;
  size_t ba_scratch_cap;
  int32_t* ba_plane_idx;  // floor priors (outdoor): point index and n, d, sigma per prior
  double* ba_plane_nd;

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
  // Prior map (vo_load_prior): loaded, and whether the session has had a pose since. The scaled-image buffers for
  // the multi-scale search are allocated by the first load (sized for the configured maximum frame).
  bool prior_loaded, ever_posed;
  float *s_img, *s_blur, *s_tmp;
  void* s_corner_scratch;
  double* s_corner_out;
  uint32_t s_corner_cap;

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

  // Keyframe ring (oldest first from kf_head) and markerless loop closure state.
  Keyframe* kfs;
  uint32_t n_kf, kf_head;
  int64_t next_kf;
  double odometer;
  double* chain;  // pose-graph scratch: 2 · 12 · (kMaxKeyframes + 2) + 4 · (kMaxKeyframes + 2)
  int32_t* g_lm;  // guided matching: landmark per corner, −1 none
  int32_t* g_d;   // its distance
  int32_t* cand;  // loop candidate landmarks
  uint8_t* grid_mark;   // loop search grid (radius-sized cells, radius ≥ 8 px): cells with a candidate
  int32_t* grid_head;   // first described corner per cell, −1 none
  int32_t* grid_next;   // next corner in the same cell
  uint32_t grid_w, grid_h;
  LoopCand loop_cands[kMaxLoopCands];
  uint32_t n_loop_cands;
  int64_t last_loop_us;
  bool has_loop;
  uint32_t loop_tick;

  // Far scene (median depth of the tracked map points, smoothed) and the outdoor mode (set at creation).
  double scene_depth;
  bool far_scene;
  bool outdoor;
};

namespace {

const float* blurred_level0(Vo* v, const VoFrame& f);
void describe_plane(Vo* v, const VoFrame& f, const double* T, Landmark& l, double x, double y, double depth);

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
    if (l.uses > 0 || l.prior) continue;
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

// features.ts noiseSigma: median |second difference| in quarters of a grey level.
double noise_sigma(const float* g, size_t len) {
  uint32_t hist[256] = {};
  uint32_t n = 0;
  for (size_t i = 7; i + 1 < len; i += 7, n++) {
    const double v = std::fabs(static_cast<double>(g[i - 1]) - 2 * static_cast<double>(g[i]) + static_cast<double>(g[i + 1]));
    hist[static_cast<int>(std::min(255.0, std::floor(4 * v + 0.5)))]++;
  }
  int b = 0;
  for (uint32_t c = hist[0]; b < 255 && 2 * c <= n;) c += hist[++b];
  return b / 4.0 / 1.6521;
}

// features.ts cornerMinScore: the same samples in the same order, so both trackers use the same threshold.
double corner_min_score(const float* g, int w, int h, double ref_luma) {
  const size_t n = static_cast<size_t>(w) * static_cast<size_t>(h);
  double sum = 0;
  size_t c = 0;
  for (size_t i = 0; i < n; i += 7, c++) sum += g[i];
  const double k = sum / static_cast<double>(c) / ref_luma;
  if (k >= 1) return kCornerMinScore;
  const double sigma = noise_sigma(g, n);
  return std::min(kCornerMinScore, std::max({kCornerMinScoreDark, kCornerMinScore * k * k, kNoiseScore * sigma * sigma}));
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
  const double opts[5] = {static_cast<double>(cell), 2, corner_min_score(g, w, h, kSpawnRefLuma), 10, static_cast<double>(kMaxTracks - v->n_tracks)};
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
  if (l.prior || (l.anchored && !marker_visible)) return;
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

void add_keyframe(Vo* v, int64_t us, const double* T);

// Median camera depth of the tracked map points, smoothed; switches the far-scene mapping values (tracker.ts
// updateSceneDepth).
void update_scene_depth(Vo* v, const double* T) {
  double d[kMaxTracks];
  uint32_t n = 0;
  for (uint32_t i = 0; i < v->n_tracks; i++) {
    if (v->tracks[i].lm < 0) continue;
    const double* X = v->lms[v->tracks[i].lm].X;
    const double z = T[6] * X[0] + T[7] * X[1] + T[8] * X[2] + T[11];
    if (z > 0) d[n++] = z;
  }
  if (n < 8) return;
  std::nth_element(d, d + n / 2, d + n);
  const double med = d[n / 2];
  v->scene_depth = v->scene_depth > 0 ? 0.7 * v->scene_depth + 0.3 * med : med;
  if (!v->far_scene && v->scene_depth > kFarSceneDepthM) v->far_scene = true;
  else if (v->far_scene && v->scene_depth < 0.7 * kFarSceneDepthM) v->far_scene = false;
}

// Floor seeding allowed from this pose: outdoor mode, camera well above the floor.
bool floor_seed_ok(const Vo* v, const double* T) {
  if (!v->outdoor) return false;
  double C[3];
  center(T, C);
  return C[1] >= kFloorMinBelowM;
}

// Where the ray of pixel (x, y) meets the floor within kFloorSeedMaxM (false: above the horizon band or too far).
bool floor_point(const double* K, const double* T, double x, double y, double* X) {
  double C[3], d[3];
  center(T, C);
  ray_in_map(K, T, x, y, d);
  if (d[1] > -kFloorSeedMinDown) return false;
  const double s = -C[1] / d[1];
  X[0] = C[0] + s * d[0];
  X[1] = 0;
  X[2] = C[2] + s * d[2];
  return std::hypot(X[0] - C[0], X[2] - C[2]) <= kFloorSeedMaxM;
}

// Map running out while floor seeding is on (a turn at the end of a street): the slots of unmapped tracks that cannot
// be seeded (above the floor band) go to new corners on the paving (tracker.ts freeSlotsForSeeding).
void free_slots_for_seeding(Vo* v, const double* K, const double* T) {
  uint32_t mapped = 0;
  for (uint32_t i = 0; i < v->n_tracks; i++) mapped += v->tracks[i].lm >= 0;
  if (mapped >= 2 * kMinInliers || v->n_tracks < kMaxTracks) return;
  for (uint32_t i = v->n_tracks; i-- > 0;) {
    const Track& t = v->tracks[i];
    double X[3];
    if (t.lm < 0 && !floor_point(K, T, t.x, t.y, X)) release_track(v, i);
  }
}

// An unmapped track placed on the floor where its ray meets it (one ray: refined as it is seen again; a seed that is
// not on the floor stops reprojecting once the camera moves and is dropped as an outlier).
bool seed_on_floor(Vo* v, const VoFrame& f, const double* T, Track& t, bool marker_visible) {
  double X[3];
  if (!floor_point(f.K, T, t.x, t.y, X)) return false;
  if (!can_describe(static_cast<int>(f.width), static_cast<int>(f.height), t.x, t.y)) return false;
  const int32_t id = alloc_landmark(v);
  if (id < 0) return false;
  Landmark& l = v->lms[id];
  const uint32_t gen = l.gen + 1;
  std::memset(&l, 0, sizeof l);
  l.gen = gen;
  std::memcpy(l.X, X, sizeof X);
  l.alive = true;
  l.anchored = marker_visible;
  l.created_us = f.ts_us;
  l.kf = v->next_kf;
  l.last_seen_us = f.ts_us;
  l.seen = 1;
  l.uses = 1;
  add_ray(l, f.K, T, t.x, t.y);
  describe(blurred_level0(v, f), static_cast<int>(f.width), static_cast<int>(f.height), t.x, t.y, l.desc);
  v->n_lm_alive++;
  t.lm = id;
  return true;
}

// tracker.ts extendMap (room parameters): triangulate tracks with enough ray angle since their birth.
uint32_t extend_map(Vo* v, const VoFrame& f, const double* T, bool marker_visible) {
  const double* K = f.K;
  uint32_t created = 0;
  // Map running out (a slow turn to an unmapped wall: little translation, so new tracks never reach 3° of ray
  // angle and the pose is lost for good, as no relocalisation finds a wall that was never mapped): with the
  // gyroscope holding the rotation (BA priors, motion model), new points are taken from a smaller angle.
  // Without the gyroscope such points made rooms worse (10 scenes × 3 seeds, no IMU: 7.9 → 9.2 cm).
  uint32_t mapped = 0;
  for (uint32_t i = 0; i < v->n_tracks; i++) mapped += v->tracks[i].lm >= 0;
  const double min_par = f.has_gyro && mapped < kStarvingTracks ? kStarvingParallaxDeg : kMinParallaxDeg;
  // Far scene, per point: a far point may be made with less ray angle (walking never gives it 3°); a near point still
  // needs the room value.
  const bool far_ok = v->far_scene;
  const double first_par = far_ok ? std::min(min_par, kFarMinParallaxDeg) : min_par;
  const bool seed = floor_seed_ok(v, T);
  for (uint32_t i = 0; i < v->n_tracks; i++) {
    Track& t = v->tracks[i];
    if (t.lm >= 0) {
      refine_landmark(v, K, t, T, marker_visible);
      // The surface is usually clear only once the map around has filled in: the plane-rectified descriptor is
      // taken at a later observation (throttled: a neighbour search per try).
      Landmark& l = v->lms[t.lm];
      if (!l.has_plane && l.seen % 16 == 4) {
        const double z = T[6] * l.X[0] + T[7] * l.X[1] + T[8] * l.X[2] + T[11];
        if (z > 0.1) describe_plane(v, f, T, l, t.x, t.y, z);
      }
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
    if (par < first_par) {
      if (seed && seed_on_floor(v, f, T, t, marker_visible)) created++;
      continue;
    }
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
    double ua, va, za, ub, vb, zb = 0;
    if (good) good = project(K, t.bT, X, 0.05, &ua, &va, &za) && project(K, T, X, 0.05, &ub, &vb, &zb);
    const bool far = far_ok && good && zb >= kFarPointDepthM;
    if (good && !far && par < min_par) continue;  // near point: wait for more angle, keep the birth
    if (good) {
      const double ra[3] = {X[0] - ca[0], X[1] - ca[1], X[2] - ca[2]}, rb[3] = {X[0] - cb[0], X[1] - cb[1], X[2] - cb[2]};
      const double cosp = dot3(ra, rb) / (len3(ra) * len3(rb));
      const double tri_par = std::acos(std::max(-1.0, std::min(1.0, cosp))) / kDeg;
      const double reproj = std::max(std::hypot(ua - t.bx, va - t.by), std::hypot(ub - t.x, vb - t.y));
      good = reproj <= 2 * kReprojPx && zb <= (far ? kFarMaxTriDepthM : kMaxTriDepthM) &&
             tri_par >= (far ? kFarMinParallaxDeg : min_par) * 0.8;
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
    l.kf = v->next_kf;
    l.last_seen_us = f.ts_us;
    l.seen = 1;
    l.uses = 1;
    add_ray(l, K, t.bT, t.bx, t.by);
    add_ray(l, K, T, t.x, t.y);
    describe(blurred_level0(v, f), static_cast<int>(f.width), static_cast<int>(f.height), t.x, t.y, l.desc);
    v->n_lm_alive++;
    t.lm = id;
    describe_plane(v, f, T, l, t.x, t.y, zb);
    created++;
  }
  if (created) add_keyframe(v, f.ts_us, T);
  return created;
}

// The frame becomes a keyframe (the ring drops the oldest when full).
void add_keyframe(Vo* v, int64_t us, const double* T) {
  {
    if (v->n_kf == kMaxKeyframes) {
      v->kf_head = (v->kf_head + 1) % kMaxKeyframes;
      v->n_kf--;
    }
    Keyframe& k = v->kfs[(v->kf_head + v->n_kf) % kMaxKeyframes];
    k.id = v->next_kf++;
    k.us = us;
    std::memcpy(k.T, T, sizeof k.T);
    k.odo = v->odometer;
    v->n_kf++;
  }
}


const float* blurred_level0(Vo* v, const VoFrame& f) {
  if (!v->blurred_valid) {
    blur121x2(v->pyr[v->cur], static_cast<int>(f.width), static_cast<int>(f.height), v->blurred, v->blur_tmp);
    v->blurred_valid = true;
  }
  return v->blurred;
}

// image.ts sample: bilinear, clamped (the last row and column at w − 1.001).
float sample_bilinear(const float* g, int w, int h, double x, double y) {
  const double xc = x < 0 ? 0 : x > w - 1.001 ? w - 1.001 : x;
  const double yc = y < 0 ? 0 : y > h - 1.001 ? h - 1.001 : y;
  const int x0 = static_cast<int>(xc), y0 = static_cast<int>(yc);
  const double ax = xc - x0, ay = yc - y0;
  const size_t i = static_cast<size_t>(y0) * w + x0;
  return static_cast<float>((1 - ay) * ((1 - ax) * g[i] + ax * g[i + 1]) + ay * ((1 - ax) * g[i + w] + ax * g[i + w + 1]));
}

// image.ts resize: the image scaled by 1/s (sw × sh = round(w / s) × round(h / s)).
void resize_image(const float* g, int w, int h, double s, float* out, int sw, int sh) {
  for (int y = 0; y < sh; y++)
    for (int x = 0; x < sw; x++) out[static_cast<size_t>(y) * sw + x] = sample_bilinear(g, w, h, (x + 0.5) * s - 0.5, (y + 0.5) * s - 0.5);
}

// tracker.ts relocalize: corners of this frame described with brief256-v1, matched against every map point, P3P +
// RANSAC; the inlier matches become the new (mapped) tracks.
// tracker.ts lookUpMap: every map point (t_desc / t_ids, nt of them) is looked for among the nq described corners around
// its place in the pose, the pose refined, twice. The pairs are left in matches / r_X / r_p, inliers in r_inl.
// Returns the number of pairs, 0 = failed.
uint32_t look_up_map(Vo* v, const VoFrame& f, uint32_t nq, uint32_t nt, const double* start, double* T, double* stats) {
  const uint32_t gw = f.width / 8 + 1, gh = f.height / 8 + 1;
  std::fill(v->grid_head, v->grid_head + static_cast<size_t>(gw) * gh, -1);
  for (uint32_t i = nq; i-- > 0;) {
    const uint32_t c = static_cast<uint32_t>(v->q_xy[2 * i + 1] / kPriorLookupPx) * gw + static_cast<uint32_t>(v->q_xy[2 * i] / kPriorLookupPx);
    v->grid_next[i] = v->grid_head[c];
    v->grid_head[c] = static_cast<int32_t>(i);
  }
  double from[12];
  std::memcpy(from, start, sizeof from);
  uint32_t n = 0;
  for (int pass = 0; pass < 2; pass++) {
    const double radius = pass ? kPriorLookupPx / 2 : kPriorLookupPx;
    for (uint32_t i = 0; i < nq; i++) v->g_lm[i] = -1;
    for (uint32_t t = 0; t < nt; t++) {
      double x, y, z;
      if (!project(f.K, from, v->lms[v->t_ids[t]].X, 1e-6, &x, &y, &z) || !in_image(f.width, f.height, x, y, 2)) continue;
      const int bx = static_cast<int>(x / kPriorLookupPx), by = static_cast<int>(y / kPriorLookupPx);
      int best = -1, bd = kRelocMaxDist + 1;
      for (int yy = std::max(0, by - 1); yy <= std::min<int>(gh - 1, by + 1); yy++)
        for (int xx = std::max(0, bx - 1); xx <= std::min<int>(gw - 1, bx + 1); xx++)
          for (int32_t i = v->grid_head[yy * gw + xx]; i >= 0; i = v->grid_next[i]) {
            const double dx = v->q_xy[2 * i] - x, dy = v->q_xy[2 * i + 1] - y;
            if (dx * dx + dy * dy > radius * radius) continue;
            const int d = hamming(v->q_desc + kDescWords * i, v->t_desc + kDescWords * t);
            if (d < bd) {
              bd = d;
              best = i;
            }
          }
      if (best >= 0 && (v->g_lm[best] < 0 || bd < v->g_d[best])) {
        v->g_lm[best] = static_cast<int32_t>(t);
        v->g_d[best] = bd;
      }
    }
    n = 0;
    for (uint32_t i = 0; i < nq; i++) {
      if (v->g_lm[i] < 0) continue;
      v->matches[n] = {static_cast<int32_t>(i), v->g_lm[i], v->g_d[i]};
      std::memcpy(v->r_X + 3 * n, v->lms[v->t_ids[v->g_lm[i]]].X, 3 * sizeof(double));
      v->r_p[2 * n] = v->q_xy[2 * i];
      v->r_p[2 * n + 1] = v->q_xy[2 * i + 1];
      v->r_w[n++] = 1;
    }
    if (n < kLimitedInliers + 2) return 0;
    double H[36];
    const double opts[3] = {10, kReprojPx, kReprojPx * 1.5};
    if (pnp_refine(f.K, n, v->r_X, v->r_p, v->r_w, from, opts, T, v->r_inl, H, stats, v->r_depth) != AR_OK) return 0;
    for (int i = 0; i < 12; i++)
      if (!std::isfinite(T[i])) return 0;
    std::memcpy(from, T, sizeof from);
  }
  return n;
}

// tracker.ts findInPriorMap: the first pose of a device in a map somebody else made. The ratio test keeps few true
// matches when the light or the things in the room changed, so a small consensus (the nm matches in r_X / r_p) only
// proposes the pose and the map decides. True matches from one flat patch have a mirror solution: both are looked up
// and a close call is refused; a later frame, from another place, tries again. Leaves the pairs as look_up_map.
uint32_t find_in_prior_map(Vo* v, const VoFrame& f, uint32_t nq, uint32_t nt, uint32_t nm, double* T, double* stats) {
  double start[12];
  if (!ransac_pnp(f.K, nm, v->r_X, v->r_p, v->r_w, kReprojPx * 1.5, kRelocMaxIterations, kPriorHypInliers, v->rng, start, stats,
                  v->r_inl, v->r_depth, v->r_bear))
    return 0;
  uint32_t n = look_up_map(v, f, nq, nt, start, T, stats);
  if (!n) return 0;
  double best = stats[0];
  for (int round = 0; round < 2; round++) {
    uint32_t m = 0;
    double range = 0;
    for (uint32_t k = 0; k < n; k++) {
      if (!v->r_inl[k]) continue;
      std::memmove(v->r_X + 3 * m, v->r_X + 3 * k, 3 * sizeof(double));
      std::memmove(v->r_p + 2 * m, v->r_p + 2 * k, 2 * sizeof(double));
      double c[3];
      rt_apply(T, v->r_X + 3 * m++, c);
      range += len3(c);
    }
    if (!m) return 0;
    range /= m;
    double alt[12], other[12], ostats[4];
    if (!alternative_pose(f.K, m, v->r_X, v->r_p, T, range, v->rng, alt, v->r_bear)) break;
    const uint32_t no = look_up_map(v, f, nq, nt, alt, other, ostats);
    if (!no) break;
    double dt, dr;
    rt_distance(other, T, &dt, &dr);
    const bool same = dt < 0.05 * range && dr < 0.06, better = ostats[0] > best;
    const double lose = std::min(best, ostats[0]);
    if (better) {
      std::memcpy(start, alt, sizeof start);
      std::memcpy(T, other, sizeof other);
      best = ostats[0];
      n = no;
    }
    if (same) break;
    if (best < kPriorWinRatio * lose) return 0;
    if (!better) break;
  }
  if (best < kPriorMinPoints) return 0;
  // The buffers were reused: looked up again from the same start, which gives the same pairs, pose and figures.
  return look_up_map(v, f, nq, nt, start, T, stats);
}

bool relocalize(Vo* v, const VoFrame& f, double* T, double* stats) {
  const int w = static_cast<int>(f.width), h = static_cast<int>(f.height);
  const float* g = v->pyr[v->cur];
  const int cell = std::max(10, static_cast<int>(std::lround(w / 20.0)));
  const double min_score = corner_min_score(g, w, h, kCornerRefLuma);
  const double opts[5] = {static_cast<double>(cell), 2, min_score, 18, kRelocMaxCorners};
  uint32_t nc = 0;
  if (corners_detect(g, w, h, opts, nullptr, v->corner_cap, v->corner_out, &nc, v->corner_scratch) != AR_OK) return false;
  const float* bl = blurred_level0(v, f);
  uint32_t nq = 0;
  const bool scales = v->prior_loaded && !v->ever_posed && v->s_img;
  for (uint32_t si = 0; si < (scales ? kPriorScaleCount : 1); si++) {
    const double s = scales ? kPriorScales[si] : 1;
    if (s == 1) {
      for (uint32_t i = 0; i < nc && nq < kRelocMaxQuery; i++) {
        const double x = v->corner_out[3 * i], y = v->corner_out[3 * i + 1];
        if (!can_describe(w, h, x, y)) continue;
        describe(bl, w, h, x, y, v->q_desc + kDescWords * nq);
        v->q_xy[2 * nq] = x;
        v->q_xy[2 * nq + 1] = y;
        nq++;
      }
      continue;
    }
    // image.ts resize: bilinear, 1/s the size; corners and descriptors there, positions mapped back.
    const int sw = static_cast<int>(std::floor(w / s + 0.5)), sh = static_cast<int>(std::floor(h / s + 0.5));
    resize_image(g, w, h, s, v->s_img, sw, sh);
    const double sopts[5] = {static_cast<double>(cell), 2, min_score, 18, kRelocMaxScaledCorners};
    uint32_t ns = 0;
    if (corners_detect(v->s_img, sw, sh, sopts, nullptr, v->s_corner_cap, v->s_corner_out, &ns, v->s_corner_scratch) != AR_OK)
      continue;
    blur121x2(v->s_img, sw, sh, v->s_blur, v->s_tmp);
    for (uint32_t i = 0; i < ns && nq < kRelocMaxQuery; i++) {
      const double px = v->s_corner_out[3 * i], py = v->s_corner_out[3 * i + 1];
      if (!can_describe(sw, sh, px, py)) continue;
      const double x = (px + 0.5) * s - 0.5, y = (py + 0.5) * s - 0.5;
      if (x < 2 || y < 2 || x > w - 3 || y > h - 3) continue;
      describe(v->s_blur, sw, sh, px, py, v->q_desc + kDescWords * nq);
      v->q_xy[2 * nq] = x;
      v->q_xy[2 * nq + 1] = y;
      nq++;
    }
  }
  if (nq < kMinInliers) return false;
  uint32_t nt = 0;
  for (uint32_t i = 0; i < v->n_lm_used; i++) {
    if (!v->lms[i].alive) continue;
    std::memcpy(v->t_desc + kDescWords * nt, v->lms[i].desc, sizeof v->lms[i].desc);
    v->t_ids[nt++] = static_cast<int32_t>(i);
  }
  uint32_t nm = match_descriptors(v->q_desc, nq, v->t_desc, nt, kRelocMaxDist, kRelocRatio, v->match_scratch, v->matches);
  const bool prior = v->prior_loaded && !v->ever_posed;
  if (nm < (prior ? kPriorHypInliers : kMinInliers)) return false;
  for (uint32_t k = 0; k < nm; k++) {
    const Landmark& l = v->lms[v->t_ids[v->matches[k].t]];
    std::memcpy(v->r_X + 3 * k, l.X, sizeof l.X);
    v->r_p[2 * k] = v->q_xy[2 * v->matches[k].q];
    v->r_p[2 * k + 1] = v->q_xy[2 * v->matches[k].q + 1];
    v->r_w[k] = 1;
  }
  if (prior) {
    nm = find_in_prior_map(v, f, nq, nt, nm, T, stats);
    if (!nm) return false;
  } else if (!ransac_pnp(f.K, nm, v->r_X, v->r_p, v->r_w, kReprojPx * 1.5, kRelocMaxIterations, kMinInliers, v->rng, T, stats,
                         v->r_inl, v->r_depth, v->r_bear)) {
    return false;
  }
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

// plane-desc.ts surfaceNormal: smallest principal axis of the map points within radius of X, when they are clearly
// planar (λmin ≤ flatness·λmid) and X itself lies on that plane.
bool surface_normal(const Vo* v, const double* X, double radius, uint32_t min_points, double flatness, double* n) {
  const double r2 = radius * radius;
  double c[3] = {0, 0, 0};
  uint32_t cnt = 0;
  for (uint32_t i = 0; i < v->n_lm_used; i++) {
    const Landmark& l = v->lms[i];
    if (!l.alive) continue;
    const double d[3] = {l.X[0] - X[0], l.X[1] - X[1], l.X[2] - X[2]};
    if (dot3(d, d) > r2) continue;
    for (int k = 0; k < 3; k++) c[k] += l.X[k];
    cnt++;
  }
  if (cnt < min_points) return false;
  for (double& x : c) x /= cnt;
  double C[9] = {0};
  for (uint32_t i = 0; i < v->n_lm_used; i++) {
    const Landmark& l = v->lms[i];
    if (!l.alive) continue;
    const double d0[3] = {l.X[0] - X[0], l.X[1] - X[1], l.X[2] - X[2]};
    if (dot3(d0, d0) > r2) continue;
    const double d[3] = {l.X[0] - c[0], l.X[1] - c[1], l.X[2] - c[2]};
    for (int a = 0; a < 3; a++)
      for (int b = 0; b < 3; b++) C[a * 3 + b] += d[a] * d[b];
  }
  double vals[3], V[9];
  sym_eigen3(C, vals, V);
  if (!(vals[1] > 0) || vals[0] > flatness * vals[1]) return false;
  const double nl = len3(V);
  for (int k = 0; k < 3; k++) n[k] = V[k] / nl;
  const double off = std::fabs(n[0] * (X[0] - c[0]) + n[1] * (X[1] - c[1]) + n[2] * (X[2] - c[2]));
  return off <= 0.15 * radius;
}

void cross3(const double* a, const double* b, double* o) {
  o[0] = a[1] * b[2] - a[2] * b[1];
  o[1] = a[2] * b[0] - a[0] * b[2];
  o[2] = a[0] * b[1] - a[1] * b[0];
}

// plane-desc.ts planeAffine: local affine plane → image at X (pattern offset (a, b) ↦ pixel offset); false when seen
// too obliquely (|cos| < 0.25) or behind.
bool plane_affine(const double* K, const double* T, const Landmark& l, double* A) {
  double Xc[3];
  rt_apply(T, l.X, Xc);
  const double z = Xc[2];
  if (!(z > 0.05)) return false;
  double nc[3], ray[3];
  mat_vec(T, l.pl_n, nc);
  const double nr = len3(Xc);
  for (int k = 0; k < 3; k++) ray[k] = Xc[k] / nr;
  if (std::fabs(dot3(nc, ray)) < 0.25) return false;
  double ru[3], rv[3];
  mat_vec(T, l.pl_u, ru);
  mat_vec(T, l.pl_v, rv);
  for (int k = 0; k < 3; k++) {
    ru[k] *= l.pl_s;
    rv[k] *= l.pl_s;
  }
  const auto jx = [&](const double* w) { return (K[0] / z) * (w[0] - (Xc[0] / z) * w[2]); };
  const auto jy = [&](const double* w) { return (K[1] / z) * (w[1] - (Xc[1] / z) * w[2]); };
  A[0] = jx(ru);
  A[1] = jx(rv);
  A[2] = jy(ru);
  A[3] = jy(rv);
  return true;
}

// tracker.ts describePlane: the plane-rectified descriptor of a landmark seen at (x, y) from T at this depth.
void describe_plane(Vo* v, const VoFrame& f, const double* T, Landmark& l, double x, double y, double depth) {
  double n[3];
  if (!surface_normal(v, l.X, std::max(0.3, 0.15 * depth), 7, 0.3, n)) return;
  double C[3];
  center(T, C);
  if (n[0] * (C[0] - l.X[0]) + n[1] * (C[1] - l.X[1]) + n[2] * (C[2] - l.X[2]) < 0)
    for (double& q : n) q = -q;
  // planeFrame: u horizontal (up × n) on walls, world X in the plane on floors and ceilings.
  const double up[3] = {0, 1, 0}, zz[3] = {0, 0, 1};
  double u[3], w[3];
  cross3(up, n, u);
  if (len3(u) < 0.3) cross3(n, zz, u);
  double nu = len3(u);
  for (double& q : u) q /= nu;
  cross3(n, u, w);
  nu = len3(w);
  for (double& q : w) q /= nu;
  Landmark tmp = l;
  std::memcpy(tmp.pl_u, u, sizeof u);
  std::memcpy(tmp.pl_v, w, sizeof w);
  std::memcpy(tmp.pl_n, n, sizeof n);
  tmp.pl_s = depth / f.K[0];
  double A[4];
  if (!plane_affine(f.K, T, tmp, A)) return;
  const int iw = static_cast<int>(f.width), ih = static_cast<int>(f.height);
  if (!can_describe_affine(iw, ih, x, y, A)) return;
  std::memcpy(l.pl_u, u, sizeof u);
  std::memcpy(l.pl_v, w, sizeof w);
  std::memcpy(l.pl_n, n, sizeof n);
  l.pl_s = tmp.pl_s;
  describe_affine(blurred_level0(v, f), iw, ih, x, y, A, l.pl_desc);
  l.has_plane = true;
}

// Keyframe by id, or nullptr when it has left the ring.
Keyframe* keyframe(Vo* v, int64_t id) {
  const int64_t oldest = v->next_kf - v->n_kf;
  if (id < oldest || id >= v->next_kf) return nullptr;
  return &v->kfs[(v->kf_head + static_cast<uint32_t>(id - oldest)) % kMaxKeyframes];
}

// posegraph.ts correctionOf: D = cur⁻¹ ∘ old (a point fixed in old's camera stays fixed in cur's).
void correction_of(const double* old_T, const double* cur, double* D) {
  double inv[12];
  rt_inverse(cur, inv);
  rt_compose(inv, old_T, D);
}

// posegraph.ts correctChain (freeEnd false): nodes[0] stays, nodes[n] becomes target; rotation error spread
// geodesically, then the position gap, both in proportion to each edge's motion. poses/corrections: 12·(n+1).
void correct_chain(const double* nodes, uint32_t n, const double* target, double* poses, double* corrections, double* w) {
  if (n == 0) {
    std::memcpy(poses, target, 12 * sizeof(double));
    correction_of(nodes, target, corrections);
    return;
  }
  double W = 0;
  for (uint32_t k = 0; k < n; k++) {
    const double* a = nodes + 12 * k;
    const double* b = nodes + 12 * (k + 1);
    double ca[3], cb[3], R[9];
    center(a, ca);
    center(b, cb);
    const double d[3] = {cb[0] - ca[0], cb[1] - ca[1], cb[2] - ca[2]};
    mat_mul_bt(b, a, R);
    w[k] = len3(d) + 0.5 * rot_angle(R) + 0.01;
    W += w[k];
  }
  // 1. Rotations (world-from-camera Rw = Rᵀ): e = log(Rw_target · Rw_nᵀ) = log(R_targetᵀ · R_n).
  double E[9], e[3];
  {
    const double* Rn = nodes + 12 * n;
    for (int r = 0; r < 3; r++)
      for (int c = 0; c < 3; c++) E[r * 3 + c] = target[r] * Rn[c] + target[3 + r] * Rn[3 + c] + target[6 + r] * Rn[6 + c];
    log_so3(E, e);
  }
  // New camera-from-map rotations: R_k' = (exp(e·s) · R_kᵀ)ᵀ = R_k · exp(e·s)ᵀ.
  std::memcpy(poses, nodes, 9 * sizeof(double));
  double acc = 0;
  for (uint32_t k = 1; k <= n; k++) {
    acc += w[k - 1];
    double ws[3] = {e[0] * acc / W, e[1] * acc / W, e[2] * acc / W}, Ex[9], Rw[9], Rwn[9];
    exp_so3(ws, Ex);
    const double* R = nodes + 12 * k;
    for (int r = 0; r < 3; r++)
      for (int c = 0; c < 3; c++) Rw[r * 3 + c] = R[c * 3 + r];
    mat_mul(Ex, Rw, Rwn);
    double* P = poses + 12 * k;
    for (int r = 0; r < 3; r++)
      for (int c = 0; c < 3; c++) P[r * 3 + c] = Rwn[c * 3 + r];
    orthonormalize(P);
  }
  std::memcpy(poses + 12 * n, target, 9 * sizeof(double));
  // 2. Translations: odometry steps re-rotated with their start node's new rotation, then the end gap spread.
  double C0[3], end[3];
  center(nodes, C0);
  std::memcpy(end, C0, sizeof end);
  double* steps = w + n;  // 3·n
  for (uint32_t k = 0; k < n; k++) {
    double ca[3], cb[3], local[3], s[3];
    center(nodes + 12 * k, ca);
    center(nodes + 12 * (k + 1), cb);
    const double d[3] = {cb[0] - ca[0], cb[1] - ca[1], cb[2] - ca[2]};
    mat_vec(nodes + 12 * k, d, local);      // step in node k's camera frame
    mat_t_vec(poses + 12 * k, local, s);    // back to the map with the corrected rotation
    std::memcpy(steps + 3 * k, s, sizeof s);
    for (int i = 0; i < 3; i++) end[i] += s[i];
  }
  double ct[3];
  center(target, ct);
  const double gap[3] = {ct[0] - end[0], ct[1] - end[1], ct[2] - end[2]};
  double C[3] = {C0[0], C0[1], C0[2]};
  center(nodes, C);
  for (uint32_t k = 1; k <= n; k++) {
    for (int i = 0; i < 3; i++) C[i] += steps[3 * (k - 1) + i] + gap[i] * w[k - 1] / W;
    double* P = poses + 12 * k;
    double t[3];
    mat_vec(P, C, t);
    for (int i = 0; i < 3; i++) P[9 + i] = -t[i];
  }
  std::memcpy(poses + 12 * n, target, 12 * sizeof(double));
  for (uint32_t k = 0; k <= n; k++) correction_of(nodes + 12 * k, poses + 12 * k, corrections + 12 * k);
}

// tracker.ts applyCorrection (loop closure): the chain base keyframe → keyframes made since → this frame, whose pose
// becomes Ttrue. Points move rigidly with the keyframe that made them; births and the motion model with this frame.
void apply_correction(Vo* v, const Keyframe& base, const double* Tcur, const double* Ttrue) {
  const uint32_t cap = kMaxKeyframes + 2;
  double* nodes = v->chain;
  double* poses = nodes + 12 * cap;
  double* corr = poses + 12 * cap;
  double* w = corr + 12 * cap;
  const int64_t base_us = base.us;
  std::memcpy(nodes, base.T, 12 * sizeof(double));
  uint32_t n = 1;
  int64_t first_id = -1;
  for (uint32_t i = 0; i < v->n_kf; i++) {
    const Keyframe& k = v->kfs[(v->kf_head + i) % kMaxKeyframes];
    if (k.us <= base_us) continue;
    if (first_id < 0) first_id = k.id;
    std::memcpy(nodes + 12 * n++, k.T, 12 * sizeof(double));
  }
  std::memcpy(nodes + 12 * n, Tcur, 12 * sizeof(double));
  correct_chain(nodes, n, Ttrue, poses, corr, w);
  const uint32_t n_win = n - 1;  // keyframes in the chain: nodes 1..n_win
  for (uint32_t i = 0, j = 0; i < v->n_kf; i++) {
    Keyframe& k = v->kfs[(v->kf_head + i) % kMaxKeyframes];
    if (k.us > base_us) std::memcpy(k.T, poses + 12 * (++j), 12 * sizeof(double));
  }
  const double* Dcur = corr + 12 * n;
  for (uint32_t i = 0; i < v->n_lm_used; i++) {
    Landmark& l = v->lms[i];
    if (!l.alive || l.prior || l.created_us <= base_us) continue;
    const double* D = (first_id >= 0 && l.kf >= first_id && l.kf < first_id + n_win) ? corr + 12 * (1 + (l.kf - first_id)) : Dcur;
    double X[3];
    rt_apply(D, l.X, X);
    std::memcpy(l.X, X, sizeof X);
    // The rays were taken in the drifted frame: restart the accumulator at the corrected point.
    std::memset(l.A, 0, sizeof l.A);
    std::memset(l.b, 0, sizeof l.b);
    l.n_obs = 0;
  }
  double Dinv[12], tmp[12];
  rt_inverse(Dcur, Dinv);
  for (uint32_t i = 0; i < v->n_tracks; i++) {
    Track& t = v->tracks[i];
    if (!t.has_birth) continue;
    rt_compose(t.bT, Dinv, tmp);
    std::memcpy(t.bT, tmp, sizeof tmp);
  }
  if (v->has_last) {
    rt_compose(v->lastT, Dinv, tmp);
    std::memcpy(v->lastT, tmp, sizeof tmp);
  }
  if (v->has_prev_pose) {
    rt_compose(v->prevT, Dinv, tmp);
    std::memcpy(v->prevT, tmp, sizeof tmp);
  }
  v->n_ba = 0;  // window poses are from before the correction
}

// tracker.ts guidedMatch (plain BRIEF): each landmark projecting into the image is compared with the corners within
// radius_px of its predicted pixel (best must beat the second by `ratio`, distance ≤ 64); a corner keeps its best.
void guided_match(Vo* v, const double* K, const double* T, const float* bl, uint32_t w, uint32_t h, uint32_t nq,
                  const int32_t* lms, uint32_t nl, double radius_px, double ratio) {
  for (uint32_t i = 0; i < nq; i++) v->g_lm[i] = -1;
  for (uint32_t j = 0; j < nl; j++) {
    const Landmark& l = v->lms[lms[j]];
    double u, q, z;
    if (!project(K, T, l.X, 1e-6, &u, &q, &z) || !in_image(w, h, u, q, 4)) continue;
    // Plane-rectified comparison where the landmark has one and its surface faces the camera.
    double A[4];
    const bool plane = l.has_plane && plane_affine(K, T, l, A);
    int best = -1, bd = 1 << 30, second = 1 << 30;
    const int bx = static_cast<int>(u / radius_px), by = static_cast<int>(q / radius_px);
    for (int yy = std::max(0, by - 1); yy <= std::min<int>(v->grid_h - 1, by + 1); yy++)
    for (int xx = std::max(0, bx - 1); xx <= std::min<int>(v->grid_w - 1, bx + 1); xx++)
    for (int32_t ii = v->grid_head[yy * v->grid_w + xx]; ii >= 0; ii = v->grid_next[ii]) {
      const uint32_t i = static_cast<uint32_t>(ii);
      const double dx = v->q_xy[2 * i] - u, dy = v->q_xy[2 * i + 1] - q;
      if (dx * dx + dy * dy > radius_px * radius_px) continue;
      int d;
      if (plane && can_describe_affine(static_cast<int>(w), static_cast<int>(h), v->q_xy[2 * i], v->q_xy[2 * i + 1], A)) {
        // Past min(second, 76) a candidate changes nothing: it is not the best, and a second best ≥ 76 always passes
        // the ratio test of a best ≤ 64 (0.85 · 76 > 64).
        d = affine_distance(bl, static_cast<int>(w), static_cast<int>(h), v->q_xy[2 * i], v->q_xy[2 * i + 1], A, l.pl_desc,
                            std::min(second, 76));
      } else {
        d = hamming(v->q_desc + kDescWords * i, l.desc);
      }
      if (d < bd) {
        second = bd;
        bd = d;
        best = static_cast<int>(i);
      } else if (d < second) {
        second = d;
      }
    }
    if (best < 0 || bd > 64 || bd > ratio * second) continue;
    if (v->g_lm[best] < 0 || bd < v->g_d[best]) {
      v->g_lm[best] = lms[j];
      v->g_d[best] = bd;
    }
  }
}

// tracker.ts tryLoop: older map points (not tracked now) matched by descriptors around the current pose; a RANSAC
// pose from scratch, accepted only with support spread over the image and over ≥ 2 keyframes, a correction within
// what drift explains for the path since, above the noise, and the same over kLoopConfirm detections. Returns true
// and writes Tout when the chain was corrected.
bool try_loop(Vo* v, const VoFrame& f, const double* T, double* Tout) {
  const double* K = f.K;
  const uint32_t w = f.width, h = f.height;
  double C[3];
  center(T, C);
  const double fwd[3] = {T[6], T[7], T[8]};
  uint32_t nc = 0;
  double kf_odo = INFINITY, depth = 0;
  for (uint32_t i = 0; i < v->n_lm_used; i++) {
    const Landmark& l = v->lms[i];
    if (!l.alive || l.prior || l.uses > 0 || f.ts_us - l.created_us < kLoopMinAgeUs) continue;
    const Keyframe* k = keyframe(v, l.kf);
    if (!k) continue;
    const double d[3] = {l.X[0] - C[0], l.X[1] - C[1], l.X[2] - C[2]};
    const double r = len3(d);
    if (r > kLoopRadiusM || r < 0.2 || dot3(d, fwd) < 0.3 * r) continue;
    double u, q, z;
    if (!project(K, T, l.X, 1e-6, &u, &q, &z) || !in_image(w, h, u, q, -0.25 * w)) continue;
    v->cand[nc++] = static_cast<int32_t>(i);
    kf_odo = std::min(kf_odo, k->odo);
    depth += r;
  }
  if (nc < 2 * kLoopMinInliers) return false;
  depth /= nc;
  // Corners of this frame with descriptors (as relocalize).
  const float* g = v->pyr[v->cur];
  const int cell = std::max(10, static_cast<int>(std::lround(w / 20.0)));
  const double min_score = corner_min_score(g, static_cast<int>(w), static_cast<int>(h), kCornerRefLuma);
  const double opts[5] = {static_cast<double>(cell), 2, min_score, 18, kRelocMaxCorners};
  uint32_t ncorn = 0;
  if (corners_detect(g, static_cast<int>(w), static_cast<int>(h), opts, nullptr, v->corner_cap, v->corner_out, &ncorn,
                     v->corner_scratch) != AR_OK)
    return false;
  const double path_max = std::max(0.0, v->odometer - kf_odo);
  const double gate_rad = (kLoopGateDeg + kLoopGateDegPerM * path_max) * kDeg;
  const double radius = std::min(kLoopSearchPx, std::max(8.0, K[0] * (gate_rad + (kLoopGateM + kLoopGatePerM * path_max) / std::max(0.5, depth))));
  // Grid of radius-sized cells: a corner can only match a candidate projecting into its cell or a neighbour, so only
  // such corners are described (the others could never match).
  const uint32_t gw = static_cast<uint32_t>(std::ceil(w / radius)) + 1, gh = static_cast<uint32_t>(std::ceil(h / radius)) + 1;
  std::memset(v->grid_mark, 0, static_cast<size_t>(gw) * gh);
  for (uint32_t j = 0; j < nc; j++) {
    double u, q, z;
    if (!project(K, T, v->lms[v->cand[j]].X, 1e-6, &u, &q, &z) || !in_image(w, h, u, q, 4)) continue;
    v->grid_mark[static_cast<uint32_t>(q / radius) * gw + static_cast<uint32_t>(u / radius)] = 1;
  }
  const float* bl = blurred_level0(v, f);
  uint32_t nq = 0, n_desc = 0;
  for (uint32_t i = 0; i < ncorn && n_desc < kRelocMaxCorners; i++) {
    const double x = v->corner_out[3 * i], y = v->corner_out[3 * i + 1];
    if (!can_describe(static_cast<int>(w), static_cast<int>(h), x, y)) continue;
    n_desc++;
    const int cx = static_cast<int>(x / radius), cy = static_cast<int>(y / radius);
    bool near = false;
    for (int yy = std::max(0, cy - 1); yy <= std::min<int>(gh - 1, cy + 1) && !near; yy++)
      for (int xx = std::max(0, cx - 1); xx <= std::min<int>(gw - 1, cx + 1); xx++)
        if (v->grid_mark[yy * gw + xx]) {
          near = true;
          break;
        }
    if (!near) continue;
    describe(bl, static_cast<int>(w), static_cast<int>(h), x, y, v->q_desc + kDescWords * nq);
    v->q_xy[2 * nq] = x;
    v->q_xy[2 * nq + 1] = y;
    nq++;
  }
  if (n_desc < kLoopMinInliers || nq < kLoopMinInliers) return false;
  // Buckets of the described corners by cell (for the guided search).
  std::fill(v->grid_head, v->grid_head + static_cast<size_t>(gw) * gh, -1);
  for (uint32_t i = nq; i-- > 0;) {
    const uint32_t c = static_cast<uint32_t>(v->q_xy[2 * i + 1] / radius) * gw + static_cast<uint32_t>(v->q_xy[2 * i] / radius);
    v->grid_next[i] = v->grid_head[c];
    v->grid_head[c] = static_cast<int32_t>(i);
  }
  v->grid_w = gw;
  v->grid_h = gh;
  guided_match(v, K, T, bl, w, h, nq, v->cand, nc, radius, 0.85);
  uint32_t n = 0;
  for (uint32_t i = 0; i < nq; i++) {
    if (v->g_lm[i] < 0) continue;
    std::memcpy(v->r_X + 3 * n, v->lms[v->g_lm[i]].X, 3 * sizeof(double));
    v->r_p[2 * n] = v->q_xy[2 * i];
    v->r_p[2 * n + 1] = v->q_xy[2 * i + 1];
    v->r_w[n] = 1;
    v->t_ids[n] = v->g_lm[i];
    n++;
  }
  if (n < kLoopMinInliers) return false;
  double R[12], stats[4];
  if (!ransac_pnp(K, n, v->r_X, v->r_p, v->r_w, kReprojPx * 1.5, 300, kLoopMinInliers, v->rng, R, stats, v->r_inl, v->r_depth,
                  v->r_bear))
    return false;
  const double rel_std = stats[3];
  if (stats[0] < kLoopMinInliers || rel_std * kAssumedSigmaPx > kMaxRelStd * kLoopRelStdFactor) return false;
  // 1. Support: spread over the image and over keyframes.
  double x0 = INFINITY, x1 = -INFINITY, y0 = INFINITY, y1 = -INFINITY;
  int64_t base_id = -1;
  uint32_t best_count = 0, n_kfs = 0;
  for (uint32_t k = 0; k < n; k++) {
    if (!v->r_inl[k]) continue;
    x0 = std::min(x0, v->r_p[2 * k]);
    x1 = std::max(x1, v->r_p[2 * k]);
    y0 = std::min(y0, v->r_p[2 * k + 1]);
    y1 = std::max(y1, v->r_p[2 * k + 1]);
    const int64_t kf = v->lms[v->t_ids[k]].kf;
    bool first = true;  // first inlier of this keyframe (in match order, as the TS Map's insertion order)
    for (uint32_t j = 0; j < k && first; j++)
      if (v->r_inl[j] && v->lms[v->t_ids[j]].kf == kf) first = false;
    if (!first) continue;
    n_kfs++;
    uint32_t c = 0;
    for (uint32_t j = k; j < n; j++)
      if (v->r_inl[j] && v->lms[v->t_ids[j]].kf == kf) c++;
    if (c > best_count) {
      best_count = c;
      base_id = kf;
    }
  }
  if (n_kfs < 2 || (x1 - x0) * (y1 - y0) < 0.1 * w * h) return false;
  const Keyframe* base = keyframe(v, base_id);
  if (!base) return false;
  double dt, dr;
  rt_distance(T, R, &dt, &dr);
  const double path = std::max(0.0, v->odometer - base->odo);
  // 2. Plausibility gate.
  if (dt > kLoopGateM + kLoopGatePerM * path || dr / kDeg > kLoopGateDeg + kLoopGateDegPerM * path) {
    v->n_loop_cands = 0;
    return false;
  }
  if (dt < kLoopMinCorrectionM || dt < kLoopMinCorrectionSigma * rel_std * kAssumedSigmaPx * depth) {
    v->n_loop_cands = 0;
    return false;
  }
  // 3. Consistency of consecutive detections (corrections in the map frame).
  LoopCand c{};
  c.us = f.ts_us;
  double CR[3], dRm[9];
  center(R, CR);
  for (int i = 0; i < 3; i++) c.dC[i] = CR[i] - C[i];
  // logSO3(R_loopᵀ · R_cur)
  for (int r = 0; r < 3; r++)
    for (int q = 0; q < 3; q++) dRm[r * 3 + q] = R[r] * T[q] + R[3 + r] * T[3 + q] + R[6 + r] * T[6 + q];
  log_so3(dRm, c.dR);
  uint32_t kept = 0;
  for (uint32_t i = 0; i < v->n_loop_cands; i++)
    if (f.ts_us - v->loop_cands[i].us < kLoopCandsUs) v->loop_cands[kept++] = v->loop_cands[i];
  v->n_loop_cands = kept;
  uint32_t agree = 0;
  for (uint32_t i = 0; i < kept; i++) {
    const LoopCand& x = v->loop_cands[i];
    const double a[3] = {x.dC[0] - c.dC[0], x.dC[1] - c.dC[1], x.dC[2] - c.dC[2]};
    const double b[3] = {x.dR[0] - c.dR[0], x.dR[1] - c.dR[1], x.dR[2] - c.dR[2]};
    if (len3(a) <= kLoopAgreeM && len3(b) <= kLoopAgreeDeg * kDeg) agree++;
  }
  if (kept && agree < kept) {
    v->loop_cands[0] = c;
    v->n_loop_cands = 1;
    return false;
  }
  if (v->n_loop_cands < kMaxLoopCands) v->loop_cands[v->n_loop_cands++] = c;
  if (v->n_loop_cands < kLoopConfirm) return false;
  v->n_loop_cands = 0;
  const Keyframe b = *base;
  apply_correction(v, b, T, R);
  std::memcpy(Tout, R, 12 * sizeof(double));
  v->last_loop_us = f.ts_us;
  v->has_loop = true;
  return true;
}

// tracker.ts localBA: a window of up to 8 frames taken every 10 cm (or 0.7 s), points seen twice in it are free
// unless they carry the metric frame (made with the marker or older than the window); the two oldest frames and
// every frame with the marker are fixed. Returns true and writes T when the adjustment is accepted.
bool local_ba(Vo* v, const double* K, int64_t now, double* T, bool marker_in_view) {
  const bool gyro = v->ba_gacc_ok;
  if (v->n_ba) {
    const BaFrame& last = v->ba[v->n_ba - 1];
    double dt, dr;
    rt_distance(last.T, T, &dt, &dr);
    // A turn alone is a reason only with the gyroscope: without it, frames from a fast turn have no baseline and the
    // window's rotation goes unconstrained.
    const double turn_deg = gyro ? kBaMinTurnDeg : INFINITY;
    if (dt < kBaMinMoveM && dr / kDeg < turn_deg && now - last.us < kBaMaxGapUs) return false;
  }
  const bool prior = v->n_ba > 0 && gyro;
  const int64_t prev_us = v->n_ba ? v->ba[v->n_ba - 1].us : now;
  if (v->n_ba == kBaWindow) {
    std::memmove(v->ba, v->ba + 1, sizeof(BaFrame) * (kBaWindow - 1));
    v->n_ba--;
  }
  BaFrame& fr = v->ba[v->n_ba++];
  fr.us = now;
  std::memcpy(fr.T, T, sizeof fr.T);
  fr.anchored = marker_in_view;
  fr.has_prior = prior;
  std::memcpy(fr.prior_R, v->ba_gacc, sizeof fr.prior_R);
  fr.prior_dt = static_cast<double>(now - prev_us) / 1e6;
  {
    const double I[9] = {1, 0, 0, 0, 1, 0, 0, 0, 1};
    std::memcpy(v->ba_gacc, I, sizeof I);
    v->ba_gacc_ok = true;
  }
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
  uint32_t nP = 0;
  for (uint32_t i = 1; i < nW; i++) {
    const BaFrame& f = v->ba[i];
    if (!f.has_prior) continue;
    v->ba_prior_idx[2 * nP] = static_cast<int32_t>(i - 1);
    v->ba_prior_idx[2 * nP + 1] = static_cast<int32_t>(i);
    std::memcpy(v->ba_prior_rel + 10 * nP, f.prior_R, sizeof f.prior_R);
    const double dt = f.prior_dt;
    v->ba_prior_rel[10 * nP + 9] = std::sqrt((kGyroBiasSigma * dt) * (kGyroBiasSigma * dt) + kGyroNoise * kGyroNoise * dt + 1e-6);
    nP++;
  }
  // Outdoor: free points near the floor and well under the camera are pulled to y = 0 (holds the metric scale).
  uint32_t nPl = 0;
  if (v->outdoor) {
    double C[3];
    center(T, C);
    for (uint32_t j = 0; j < nX; j++) {
      const double y = v->ba_points[3 * j + 1];
      if (v->ba_point_fixed[j] || std::fabs(y) >= kFloorBandM || C[1] - y <= kFloorMinBelowM) continue;
      v->ba_plane_idx[nPl] = static_cast<int32_t>(j);
      double* nd = v->ba_plane_nd + 5 * nPl;
      nd[0] = 0;
      nd[1] = 1;
      nd[2] = 0;
      nd[3] = 0;
      nd[4] = kFloorPriorSigmaM;
      nPl++;
    }
  }
  double stats[4];
  const ar_status s = ba_solve_planes(K, nW, v->ba_poses, v->ba_pose_fixed, nX, v->ba_points, v->ba_point_fixed, nO,
                                      v->ba_obs_idx, v->ba_obs_xy, nP, v->ba_prior_idx, v->ba_prior_rel, nPl, v->ba_plane_idx, v->ba_plane_nd, kAssumedSigmaPx,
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

Vo* vo_create(uint32_t max_w, uint32_t max_h, double marker_size_m, bool outdoor) {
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
  v->q_desc = static_cast<uint32_t*>(std::calloc(static_cast<size_t>(kDescWords) * kRelocMaxQuery, sizeof(uint32_t)));
  v->q_xy = static_cast<double*>(std::calloc(2 * kRelocMaxQuery, sizeof(double)));
  v->t_desc = static_cast<uint32_t*>(std::calloc(static_cast<size_t>(kDescWords) * kMaxLandmarks, sizeof(uint32_t)));
  v->t_ids = static_cast<int32_t*>(std::calloc(kMaxLandmarks, sizeof(int32_t)));
  v->match_scratch = static_cast<int32_t*>(std::calloc(3 * kRelocMaxQuery + 2 * kMaxLandmarks, sizeof(int32_t)));
  v->matches = static_cast<DescMatch*>(std::calloc(kRelocMaxQuery, sizeof(DescMatch)));
  v->r_X = static_cast<double*>(std::calloc(3 * kRelocMaxQuery, sizeof(double)));
  v->r_p = static_cast<double*>(std::calloc(2 * kRelocMaxQuery, sizeof(double)));
  v->r_w = static_cast<double*>(std::calloc(kRelocMaxQuery, sizeof(double)));
  v->r_depth = static_cast<double*>(std::calloc(kRelocMaxQuery, sizeof(double)));
  v->r_bear = static_cast<double*>(std::calloc(3 * kRelocMaxQuery, sizeof(double)));
  v->r_inl = static_cast<uint8_t*>(std::calloc(kRelocMaxQuery, 1));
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
  v->ba_plane_idx = static_cast<int32_t*>(std::calloc(kBaMaxPoints, sizeof(int32_t)));
  v->ba_plane_nd = static_cast<double*>(std::calloc(5 * kBaMaxPoints, sizeof(double)));
  v->outdoor = outdoor;
  v->kfs = static_cast<Keyframe*>(std::calloc(kMaxKeyframes, sizeof(Keyframe)));
  v->chain = static_cast<double*>(std::calloc(40 * static_cast<size_t>(kMaxKeyframes + 2), sizeof(double)));
  v->g_lm = static_cast<int32_t*>(std::calloc(kRelocMaxQuery, sizeof(int32_t)));
  v->g_d = static_cast<int32_t*>(std::calloc(kRelocMaxQuery, sizeof(int32_t)));
  v->cand = static_cast<int32_t*>(std::calloc(kMaxLandmarks, sizeof(int32_t)));
  const size_t grid_cells = static_cast<size_t>(max_w / 8 + 2) * (max_h / 8 + 2);
  v->grid_mark = static_cast<uint8_t*>(std::calloc(grid_cells, 1));
  v->grid_head = static_cast<int32_t*>(std::calloc(grid_cells, sizeof(int32_t)));
  v->grid_next = static_cast<int32_t*>(std::calloc(kRelocMaxQuery, sizeof(int32_t)));
  if (!v->grid_mark || !v->grid_head || !v->grid_next || !v->kfs || !v->chain || !v->g_lm || !v->g_d || !v->cand || !v->blurred || !v->blur_tmp || !v->q_desc || !v->q_xy || !v->t_desc || !v->t_ids || !v->match_scratch || !v->matches ||
      !v->r_X || !v->r_p || !v->r_w || !v->r_depth || !v->r_bear || !v->r_inl || !v->ba || !v->ba_poses || !v->ba_pose_fixed || !v->ba_points || !v->ba_point_fixed || !v->ba_point_lm ||
      !v->ba_obs_idx || !v->ba_obs_xy || !v->ba_scratch || !v->ba_plane_idx || !v->ba_plane_nd || !v->pyr[0] || !v->pyr[1] || !v->tracks || !v->lms || !v->tpl || !v->free_slots || !v->klt_buf || !v->pts ||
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
  std::free(v->ba_plane_idx);
  std::free(v->ba_plane_nd);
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
  std::free(v->kfs);
  std::free(v->chain);
  std::free(v->g_lm);
  std::free(v->g_d);
  std::free(v->cand);
  std::free(v->grid_mark);
  std::free(v->grid_head);
  std::free(v->grid_next);
  std::free(v->s_img);
  std::free(v->s_blur);
  std::free(v->s_tmp);
  std::free(v->s_corner_scratch);
  std::free(v->s_corner_out);
  std::free(v);
}

uint32_t vo_landmark_slots(const Vo* v) { return v->n_lm_used; }
uint32_t vo_landmarks_alive(const Vo* v) { return v->n_lm_alive; }

bool vo_landmark(const Vo* v, uint32_t slot, VoMapPoint* out) {
  if (slot >= v->n_lm_used || !v->lms[slot].alive) return false;
  const Landmark& l = v->lms[slot];
  out->X[0] = l.X[0];
  out->X[1] = l.X[1];
  out->X[2] = l.X[2];
  out->seen = l.seen;
  out->anchored = l.anchored;
  std::memcpy(out->desc, l.desc, sizeof out->desc);
  return true;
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
  v->ba_gacc_ok = false;
  v->lost_frames = 0;
  v->rng = Rng{1};  // tracker.ts seed 1
  v->n_kf = v->kf_head = 0;
  v->next_kf = 0;
  v->odometer = 0;
  v->n_loop_cands = 0;
  v->last_loop_us = 0;
  v->has_loop = false;
  v->loop_tick = 0;
  v->scene_depth = 0;
  v->far_scene = false;
  v->prior_loaded = false;
  v->ever_posed = false;
}

bool vo_prior_begin(Vo* v) {
  if (!v->s_img) {
    // Largest scaled image: 1 / min scale of the configured maximum frame (rounded up, plus a row and column).
    const double up = 1 / kPriorScales[0];
    const uint32_t mw = static_cast<uint32_t>(std::ceil(v->max_w * up)) + 1, mh = static_cast<uint32_t>(std::ceil(v->max_h * up)) + 1;
    const size_t px = static_cast<size_t>(mw) * mh + 1;
    const uint32_t cap = corner_cells(mw, mh);
    float* img = static_cast<float*>(std::calloc(px, sizeof(float)));
    float* blur = static_cast<float*>(std::calloc(px, sizeof(float)));
    float* tmp = static_cast<float*>(std::calloc(px, sizeof(float)));
    void* scratch = std::calloc(1, corners_scratch_bytes(static_cast<int32_t>(mw), static_cast<int32_t>(mh), 10));
    double* out = static_cast<double*>(std::calloc(3 * static_cast<size_t>(cap), sizeof(double)));
    if (!img || !blur || !tmp || !scratch || !out) {
      std::free(img);
      std::free(blur);
      std::free(tmp);
      std::free(scratch);
      std::free(out);
      return false;
    }
    v->s_img = img;
    v->s_blur = blur;
    v->s_tmp = tmp;
    v->s_corner_scratch = scratch;
    v->s_corner_out = out;
    v->s_corner_cap = cap;
  }
  vo_reset(v);
  return true;
}

bool vo_prior_add(Vo* v, const VoMapPoint& p) {
  if (v->n_lm_used >= kMaxLandmarks) return false;
  Landmark& l = v->lms[v->n_lm_used++];
  std::memcpy(l.X, p.X, sizeof l.X);
  std::memcpy(l.desc, p.desc, sizeof l.desc);
  l.seen = p.seen;
  l.created_us = l.last_seen_us = kPriorCreatedUs;
  l.kf = -1;
  l.anchored = true;
  l.prior = true;
  l.alive = true;
  v->n_lm_alive++;
  // The session starts from the map: no marker needed, the next frames search for it (relocalisation).
  v->initialized = true;
  v->prior_loaded = true;
  return true;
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
  if (f.has_gyro && v->ba_gacc_ok) {
    double tmp[9];
    mat_mul(f.gyro_dR, v->ba_gacc, tmp);
    std::memcpy(v->ba_gacc, tmp, sizeof tmp);
  } else {
    v->ba_gacc_ok = false;
  }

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
          const bool take_marker = fused.ok && fused_off > vo_off + 0.01;
          // Reacquisition with too few steady points and a fit worse than the map alone: the drifted points are in the
          // fit, so the marker is the only reference. Move them onto it now; left in place they fight every later
          // marker frame and the tracker loses the map when the marker leaves (large-area seed 2: 9 s lost).
          if (take_marker && reacquire && !steady_only) correct_drifting(v, vo.T, m.T, f.ts_us);
          if (take_marker) {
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
        v->odometer += len3(d);
      }
      if (r.marker_used && !conflict) v->path_since_marker = 0;
    }

    // 7. Loop closure: an older part of the map seen again (no marker needed).
    if (posed && !mk && r.source == kVoSrcMap && (!v->has_loop || f.ts_us - v->last_loop_us >= kLoopCooldownUs) &&
        ++v->loop_tick % kLoopEvery == 0) {
      double Tl[12];
      if (try_loop(v, f, T, Tl)) {
        std::memcpy(T, Tl, sizeof T);
        r.loop = true;
      }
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
    if (posed) update_scene_depth(v, T);
    const double map_factor = v->far_scene ? kFarLimitedMapFactor : kLimitedMapFactor;
    const bool mappable = posed && (r.state == kVoTracking ||
                                    (r.state == kVoLimited && ref_n_inl >= kLimitedInliers + 2 &&
                                     ref_rel_std * kAssumedSigmaPx <= kMaxRelStd * map_factor));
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
      if (floor_seed_ok(v, mapT)) free_slots_for_seeding(v, K, mapT);
      spawn_tracks(v, f, mapT);
    } else if (posed && v->far_scene) {
      // Far scene, not mappable (turning round at the end of a street): new tracks keep coming, so there is something
      // to triangulate once the pose is good again; outdoors, tracks going down to the paving are placed at once.
      if (floor_seed_ok(v, T)) {
        free_slots_for_seeding(v, K, T);
        uint32_t n = 0;
        for (uint32_t i = 0; i < v->n_tracks; i++)
          if (v->tracks[i].lm < 0 && seed_on_floor(v, f, T, v->tracks[i], false)) n++;
        if (n) {
          r.new_landmarks += n;
          add_keyframe(v, f.ts_us, T);
        }
      }
      spawn_tracks(v, f, T);
    } else if (!posed) {
      // Lost: tracks keep following the image; unmapped tracks lose their (unknown) birth pose.
      for (uint32_t i = 0; i < v->n_tracks; i++) v->tracks[i].has_birth = false;
    }
  }

  if (posed) {
    v->ever_posed = true;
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
