// Native tracker behind an opaque handle (ar_map/tracker.h). Phase 1: the
// lifecycle, input validation and the marker pose (homography as in
// prototypes/marker-core/src/pose.ts, then the same robust refinement as
// prototypes/visual-tracking/src/marker.ts markerPose through ar_pnp_refine).
// Visual odometry and the map come in later phases behind the same ABI.
#include "ar_map/tracker.h"

#include <cmath>
#include <cstddef>
#include <cstring>
#include <limits>
#include <new>
#include <utility>

#include "ar_map/vision.h"

struct ar_tracker {
  ar_tracker_config_v1 cfg;
  bool has_last_ts;
  int64_t last_ts;
  bool ever_posed;
};

// Layout pinned for P/Invoke (64-bit targets: arm64-v8a, x86_64, desktop). 32-bit layouts differ only by the
// pointer fields, which managed wrappers declare as IntPtr.
static_assert(sizeof(ar_tracker_config_v1) == 40 && offsetof(ar_tracker_config_v1, marker_size_m) == 24, "config layout");
static_assert(sizeof(ar_tracker_marker_v1) == 72 && offsetof(ar_tracker_marker_v1, corners) == 8, "marker layout");
static_assert(sizeof(void*) != 8 || (sizeof(ar_tracker_frame_v1) == 96 && offsetof(ar_tracker_frame_v1, data) == 40 &&
                                     offsetof(ar_tracker_frame_v1, fx) == 48 && offsetof(ar_tracker_frame_v1, markers) == 88),
              "frame layout");
static_assert(sizeof(ar_tracker_result_v1) == 120 && offsetof(ar_tracker_result_v1, map_from_camera) == 32 &&
                  offsetof(ar_tracker_result_v1, reproj_rms_px) == 88,
              "result layout");

namespace {

constexpr uint32_t kMinSide = 16, kMaxSide = 4096, kMaxMarkers = 64;

bool finite(double v) { return std::isfinite(v); }

bool valid_config(const ar_tracker_config_v1* c) {
  return c && c->struct_size == sizeof(ar_tracker_config_v1) && c->version == 1 && c->marker_id >= 0 && c->marker_id <= 249 &&
         c->max_width >= kMinSide && c->max_width <= kMaxSide && c->max_height >= kMinSide && c->max_height <= kMaxSide &&
         c->max_markers >= 1 && c->max_markers <= kMaxMarkers && finite(c->marker_size_m) && c->marker_size_m > 0 &&
         c->marker_size_m <= 10 && c->flags == 0 && c->reserved == 0;
}

bool valid_frame(const ar_tracker* t, const ar_tracker_frame_v1* f) {
  if (!f || f->struct_size != sizeof(ar_tracker_frame_v1) || f->version != 1) return false;
  if (f->format != AR_PIXEL_GRAY8 || !f->data) return false;
  if (f->width < kMinSide || f->height < kMinSide || f->width > t->cfg.max_width || f->height > t->cfg.max_height) return false;
  if (f->stride_bytes < f->width) return false;
  // stride * (height - 1) + width without overflow: both factors are < 2^32, so the product fits in 64 bits.
  const uint64_t need = static_cast<uint64_t>(f->stride_bytes) * (f->height - 1) + f->width;
  if (f->data_len < need) return false;
  if (!finite(f->fx) || !finite(f->fy) || !finite(f->cx) || !finite(f->cy) || !(f->fx > 0) || !(f->fy > 0)) return false;
  if (t->has_last_ts && f->timestamp_us <= t->last_ts) return false;
  if (f->markers_detected > 1) return false;
  if (f->markers_detected == 0 && f->marker_count != 0) return false;
  if (f->marker_count > t->cfg.max_markers) return false;
  if (f->marker_count > 0 && !f->markers) return false;
  for (uint32_t i = 0; i < f->marker_count; i++) {
    if (f->markers[i].reserved != 0) return false;
    for (double v : f->markers[i].corners)
      if (!finite(v)) return false;
  }
  return true;
}

bool valid_result(const ar_tracker_result_v1* r) {
  return r && r->struct_size == sizeof(ar_tracker_result_v1) && r->version == 1;
}

// Gaussian elimination with partial pivoting on an 8×9 augmented system (pose.ts solve).
bool solve8(double m[8][9], double x[8]) {
  for (int c = 0; c < 8; c++) {
    int piv = c;
    for (int r = c + 1; r < 8; r++)
      if (std::fabs(m[r][c]) > std::fabs(m[piv][c])) piv = r;
    if (std::fabs(m[piv][c]) < 1e-12) return false;
    if (piv != c)
      for (int k = 0; k < 9; k++) std::swap(m[c][k], m[piv][k]);
    for (int r = c + 1; r < 8; r++) {
      const double f = m[r][c] / m[c][c];
      for (int k = c; k < 9; k++) m[r][k] -= f * m[c][k];
    }
  }
  for (int r = 7; r >= 0; r--) {
    double s = m[r][8];
    for (int k = r + 1; k < 8; k++) s -= m[r][k] * x[k];
    x[r] = s / m[r][r];
  }
  return true;
}

double norm3(const double v[3]) { return std::sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]); }

// cam_from_map (CV axes, R row-major + t) of the marker from its 4 corners: homography + Zhang + Gram–Schmidt
// (marker-core pose.ts), then marker_from_map: marker (x, y, z) = map (X, -Z, Y) (marker.ts).
bool marker_init(const ar_tracker_frame_v1* f, const double* c, double s, double T[12]) {
  const double h = s / 2;
  const double obj[4][2] = {{-h, h}, {h, h}, {h, -h}, {-h, -h}};
  double m[8][9];
  for (int i = 0; i < 4; i++) {
    const double x = obj[i][0], y = obj[i][1];
    const double u = (c[2 * i] - f->cx) / f->fx, v = (c[2 * i + 1] - f->cy) / f->fy;
    const double r1[9] = {x, y, 1, 0, 0, 0, -u * x, -u * y, u};
    const double r2[9] = {0, 0, 0, x, y, 1, -v * x, -v * y, v};
    for (int k = 0; k < 9; k++) {
      m[2 * i][k] = r1[k];
      m[2 * i + 1][k] = r2[k];
    }
  }
  double H[8];
  if (!solve8(m, H)) return false;
  double h1[3] = {H[0], H[3], H[6]}, h2[3] = {H[1], H[4], H[7]}, h3[3] = {H[2], H[5], 1.0};
  double lambda = 2 / (norm3(h1) + norm3(h2));
  if (h3[2] < 0) lambda = -lambda;
  for (int i = 0; i < 3; i++) {
    h1[i] *= lambda;
    h2[i] *= lambda;
    h3[i] *= lambda;
  }
  const double n1 = norm3(h1);
  const double r1[3] = {h1[0] / n1, h1[1] / n1, h1[2] / n1};
  const double d = r1[0] * h2[0] + r1[1] * h2[1] + r1[2] * h2[2];
  double r2[3] = {h2[0] - r1[0] * d, h2[1] - r1[1] * d, h2[2] - r1[2] * d};
  const double n2 = norm3(r2);
  for (double& v : r2) v /= n2;
  const double r3[3] = {r1[1] * r2[2] - r1[2] * r2[1], r1[2] * r2[0] - r1[0] * r2[2], r1[0] * r2[1] - r1[1] * r2[0]};
  // cam_from_marker R columns r1 r2 r3; cam_from_map = cam_from_marker · marker_from_map, whose columns
  // (images of map X, Y, Z) are marker (1,0,0), (0,0,1), (0,-1,0) → r1, r3, -r2.
  const double R[9] = {r1[0], r3[0], -r2[0], r1[1], r3[1], -r2[1], r1[2], r3[2], -r2[2]};
  for (int i = 0; i < 9; i++) T[i] = R[i];
  T[9] = h3[0];
  T[10] = h3[1];
  T[11] = h3[2];
  for (int i = 0; i < 12; i++)
    if (!finite(T[i])) return false;
  return true;
}

ar_quat quat_from_rows(const double m[9]) {
  const double m00 = m[0], m01 = m[1], m02 = m[2], m10 = m[3], m11 = m[4], m12 = m[5], m20 = m[6], m21 = m[7], m22 = m[8];
  const double tr = m00 + m11 + m22;
  double x, y, z, w, s;
  if (tr > 0) {
    s = std::sqrt(tr + 1) * 2;
    x = (m21 - m12) / s; y = (m02 - m20) / s; z = (m10 - m01) / s; w = 0.25 * s;
  } else if (m00 > m11 && m00 > m22) {
    s = std::sqrt(1 + m00 - m11 - m22) * 2;
    x = 0.25 * s; y = (m01 + m10) / s; z = (m02 + m20) / s; w = (m21 - m12) / s;
  } else if (m11 > m22) {
    s = std::sqrt(1 + m11 - m00 - m22) * 2;
    x = (m01 + m10) / s; y = 0.25 * s; z = (m12 + m21) / s; w = (m02 - m20) / s;
  } else {
    s = std::sqrt(1 + m22 - m00 - m11) * 2;
    x = (m02 + m20) / s; y = (m12 + m21) / s; z = 0.25 * s; w = (m10 - m01) / s;
  }
  const double n = std::sqrt(x * x + y * y + z * z + w * w);
  return ar_quat{x / n, y / n, z / n, w / n};
}

// map_from_camera (graphics axes) from cam_from_map (CV axes): R_mc = Rᵀ · diag(1, -1, -1), t = -Rᵀ t.
ar_pose map_from_camera(const double T[12]) {
  const double* R = T;
  double M[9];
  for (int r = 0; r < 3; r++)
    for (int c = 0; c < 3; c++) M[r * 3 + c] = R[c * 3 + r] * (c == 0 ? 1.0 : -1.0);
  ar_pose p;
  p.t = ar_vec3{-(R[0] * T[9] + R[3] * T[10] + R[6] * T[11]), -(R[1] * T[9] + R[4] * T[10] + R[7] * T[11]),
                -(R[2] * T[9] + R[5] * T[10] + R[8] * T[11])};
  p.q = quat_from_rows(M);
  return p;
}

struct MarkerPose {
  double T[12];
  double rms;
  uint32_t inliers;
};

// The defining marker's pose, or false (absent, degenerate, refinement rejects it).
bool marker_pose(const ar_tracker* t, const ar_tracker_frame_v1* f, MarkerPose* out) {
  if (!f->markers_detected) return false;
  const ar_tracker_marker_v1* mk = nullptr;
  for (uint32_t i = 0; i < f->marker_count; i++)
    if (f->markers[i].id == t->cfg.marker_id) {
      if (mk) return false;  // two copies of the defining marker in one image: refuse rather than guess
      mk = &f->markers[i];
    }
  if (!mk) return false;
  double init[12];
  if (!marker_init(f, mk->corners, t->cfg.marker_size_m, init)) return false;
  const double h = t->cfg.marker_size_m / 2;
  const double X[12] = {-h, 0, -h, h, 0, -h, h, 0, h, -h, 0, h};  // marker.ts markerCornersInMap
  const double K[4] = {f->fx, f->fy, f->cx, f->cy};
  const double wt[4] = {1, 1, 1, 1};
  const double opts[3] = {15, 100, 4};  // marker.ts: iterations 15, huber 100 px, inlier 4 px
  double T[12], H[36], stats[4];
  uint8_t inl[4];
  if (ar_pnp_refine(K, 4, X, mk->corners, wt, init, opts, T, inl, H, stats) != AR_OK) return false;
  if (stats[0] < 4) return false;
  for (double v : T)
    if (!finite(v)) return false;
  std::memcpy(out->T, T, sizeof T);
  out->rms = stats[1];
  out->inliers = static_cast<uint32_t>(stats[0]);
  return true;
}

}  // namespace

extern "C" {

uint32_t ar_tracker_abi_version(void) { return AR_TRACKER_ABI_VERSION; }

ar_status ar_tracker_create(const ar_tracker_config_v1* config, ar_tracker** out) {
  if (!out || !valid_config(config)) return AR_INVALID;
  ar_tracker* t = new (std::nothrow) ar_tracker{};
  if (!t) return AR_RANGE;
  t->cfg = *config;
  t->has_last_ts = false;
  t->last_ts = 0;
  t->ever_posed = false;
  *out = t;
  return AR_OK;
}

ar_status ar_tracker_push_frame(ar_tracker* t, const ar_tracker_frame_v1* f, ar_tracker_result_v1* out) {
  if (!t || !valid_result(out) || !valid_frame(t, f)) return AR_INVALID;
  MarkerPose mp;
  const bool posed = marker_pose(t, f, &mp);

  ar_tracker_result_v1 r{};
  r.struct_size = sizeof r;
  r.version = 1;
  r.timestamp_us = f->timestamp_us;
  r.map_from_camera = ar_pose{{0, 0, 0}, {0, 0, 0, 1}};
  r.reproj_rms_px = -1;
  r.position_std_m = -1;
  r.rotation_std_rad = -1;
  if (posed) {
    // marker.ts: corners within 2 px RMS track; a looser fit (up to the 4 px inlier gate) is only limited.
    r.state = mp.rms <= 2 ? AR_TRACK_TRACKING : AR_TRACK_LIMITED;
    r.source = AR_POSE_MARKER;
    r.pose_valid = 1;
    r.marker_visible = 1;
    r.map_from_camera = map_from_camera(mp.T);
    r.reproj_rms_px = mp.rms;
    r.inliers = mp.inliers;
  } else {
    // Phase 1 has no map: without the marker there is no pose.
    r.state = t->ever_posed ? AR_TRACK_LOST : AR_TRACK_INITIALIZING;
    r.source = AR_POSE_NONE;
  }
  // Commit only after everything succeeded: state changes and the output are written together.
  t->has_last_ts = true;
  t->last_ts = f->timestamp_us;
  if (posed) t->ever_posed = true;
  *out = r;
  return AR_OK;
}

ar_status ar_tracker_reset(ar_tracker* t) {
  if (!t) return AR_INVALID;
  t->has_last_ts = false;
  t->last_ts = 0;
  t->ever_posed = false;
  return AR_OK;
}

void ar_tracker_destroy(ar_tracker* t) { delete t; }

}  // extern "C"
