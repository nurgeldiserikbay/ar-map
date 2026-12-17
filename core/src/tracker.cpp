// Native tracker behind an opaque handle (ar_map/tracker.h). Phase 1: the
// lifecycle, input validation and the marker pose (homography as in
// prototypes/marker-core/src/pose.ts, then the same robust refinement as
// prototypes/visual-tracking/src/marker.ts markerPose through ar_pnp_refine).
// Phase 2: visual odometry and the map (vo.cpp) behind the same ABI.
#include "ar_map/tracker.h"

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstring>
#include <cstdint>
#include <limits>
#include <new>
#include <utility>

#include "vision_internal.h"
#include "vo.h"

namespace {
constexpr uint32_t kImuRing = 1024;  // samples kept (≈ 5 s at 200 Hz)
constexpr uint32_t kMaxImuBatch = 256;
struct ImuS {
  int64_t ts;
  double w[3];
};
}  // namespace

struct ar_tracker {
  ar_tracker_config_v1 cfg;
  bool has_last_ts;
  int64_t last_ts;
  bool ever_posed;
  ar_map_internal::Vo* vo;
  // IMU (AR_TRACKER_CAP_GYRO).
  bool imu_on;
  double Rcd[9];      // camera <- device
  int64_t imu_off_us; // IMU stamp - camera stamp
  ImuS* ring;         // kImuRing, allocated at create
  uint32_t ring_head, ring_n;
  bool has_imu_ts;
  int64_t last_imu_ts;
  double bias[3];     // gyroscope bias, rad/s, device frame
  // Bias learning: a confidently tracked frame some time ago (cam_from_map rotation, camera time).
  bool has_anchor;
  double anchor_R[9];
  int64_t anchor_us;
};

// Layout pinned for P/Invoke. Tracker ABI 1 is for 64-bit targets only (arm64-v8a, x86_64, desktop); on other
// targets the library still builds (the wasm32 core) but ar_tracker_create returns AR_RANGE. Every field offset is
// listed so a managed wrapper can check the same numbers with Marshal.SizeOf / Marshal.OffsetOf.
#define AR_OFF(T, f, v) (offsetof(T, f) == (v))
static_assert(sizeof(ar_tracker_config_v1) == 40 && AR_OFF(ar_tracker_config_v1, struct_size, 0) &&
                  AR_OFF(ar_tracker_config_v1, version, 4) && AR_OFF(ar_tracker_config_v1, marker_id, 8) &&
                  AR_OFF(ar_tracker_config_v1, max_width, 12) && AR_OFF(ar_tracker_config_v1, max_height, 16) &&
                  AR_OFF(ar_tracker_config_v1, max_markers, 20) && AR_OFF(ar_tracker_config_v1, marker_size_m, 24) &&
                  AR_OFF(ar_tracker_config_v1, flags, 32) && AR_OFF(ar_tracker_config_v1, reserved, 36),
              "config layout");
static_assert(sizeof(ar_tracker_marker_v1) == 72 && AR_OFF(ar_tracker_marker_v1, id, 0) &&
                  AR_OFF(ar_tracker_marker_v1, reserved, 4) && AR_OFF(ar_tracker_marker_v1, corners, 8),
              "marker layout");
static_assert(sizeof(void*) != 8 ||
                  (sizeof(ar_tracker_frame_v1) == 96 && AR_OFF(ar_tracker_frame_v1, struct_size, 0) &&
                   AR_OFF(ar_tracker_frame_v1, version, 4) && AR_OFF(ar_tracker_frame_v1, timestamp_us, 8) &&
                   AR_OFF(ar_tracker_frame_v1, format, 16) && AR_OFF(ar_tracker_frame_v1, width, 20) &&
                   AR_OFF(ar_tracker_frame_v1, height, 24) && AR_OFF(ar_tracker_frame_v1, stride_bytes, 28) &&
                   AR_OFF(ar_tracker_frame_v1, data_len, 32) && AR_OFF(ar_tracker_frame_v1, data, 40) &&
                   AR_OFF(ar_tracker_frame_v1, fx, 48) && AR_OFF(ar_tracker_frame_v1, fy, 56) &&
                   AR_OFF(ar_tracker_frame_v1, cx, 64) && AR_OFF(ar_tracker_frame_v1, cy, 72) &&
                   AR_OFF(ar_tracker_frame_v1, markers_detected, 80) && AR_OFF(ar_tracker_frame_v1, marker_count, 84) &&
                   AR_OFF(ar_tracker_frame_v1, markers, 88)),
              "frame layout");
static_assert(sizeof(ar_tracker_result_v1) == 120 && AR_OFF(ar_tracker_result_v1, struct_size, 0) &&
                  AR_OFF(ar_tracker_result_v1, version, 4) && AR_OFF(ar_tracker_result_v1, timestamp_us, 8) &&
                  AR_OFF(ar_tracker_result_v1, state, 16) && AR_OFF(ar_tracker_result_v1, source, 20) &&
                  AR_OFF(ar_tracker_result_v1, pose_valid, 24) && AR_OFF(ar_tracker_result_v1, marker_used, 28) &&
                  AR_OFF(ar_tracker_result_v1, map_from_camera, 32) && AR_OFF(ar_tracker_result_v1, reproj_rms_px, 88) &&
                  AR_OFF(ar_tracker_result_v1, position_std_m, 96) && AR_OFF(ar_tracker_result_v1, rotation_std_rad, 104) &&
                  AR_OFF(ar_tracker_result_v1, inliers, 112) && AR_OFF(ar_tracker_result_v1, reserved, 116),
              "result layout");
static_assert(sizeof(ar_tracker_imu_config_v1) == 96 && AR_OFF(ar_tracker_imu_config_v1, struct_size, 0) &&
                  AR_OFF(ar_tracker_imu_config_v1, version, 4) && AR_OFF(ar_tracker_imu_config_v1, camera_from_device, 8) &&
                  AR_OFF(ar_tracker_imu_config_v1, imu_minus_camera_us, 80) && AR_OFF(ar_tracker_imu_config_v1, flags, 88) &&
                  AR_OFF(ar_tracker_imu_config_v1, reserved, 92),
              "imu config layout");
static_assert(sizeof(ar_tracker_map_point_v1) == 32 && AR_OFF(ar_tracker_map_point_v1, position, 0) &&
                  AR_OFF(ar_tracker_map_point_v1, seen, 24) && AR_OFF(ar_tracker_map_point_v1, flags, 28),
              "map point layout");
static_assert(sizeof(ar_tracker_map_landmark_v1) == 64 && AR_OFF(ar_tracker_map_landmark_v1, position, 0) &&
                  AR_OFF(ar_tracker_map_landmark_v1, seen, 24) && AR_OFF(ar_tracker_map_landmark_v1, flags, 28) &&
                  AR_OFF(ar_tracker_map_landmark_v1, descriptor, 32),
              "map landmark layout");
static_assert(sizeof(ar_tracker_imu_sample_v1) == 56 && AR_OFF(ar_tracker_imu_sample_v1, timestamp_us, 0) &&
                  AR_OFF(ar_tracker_imu_sample_v1, gyro_rad_s, 8) && AR_OFF(ar_tracker_imu_sample_v1, accel_m_s2, 32),
              "imu sample layout");
static_assert(sizeof(void*) != 8 ||
                  (sizeof(ar_tracker_imu_batch_v1) == 24 && AR_OFF(ar_tracker_imu_batch_v1, struct_size, 0) &&
                   AR_OFF(ar_tracker_imu_batch_v1, version, 4) && AR_OFF(ar_tracker_imu_batch_v1, count, 8) &&
                   AR_OFF(ar_tracker_imu_batch_v1, reserved, 12) && AR_OFF(ar_tracker_imu_batch_v1, samples, 16)),
              "imu batch layout");
#undef AR_OFF

namespace {

constexpr uint32_t kMinSide = 16, kMaxSide = 4096, kMaxMarkers = 64;
// Row padding budget: stride_bytes <= width + kMaxRowPad. Covers aligned camera planes (Android Y planes pad rows
// to 16..256 bytes) while keeping the byte span the tracker may read small and representable on every target.
constexpr uint32_t kMaxRowPad = 4096;
constexpr int32_t kMaxMarkerId = 249;  // ARUCO_MIP_36h12 has 250 codes
// Pose acceptance gates (marker-only).
constexpr double kMinDepthM = 0.01;       // every corner at least 1 cm in front of the camera
constexpr double kMinSidePx = 8;          // shortest projected side; below it the corners carry almost no pose
constexpr double kMinAreaPx = 100;        // projected area
constexpr double kMinCrossFraction = 0.05;  // |cross| / (|a| |b|) at every corner: no near-collinear corners

bool finite(double v) { return std::isfinite(v); }

bool valid_config(const ar_tracker_config_v1* c) {
  return c && c->struct_size == sizeof(ar_tracker_config_v1) && c->version == 1 && c->marker_id >= 0 && c->marker_id <= 249 &&
         c->max_width >= kMinSide && c->max_width <= kMaxSide && c->max_height >= kMinSide && c->max_height <= kMaxSide &&
         c->max_markers >= 1 && c->max_markers <= kMaxMarkers && finite(c->marker_size_m) && c->marker_size_m > 0 &&
         c->marker_size_m <= 10 && (c->flags & ~AR_TRACKER_CONFIG_OUTDOOR) == 0 && c->reserved == 0;
}

bool valid_frame(const ar_tracker* t, const ar_tracker_frame_v1* f) {
  if (!f || f->struct_size != sizeof(ar_tracker_frame_v1) || f->version != 1) return false;
  if (f->format != AR_PIXEL_GRAY8 || !f->data) return false;
  if (f->width < kMinSide || f->height < kMinSide || f->width > t->cfg.max_width || f->height > t->cfg.max_height) return false;
  if (f->stride_bytes < f->width || f->stride_bytes - f->width > kMaxRowPad) return false;
  // stride * (height - 1) + width: with the limits above at most (4096 + 4096) * 4095 + 4096 bytes, far below
  // SIZE_MAX on every supported target; checked anyway so a change of limits cannot overflow silently.
  const uint64_t need = static_cast<uint64_t>(f->stride_bytes) * (f->height - 1) + f->width;
  if (need > static_cast<uint64_t>(SIZE_MAX) || f->data_len < need) return false;
  if (!finite(f->fx) || !finite(f->fy) || !finite(f->cx) || !finite(f->cy) || !(f->fx > 0) || !(f->fy > 0)) return false;
  if (t->has_last_ts && f->timestamp_us <= t->last_ts) return false;
  if (f->markers_detected > 1) return false;
  if (f->markers_detected == 0 && f->marker_count != 0) return false;
  if (f->marker_count > t->cfg.max_markers) return false;
  if (f->marker_count > 0 && !f->markers) return false;
  for (uint32_t i = 0; i < f->marker_count; i++) {
    if (f->markers[i].reserved != 0 || f->markers[i].id < 0 || f->markers[i].id > kMaxMarkerId) return false;
    for (double v : f->markers[i].corners)
      if (!finite(v)) return false;
  }
  return true;
}

// ---- IMU helpers

void m3_mul(const double* A, const double* B, double* C) {
  for (int r = 0; r < 3; r++)
    for (int c = 0; c < 3; c++) C[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c];
}
void m3_t(const double* A, double* B) {
  for (int r = 0; r < 3; r++)
    for (int c = 0; c < 3; c++) B[c * 3 + r] = A[r * 3 + c];
}
void exp_so3(const double* w, double* R) {  // Rodrigues
  const double th = std::sqrt(w[0] * w[0] + w[1] * w[1] + w[2] * w[2]);
  const double a = th < 1e-9 ? 1 - th * th / 6 : std::sin(th) / th;
  const double b = th < 1e-9 ? 0.5 - th * th / 24 : (1 - std::cos(th)) / (th * th);
  const double K[9] = {0, -w[2], w[1], w[2], 0, -w[0], -w[1], w[0], 0};
  double K2[9];
  m3_mul(K, K, K2);
  for (int i = 0; i < 9; i++) R[i] = (i % 4 == 0 ? 1.0 : 0.0) + a * K[i] + b * K2[i];
}
void log_so3(const double* R, double* w) {
  const double c = std::max(-1.0, std::min(1.0, (R[0] + R[4] + R[8] - 1) / 2));
  const double th = std::acos(c);
  const double f = th < 1e-6 ? 0.5 : th / (2 * std::sin(th));
  w[0] = f * (R[7] - R[5]);
  w[1] = f * (R[2] - R[6]);
  w[2] = f * (R[3] - R[1]);
}
bool proper_rotation(const double* R) {
  for (int i = 0; i < 9; i++)
    if (!finite(R[i])) return false;
  double RRt[9], Rt[9];
  m3_t(R, Rt);
  m3_mul(R, Rt, RRt);
  for (int i = 0; i < 9; i++)
    if (std::fabs(RRt[i] - (i % 4 == 0 ? 1.0 : 0.0)) > 1e-6) return false;
  const double det = R[0] * (R[4] * R[8] - R[5] * R[7]) - R[1] * (R[3] * R[8] - R[5] * R[6]) + R[2] * (R[3] * R[7] - R[4] * R[6]);
  return std::fabs(det - 1) < 1e-6;
}

const ImuS& ring_at(const ar_tracker* t, uint32_t k) {  // k-th oldest sample
  return t->ring[(t->ring_head + kImuRing - t->ring_n + k) % kImuRing];
}

// Gyroscope rate at IMU time ts: linear between samples, held beyond the ends (ImuBuffer.gyroAt).
void gyro_at(const ar_tracker* t, int64_t ts, uint32_t* hint, double* w) {
  uint32_t k = *hint;
  while (k + 1 < t->ring_n && ring_at(t, k + 1).ts <= ts) k++;
  *hint = k;
  const ImuS& a = ring_at(t, k);
  if (ts <= a.ts || k + 1 >= t->ring_n) {
    for (int i = 0; i < 3; i++) w[i] = a.w[i] - t->bias[i];
    return;
  }
  const ImuS& b = ring_at(t, k + 1);
  const double u = static_cast<double>(ts - a.ts) / static_cast<double>(b.ts - a.ts);
  for (int i = 0; i < 3; i++) w[i] = a.w[i] * (1 - u) + b.w[i] * u - t->bias[i];
}

// Device rotation between camera times c0 < c1 (R_wd(c1) = R_wd(c0) · dRd), bias removed; midpoint rule per segment
// between sample times (ImuBuffer.integrateGyro). False when the buffer does not cover the interval.
bool integrate_gyro(const ar_tracker* t, int64_t c0, int64_t c1, double* dRd) {
  if (!t->imu_on || t->ring_n < 2 || c1 <= c0) return false;
  const int64_t t0 = c0 + t->imu_off_us, t1 = c1 + t->imu_off_us;
  constexpr int64_t kSlackUs = 80000;  // the rate is held beyond the last sample (delivery latency), up to 80 ms
  if (ring_at(t, 0).ts > t0 || ring_at(t, t->ring_n - 1).ts < t1 - kSlackUs) return false;
  double R[9] = {1, 0, 0, 0, 1, 0, 0, 0, 1}, D[9], N[9], w[3], v[3];
  uint32_t k = 0;
  while (k + 1 < t->ring_n && ring_at(t, k + 1).ts <= t0) k++;
  uint32_t hint = k;
  int64_t a = t0;
  uint32_t j = k + 1;
  while (a < t1) {
    const int64_t b = j < t->ring_n && ring_at(t, j).ts < t1 ? ring_at(t, j).ts : t1;
    gyro_at(t, a + (b - a) / 2, &hint, w);
    const double dt = static_cast<double>(b - a) * 1e-6;
    for (int i = 0; i < 3; i++) v[i] = w[i] * dt;
    exp_so3(v, D);
    m3_mul(R, D, N);
    std::memcpy(R, N, sizeof R);
    a = b;
    j++;
  }
  std::memcpy(dRd, R, sizeof R);
  return true;
}

// Camera rotation from the device rotation: R_cw(c1) = Rcd · dRdᵀ · Rcdᵀ · R_cw(c0) (rotateCamByGyro).
void camera_delta(const double* Rcd, const double* dRd, double* dRc) {
  double dRt[9], Rdc[9], A[9];
  m3_t(dRd, dRt);
  m3_t(Rcd, Rdc);
  m3_mul(Rcd, dRt, A);
  m3_mul(A, Rdc, dRc);
}

void clear_imu_state(ar_tracker* t) {
  t->ring_head = t->ring_n = 0;
  t->has_imu_ts = false;
  t->last_imu_ts = 0;
  t->bias[0] = t->bias[1] = t->bias[2] = 0;
  t->has_anchor = false;
}

// Bias from the visual rotation between two confidently tracked frames 0.4–1.5 s apart (TimeOffsetEstimator's
// windows, with the offset known): the integrated gyroscope (current bias removed) against the visual rotation,
// the remaining rate is the bias error; low-pass.
void learn_bias(ar_tracker* t, const double* Rcw, int64_t now, bool good) {
  if (!t->imu_on) return;
  if (!good) {
    t->has_anchor = false;
    return;
  }
  if (!t->has_anchor || now - t->anchor_us > 1500000) {
    std::memcpy(t->anchor_R, Rcw, sizeof t->anchor_R);
    t->anchor_us = now;
    t->has_anchor = true;
    return;
  }
  if (now - t->anchor_us < 400000) return;
  double dRd[9];
  if (integrate_gyro(t, t->anchor_us, now, &dRd[0])) {
    // Visual device rotation: dRd_vis = Rcdᵀ · R_cw0 · R_cw1ᵀ · Rcd.
    double Rdc[9], R1t[9], A[9], B[9], vis[9], gT[9], E[9], e[3];
    m3_t(t->Rcd, Rdc);
    m3_t(Rcw, R1t);
    m3_mul(Rdc, t->anchor_R, A);
    m3_mul(A, R1t, B);
    m3_mul(B, t->Rcd, vis);
    m3_t(dRd, gT);
    m3_mul(gT, vis, E);
    log_so3(E, e);
    const double dt = static_cast<double>(now - t->anchor_us) * 1e-6;
    // gyro = exp((w + δ) dt) with δ the bias still in the readings: gᵀ·vis ≈ exp(−δ dt).
    constexpr double kGain = 0.15;
    for (int i = 0; i < 3; i++) t->bias[i] += kGain * (-e[i] / dt);
  }
  std::memcpy(t->anchor_R, Rcw, sizeof t->anchor_R);
  t->anchor_us = now;
}

bool valid_imu_config(const ar_tracker_imu_config_v1* c) {
  return c && c->struct_size == sizeof(ar_tracker_imu_config_v1) && c->version == 1 && c->flags == 0 && c->reserved == 0 &&
         proper_rotation(c->camera_from_device) && c->imu_minus_camera_us >= -1000000 && c->imu_minus_camera_us <= 1000000;
}

bool valid_imu_batch(const ar_tracker* t, const ar_tracker_imu_batch_v1* b) {
  if (!b || b->struct_size != sizeof(ar_tracker_imu_batch_v1) || b->version != 1 || b->reserved != 0) return false;
  if (b->count < 1 || b->count > kMaxImuBatch || !b->samples) return false;
  bool has = t->has_imu_ts;
  int64_t last = t->last_imu_ts;
  for (uint32_t i = 0; i < b->count; i++) {
    const ar_tracker_imu_sample_v1& x = b->samples[i];
    if (has && x.timestamp_us <= last) return false;
    double w2 = 0, a2 = 0;
    for (int k = 0; k < 3; k++) {
      if (!finite(x.gyro_rad_s[k]) || !finite(x.accel_m_s2[k])) return false;
      w2 += x.gyro_rad_s[k] * x.gyro_rad_s[k];
      a2 += x.accel_m_s2[k] * x.accel_m_s2[k];
    }
    if (w2 > 50.0 * 50.0 || a2 > 500.0 * 500.0) return false;
    has = true;
    last = x.timestamp_us;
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
  ar_pose pose;
  double rms;
  uint32_t inliers;
  double corners[8];
};

// The projected quad is usable: sides not tiny, area not tiny, convex with no near-collinear corners, and
// traversed clockwise on screen (x right, y down) as the printed TL, TR, BR, BL of a marker seen from the front.
bool usable_quad(const double* c) {
  double area2 = 0;
  for (int i = 0; i < 4; i++) {
    const int j = (i + 1) & 3, k = (i + 3) & 3;
    const double ax = c[2 * j] - c[2 * i], ay = c[2 * j + 1] - c[2 * i + 1];
    const double bx = c[2 * k] - c[2 * i], by = c[2 * k + 1] - c[2 * i + 1];
    const double la = std::sqrt(ax * ax + ay * ay), lb = std::sqrt(bx * bx + by * by);
    if (!(la >= kMinSidePx)) return false;
    // At corner i: from the next corner's edge to the previous corner's edge. Clockwise on screen (y down) gives
    // a positive cross product at every corner.
    const double cross = ax * by - ay * bx;
    if (!(cross >= kMinCrossFraction * la * lb)) return false;
    area2 += c[2 * i] * c[2 * j + 1] - c[2 * j] * c[2 * i + 1];
  }
  return std::fabs(area2) / 2 >= kMinAreaPx;
}

// The refined cam_from_map is a proper rotation and every corner lies in front of the camera, with the marker's
// printed side (map +Y) facing it.
bool plausible(const double T[12], const double* X) {
  for (int i = 0; i < 12; i++)
    if (!finite(T[i])) return false;
  const double* R = T;
  for (int a = 0; a < 3; a++)
    for (int b = 0; b < 3; b++) {
      const double d = R[a] * R[b] + R[3 + a] * R[3 + b] + R[6 + a] * R[6 + b];
      if (!(std::fabs(d - (a == b ? 1.0 : 0.0)) < 1e-6)) return false;
    }
  const double det = R[0] * (R[4] * R[8] - R[5] * R[7]) - R[1] * (R[3] * R[8] - R[5] * R[6]) + R[2] * (R[3] * R[7] - R[4] * R[6]);
  if (!(det > 0.999999)) return false;
  for (int i = 0; i < 4; i++) {
    const double z = R[6] * X[3 * i] + R[7] * X[3 * i + 1] + R[8] * X[3 * i + 2] + T[11];
    if (!(z >= kMinDepthM)) return false;
  }
  // Marker normal in camera = R · (0, 1, 0) (column 1); facing the camera when it points back along the ray to the
  // marker centre (t): dot < 0.
  const double nx = R[1], ny = R[4], nz = R[7];
  const double dot = nx * T[9] + ny * T[10] + nz * T[11];
  return dot < 0;
}

bool unit_finite(const ar_pose& p) {
  const double n = p.q.x * p.q.x + p.q.y * p.q.y + p.q.z * p.q.z + p.q.w * p.q.w;
  return finite(p.t.x) && finite(p.t.y) && finite(p.t.z) && finite(p.q.x) && finite(p.q.y) && finite(p.q.z) &&
         finite(p.q.w) && std::fabs(n - 1) < 1e-9;
}

// Pose of one copy of the defining marker. AR_OK with *posed false: degenerate or rejected (a tracking outcome). Any other status is a failure of the call, reported as such without touching the tracker's state.
ar_status marker_pose(const ar_tracker* t, const ar_tracker_frame_v1* f, const ar_tracker_marker_v1* mk, MarkerPose* out,
                      bool* posed) {
  *posed = false;
  if (!mk || !usable_quad(mk->corners)) return AR_OK;
  double init[12];
  if (!marker_init(f, mk->corners, t->cfg.marker_size_m, init)) return AR_OK;
  const double h = t->cfg.marker_size_m / 2;
  const double X[12] = {-h, 0, -h, h, 0, -h, h, 0, h, -h, 0, h};  // marker.ts markerCornersInMap
  if (!plausible(init, X)) return AR_OK;
  const double K[4] = {f->fx, f->fy, f->cx, f->cy};
  const double wt[4] = {1, 1, 1, 1};
  const double opts[3] = {15, 100, 4};  // marker.ts: iterations 15, huber 100 px, inlier 4 px
  double T[12], H[36], stats[4], depths[4];
  uint8_t inl[4];
  const ar_status s = ar_map_internal::pnp_refine(K, 4, X, mk->corners, wt, init, opts, T, inl, H, stats, depths);
  if (s != AR_OK) return s;
  // All four corners must support the pose; the fit must be a finite non-negative RMS.
  if (stats[0] != 4 || !finite(stats[1]) || stats[1] < 0) return AR_OK;
  if (!plausible(T, X)) return AR_OK;
  const ar_pose pose = map_from_camera(T);
  if (!unit_finite(pose)) return AR_OK;
  std::memcpy(out->T, T, sizeof T);
  out->pose = pose;
  out->rms = stats[1];
  out->inliers = 4;
  std::memcpy(out->corners, mk->corners, sizeof out->corners);
  *posed = true;
  return AR_OK;
}

}  // namespace

extern "C" {

uint32_t ar_tracker_abi_version(void) { return AR_TRACKER_ABI_VERSION; }

uint32_t ar_tracker_capabilities(void) {
  return AR_TRACKER_CAP_MARKER_POSE | AR_TRACKER_CAP_VISUAL_ODOMETRY | AR_TRACKER_CAP_GYRO | AR_TRACKER_CAP_MAP_POINTS | AR_TRACKER_CAP_MAP_EXPORT |
         AR_TRACKER_CAP_PRIOR_MAP | AR_TRACKER_CAP_OUTDOOR;
}

ar_status ar_tracker_create(const ar_tracker_config_v1* config, ar_tracker** out) {
  if (!out || !valid_config(config)) return AR_INVALID;
  if (sizeof(void*) != 8) return AR_RANGE;  // tracker ABI 1 layouts are pinned for 64-bit targets only
  ar_tracker* t = new (std::nothrow) ar_tracker{};
  if (!t) return AR_RANGE;
  t->cfg = *config;
  t->has_last_ts = false;
  t->last_ts = 0;
  t->ever_posed = false;
  t->vo = ar_map_internal::vo_create(config->max_width, config->max_height, config->marker_size_m,
                                         (config->flags & AR_TRACKER_CONFIG_OUTDOOR) != 0);
  t->ring = new (std::nothrow) ImuS[kImuRing];
  if (!t->vo || !t->ring) {
    ar_map_internal::vo_destroy(t->vo);
    delete[] t->ring;
    delete t;
    return AR_RANGE;
  }
  t->imu_on = false;
  clear_imu_state(t);
  *out = t;
  return AR_OK;
}

ar_status ar_tracker_push_frame(ar_tracker* t, const ar_tracker_frame_v1* f, ar_tracker_result_v1* out) {
  if (!t || !valid_result(out) || !valid_frame(t, f)) return AR_INVALID;
  // Every copy of the defining marker in this image. One copy: its pose (phase 1). Several: none of them on its own
  // (refuse rather than guess); the visual odometry may still take the one copy its live map pose agrees with.
  ar_map_internal::VoFrame vf{};
  uint32_t copies = 0;
  if (f->markers_detected)
    for (uint32_t i = 0; i < f->marker_count; i++) {
      if (f->markers[i].id != t->cfg.marker_id) continue;
      copies++;
      MarkerPose mp;
      bool posed = false;
      const ar_status s = marker_pose(t, f, &f->markers[i], &mp, &posed);
      if (s != AR_OK) return s;  // a failed call: state and output unchanged
      if (!posed || vf.n_cands >= ar_map_internal::kVoMaxCands) continue;
      ar_map_internal::VoMarker& c = vf.cands[vf.n_cands++];
      c.posed = true;
      std::memcpy(c.T, mp.T, sizeof mp.T);
      std::memcpy(c.corners, mp.corners, sizeof mp.corners);
      c.rms = mp.rms;
    }
  vf.duplicate = copies > 1;

  // Visual odometry: cannot fail and allocates nothing (all buffers are sized at create).
  vf.ts_us = f->timestamp_us;
  vf.data = static_cast<const uint8_t*>(f->data);
  vf.width = f->width;
  vf.height = f->height;
  vf.stride = f->stride_bytes;
  vf.K[0] = f->fx;
  vf.K[1] = f->fy;
  vf.K[2] = f->cx;
  vf.K[3] = f->cy;
  vf.has_gyro = false;
  if (t->imu_on && t->has_last_ts) {
    double dRd[9];
    if (integrate_gyro(t, t->last_ts, f->timestamp_us, dRd)) {
      camera_delta(t->Rcd, dRd, vf.gyro_dR);
      vf.has_gyro = true;
    }
  }
  ar_map_internal::VoResult vr;
  ar_map_internal::vo_step(t->vo, vf, &vr);

  ar_tracker_result_v1 r{};
  r.struct_size = sizeof r;
  r.version = 1;
  r.timestamp_us = f->timestamp_us;
  r.map_from_camera = ar_pose{{0, 0, 0}, {0, 0, 0, 1}};
  r.reproj_rms_px = -1;
  r.position_std_m = -1;
  r.rotation_std_rad = -1;
  bool have = vr.state != ar_map_internal::kVoNone;
  ar_pose pose{};
  if (have) {
    pose = map_from_camera(vr.T);
    // The same output gates as the marker pose: a finite unit quaternion and a finite position.
    if (!unit_finite(pose)) have = false;
  }
  if (have) {
    r.state = vr.state == ar_map_internal::kVoTracking ? AR_TRACK_TRACKING : AR_TRACK_LIMITED;
    r.source = vr.source == ar_map_internal::kVoSrcMarker      ? AR_POSE_MARKER
               : vr.source == ar_map_internal::kVoSrcMarkerMap ? AR_POSE_MARKER_MAP
               : vr.source == ar_map_internal::kVoSrcReloc     ? AR_POSE_RELOC
                                                               : AR_POSE_MAP;
    r.pose_valid = 1;
    r.marker_used = vr.marker_used ? 1 : 0;
    r.map_from_camera = pose;
    r.reproj_rms_px = std::isfinite(vr.rms) && vr.rms >= 0 ? vr.rms : -1;
    r.inliers = vr.inliers;
  } else {
    r.state = t->ever_posed ? AR_TRACK_LOST : AR_TRACK_INITIALIZING;
    r.source = AR_POSE_NONE;
  }
  const bool posed = have;
  // Commit only after everything succeeded: state changes and the output are written together.
  t->has_last_ts = true;
  t->last_ts = f->timestamp_us;
  if (posed) t->ever_posed = true;
  // Only confident map tracking teaches the bias (a marker-only pose jitters more than the bias rotates).
  learn_bias(t, vr.T, f->timestamp_us,
             posed && r.state == AR_TRACK_TRACKING && r.source != AR_POSE_MARKER && r.source != AR_POSE_RELOC && r.inliers >= 40);
  *out = r;
  return AR_OK;
}

ar_status ar_tracker_reset(ar_tracker* t) {
  if (!t) return AR_INVALID;
  t->has_last_ts = false;
  t->last_ts = 0;
  t->ever_posed = false;
  ar_map_internal::vo_reset(t->vo);
  clear_imu_state(t);
  return AR_OK;
}

ar_status ar_tracker_set_imu(ar_tracker* t, const ar_tracker_imu_config_v1* c) {
  if (!t || !valid_imu_config(c)) return AR_INVALID;
  std::memcpy(t->Rcd, c->camera_from_device, sizeof t->Rcd);
  t->imu_off_us = c->imu_minus_camera_us;
  t->imu_on = true;
  clear_imu_state(t);
  return AR_OK;
}

ar_status ar_tracker_push_imu(ar_tracker* t, const ar_tracker_imu_batch_v1* b) {
  if (!t || !t->imu_on || !valid_imu_batch(t, b)) return AR_INVALID;
  for (uint32_t i = 0; i < b->count; i++) {
    const ar_tracker_imu_sample_v1& x = b->samples[i];
    ImuS& s = t->ring[t->ring_head];
    s.ts = x.timestamp_us;
    std::memcpy(s.w, x.gyro_rad_s, sizeof s.w);
    t->ring_head = (t->ring_head + 1) % kImuRing;
    if (t->ring_n < kImuRing) t->ring_n++;
  }
  t->has_imu_ts = true;
  t->last_imu_ts = b->samples[b->count - 1].timestamp_us;
  return AR_OK;
}

ar_status ar_tracker_map_points(const ar_tracker* t, ar_tracker_map_point_v1* out, uint32_t capacity, uint32_t* count) {
  if (!t || !count || (!out && capacity > 0)) return AR_INVALID;
  uint32_t n = 0;
  const uint32_t slots = ar_map_internal::vo_landmark_slots(t->vo);
  ar_map_internal::VoMapPoint p;
  for (uint32_t s = 0; s < slots && n < capacity; s++) {
    if (!ar_map_internal::vo_landmark(t->vo, s, &p)) continue;
    ar_tracker_map_point_v1& o = out[n++];
    o.position[0] = p.X[0];
    o.position[1] = p.X[1];
    o.position[2] = p.X[2];
    o.seen = p.seen > 0 ? static_cast<uint32_t>(p.seen) : 0u;
    o.flags = p.anchored ? AR_TRACKER_POINT_ANCHORED : 0u;
  }
  *count = ar_map_internal::vo_landmarks_alive(t->vo);
  return AR_OK;
}

ar_status ar_tracker_map_export(const ar_tracker* t, ar_tracker_map_landmark_v1* out, uint32_t capacity, uint32_t* count) {
  if (!t || !count || (!out && capacity > 0)) return AR_INVALID;
  uint32_t n = 0;
  const uint32_t slots = ar_map_internal::vo_landmark_slots(t->vo);
  ar_map_internal::VoMapPoint p;
  for (uint32_t s = 0; s < slots && n < capacity; s++) {
    if (!ar_map_internal::vo_landmark(t->vo, s, &p)) continue;
    ar_tracker_map_landmark_v1& o = out[n++];
    o.position[0] = p.X[0];
    o.position[1] = p.X[1];
    o.position[2] = p.X[2];
    o.seen = p.seen > 0 ? static_cast<uint32_t>(p.seen) : 0u;
    o.flags = p.anchored ? AR_TRACKER_POINT_ANCHORED : 0u;
    std::memcpy(o.descriptor, p.desc, sizeof o.descriptor);
  }
  *count = ar_map_internal::vo_landmarks_alive(t->vo);
  return AR_OK;
}

static_assert(AR_TRACKER_MAX_PRIOR_POINTS == ar_map_internal::kVoMaxPriorPoints, "tracker.h states the vo capacity");

ar_status ar_tracker_load_prior_map(ar_tracker* t, const ar_tracker_map_landmark_v1* pts, uint32_t count) {
  if (!t || !pts || count == 0) return AR_INVALID;
  for (uint32_t i = 0; i < count; i++)
    for (int k = 0; k < 3; k++)
      if (!std::isfinite(pts[i].position[k]) || std::fabs(pts[i].position[k]) > 1000) return AR_INVALID;
  if (count > AR_TRACKER_MAX_PRIOR_POINTS) return AR_RANGE;
  if (!ar_map_internal::vo_prior_begin(t->vo)) return AR_RANGE;
  t->has_last_ts = false;
  t->last_ts = 0;
  t->ever_posed = false;
  clear_imu_state(t);
  ar_map_internal::VoMapPoint p;
  for (uint32_t i = 0; i < count; i++) {
    std::memcpy(p.X, pts[i].position, sizeof p.X);
    p.seen = pts[i].seen > static_cast<uint32_t>(std::numeric_limits<int32_t>::max()) ? std::numeric_limits<int32_t>::max()
                                                                                      : static_cast<int32_t>(pts[i].seen);
    p.anchored = true;
    std::memcpy(p.desc, pts[i].descriptor, sizeof p.desc);
    ar_map_internal::vo_prior_add(t->vo, p);
  }
  return AR_OK;
}

void ar_tracker_destroy(ar_tracker* t) {
  if (!t) return;
  ar_map_internal::vo_destroy(t->vo);
  delete[] t->ring;
  delete t;
}

}  // extern "C"
