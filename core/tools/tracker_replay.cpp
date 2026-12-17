// Replays a synthetic frame file (ARFR1, prototypes/visual-tracking `npm run export-frames`) through the native
// tracker and compares it with ground truth and with the TypeScript tracker's answers recorded in the same file.
//
//   tracker_replay FILE [--json] [--trace] [--no-imu] [--outdoor | --indoor] [--dump FILE]
//
// ARFR2 files (export-frames --imu) also carry the IMU stream: it is given to the tracker (ar_tracker_set_imu /
// push_imu) unless --no-imu, so the same file measures the tracker with and without the gyroscope.
//
// Outdoor mode (AR_TRACKER_CONFIG_OUTDOOR) is on when the header says "outdoor":true (export-frames writes it for the
// street scenarios, as the app would set it there) or with --outdoor; --indoor turns it off.
//
// Device recordings (sdk/unity ArfrRecorder: the phone's own camera, markers and IMU) carry no ground truth
// ("groundTruth":false in the header); the reference slot then holds the tracker's answer on the phone, and the
// native errors printed are the distance to that answer (same library and input: should be ~0 unless the builds
// differ), plus coverage, states and frame time on this machine.
//
// Recordings with an outside reference (sdk/unity ArMapArCoreReference: ARCore's camera pose on the same frames)
// say "gtFrame":"world": the ground-truth slot holds the reference camera in the reference's own world (zero
// rotation = no reference on that frame), which is not the tracker's marker-defined map. The errors are then taken
// after the best rigid fit of the reference world onto the map (Horn, over the camera centres of all frames where
// both have a pose: the usual absolute trajectory error), the rotation errors after also removing one constant
// camera-side rotation (the two cameras' axes may differ, e.g. sensor vs display orientation), and the fitted
// similarity scale is printed: map metres per reference metre, i.e. the tracker's scale error (1 = right).
//
// Prints coverage (frames with a pose), position / rotation error against ground truth for the native and the TS
// tracker, and the native states. Errors use the camera centre (metres) and the rotation angle (degrees) of
// cam_from_map, the same measures as prototypes/visual-tracking/bench/metrics.ts.
#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <iostream>
#include <string>
#include <vector>

#include "ar_map/tracker.h"

namespace {

struct Rt {
  double R[9];
  double t[3];
};

struct Reader {
  std::vector<uint8_t> buf;
  size_t pos = 0;
  bool ok = true;
  template <typename T>
  T get() {
    T v{};
    if (pos + sizeof(T) > buf.size()) {
      ok = false;
      return v;
    }
    std::memcpy(&v, buf.data() + pos, sizeof(T));
    pos += sizeof(T);
    return v;
  }
  Rt rt() {
    Rt r;
    for (double& v : r.R) v = get<double>();
    for (double& v : r.t) v = get<double>();
    return r;
  }
};

// Minimal number lookup in the flat JSON header ("key":value).
double num(const std::string& j, const std::string& key) {
  const auto at = j.find("\"" + key + "\":");
  if (at == std::string::npos) return NAN;
  return std::strtod(j.c_str() + at + key.size() + 3, nullptr);
}

void center(const Rt& T, double c[3]) {  // -Rᵀ t
  for (int i = 0; i < 3; i++) c[i] = -(T.R[i] * T.t[0] + T.R[3 + i] * T.t[1] + T.R[6 + i] * T.t[2]);
}

double pos_err(const Rt& a, const Rt& b) {
  double ca[3], cb[3];
  center(a, ca);
  center(b, cb);
  return std::sqrt((ca[0] - cb[0]) * (ca[0] - cb[0]) + (ca[1] - cb[1]) * (ca[1] - cb[1]) + (ca[2] - cb[2]) * (ca[2] - cb[2]));
}

double rot_err_deg(const Rt& a, const Rt& b) {  // angle of Ra · Rbᵀ
  double tr = 0;
  for (int i = 0; i < 3; i++)
    for (int k = 0; k < 3; k++) tr += a.R[i * 3 + k] * b.R[i * 3 + k];
  return std::acos(std::max(-1.0, std::min(1.0, (tr - 1) / 2))) * 180 / 3.141592653589793;
}

// cam_from_map (CV) from the tracker's map_from_camera (graphics camera axes).
Rt from_result(const ar_pose& p) {
  const double x = p.q.x, y = p.q.y, z = p.q.z, w = p.q.w;
  const double M[9] = {1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
                       2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
                       2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)};
  // R_mc (graphics) = R_mc_cv · diag(1,-1,-1)  →  R_cm (CV) = diag(1,-1,-1) · M ᵀ
  Rt T;
  for (int r = 0; r < 3; r++)
    for (int c = 0; c < 3; c++) T.R[r * 3 + c] = M[c * 3 + r] * (r == 0 ? 1.0 : -1.0);
  const double tw[3] = {p.t.x, p.t.y, p.t.z};
  for (int r = 0; r < 3; r++) T.t[r] = -(T.R[r * 3] * tw[0] + T.R[r * 3 + 1] * tw[1] + T.R[r * 3 + 2] * tw[2]);
  return T;
}

// ---- reference in another world frame: rigid fit (Horn 1987, unit quaternions) --------------------------------

void mat_from_quat(const double q[4], double R[9]) {  // q = (w, x, y, z)
  const double w = q[0], x = q[1], y = q[2], z = q[3];
  const double M[9] = {1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
                       2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
                       2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)};
  std::memcpy(R, M, sizeof M);
}

void quat_from_mat(const double R[9], double q[4]) {  // (w, x, y, z), w ≥ 0
  const double tr = R[0] + R[4] + R[8];
  if (tr > 0) {
    const double s = 2 * std::sqrt(tr + 1);
    q[0] = s / 4, q[1] = (R[7] - R[5]) / s, q[2] = (R[2] - R[6]) / s, q[3] = (R[3] - R[1]) / s;
  } else if (R[0] > R[4] && R[0] > R[8]) {
    const double s = 2 * std::sqrt(1 + R[0] - R[4] - R[8]);
    q[0] = (R[7] - R[5]) / s, q[1] = s / 4, q[2] = (R[1] + R[3]) / s, q[3] = (R[2] + R[6]) / s;
  } else if (R[4] > R[8]) {
    const double s = 2 * std::sqrt(1 + R[4] - R[0] - R[8]);
    q[0] = (R[2] - R[6]) / s, q[1] = (R[1] + R[3]) / s, q[2] = s / 4, q[3] = (R[5] + R[7]) / s;
  } else {
    const double s = 2 * std::sqrt(1 + R[8] - R[0] - R[4]);
    q[0] = (R[3] - R[1]) / s, q[1] = (R[2] + R[6]) / s, q[2] = (R[5] + R[7]) / s, q[3] = s / 4;
  }
  if (q[0] < 0) for (int i = 0; i < 4; i++) q[i] = -q[i];
}

void mul3(const double A[9], const double B[9], double C[9]) {
  for (int r = 0; r < 3; r++)
    for (int c = 0; c < 3; c++) C[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c];
}

void transpose3(const double A[9], double B[9]) {
  for (int r = 0; r < 3; r++)
    for (int c = 0; c < 3; c++) B[c * 3 + r] = A[r * 3 + c];
}

double angle_deg(const double R[9]) {
  return std::acos(std::max(-1.0, std::min(1.0, (R[0] + R[4] + R[8] - 1) / 2))) * 180 / 3.141592653589793;
}

// Eigenvector of the largest eigenvalue of a symmetric 4×4 matrix (cyclic Jacobi).
void top_eigvec4(double A[16], double v[4]) {
  double V[16] = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
  for (int sweep = 0; sweep < 50; sweep++) {
    double off = 0;
    for (int p = 0; p < 4; p++)
      for (int q = p + 1; q < 4; q++) off += A[p * 4 + q] * A[p * 4 + q];
    if (off < 1e-30) break;
    for (int p = 0; p < 4; p++)
      for (int q = p + 1; q < 4; q++) {
        const double apq = A[p * 4 + q];
        if (std::fabs(apq) < 1e-300) continue;
        const double th = (A[q * 4 + q] - A[p * 4 + p]) / (2 * apq);
        const double t = (th >= 0 ? 1 : -1) / (std::fabs(th) + std::sqrt(th * th + 1));
        const double c = 1 / std::sqrt(t * t + 1), s = t * c;
        for (int k = 0; k < 4; k++) {  // A ← A·J
          const double akp = A[k * 4 + p], akq = A[k * 4 + q];
          A[k * 4 + p] = c * akp - s * akq;
          A[k * 4 + q] = s * akp + c * akq;
        }
        for (int k = 0; k < 4; k++) {  // A ← Jᵀ·A
          const double apk = A[p * 4 + k], aqk = A[q * 4 + k];
          A[p * 4 + k] = c * apk - s * aqk;
          A[q * 4 + k] = s * apk + c * aqk;
        }
        for (int k = 0; k < 4; k++) {
          const double vkp = V[k * 4 + p], vkq = V[k * 4 + q];
          V[k * 4 + p] = c * vkp - s * vkq;
          V[k * 4 + q] = s * vkp + c * vkq;
        }
      }
  }
  int best = 0;
  for (int i = 1; i < 4; i++)
    if (A[i * 4 + i] > A[best * 4 + best]) best = i;
  for (int k = 0; k < 4; k++) v[k] = V[k * 4 + best];
}

struct Fit {
  double R[9] = {1, 0, 0, 0, 1, 0, 0, 0, 1};  // map_from_world
  double t[3] = {0, 0, 0};
  double scale = NAN;  // similarity scale of the same fit (map metres per world metre)
  bool ok = false;
};

// Best rigid map_from_world taking reference centres a[i] onto tracker centres b[i].
Fit fit_rigid(const std::vector<std::array<double, 3>>& a, const std::vector<std::array<double, 3>>& b) {
  Fit f;
  const size_t n = a.size();
  if (n < 3) return f;
  double ma[3] = {0, 0, 0}, mb[3] = {0, 0, 0};
  for (size_t i = 0; i < n; i++)
    for (int k = 0; k < 3; k++) ma[k] += a[i][k] / n, mb[k] += b[i][k] / n;
  double S[9] = {0}, va = 0;
  for (size_t i = 0; i < n; i++) {
    double da[3], db[3];
    for (int k = 0; k < 3; k++) da[k] = a[i][k] - ma[k], db[k] = b[i][k] - mb[k];
    for (int r = 0; r < 3; r++)
      for (int c = 0; c < 3; c++) S[r * 3 + c] += da[r] * db[c];
    va += da[0] * da[0] + da[1] * da[1] + da[2] * da[2];
  }
  if (va < 1e-12) return f;  // the reference did not move: no rotation to fit
  const double Sxx = S[0], Sxy = S[1], Sxz = S[2], Syx = S[3], Syy = S[4], Syz = S[5], Szx = S[6], Szy = S[7], Szz = S[8];
  double N[16] = {Sxx + Syy + Szz, Syz - Szy, Szx - Sxz, Sxy - Syx,
                  Syz - Szy, Sxx - Syy - Szz, Sxy + Syx, Szx + Sxz,
                  Szx - Sxz, Sxy + Syx, -Sxx + Syy - Szz, Syz + Szy,
                  Sxy - Syx, Szx + Sxz, Syz + Szy, -Sxx - Syy + Szz};
  double q[4];
  top_eigvec4(N, q);
  const double qn = std::sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
  for (double& v : q) v /= qn;
  mat_from_quat(q, f.R);
  double num = 0;
  for (size_t i = 0; i < n; i++) {
    double da[3], db[3];
    for (int k = 0; k < 3; k++) da[k] = a[i][k] - ma[k], db[k] = b[i][k] - mb[k];
    for (int r = 0; r < 3; r++) num += db[r] * (f.R[r * 3] * da[0] + f.R[r * 3 + 1] * da[1] + f.R[r * 3 + 2] * da[2]);
  }
  f.scale = num / va;
  for (int r = 0; r < 3; r++) f.t[r] = mb[r] - (f.R[r * 3] * ma[0] + f.R[r * 3 + 1] * ma[1] + f.R[r * 3 + 2] * ma[2]);
  f.ok = true;
  return f;
}

struct Stats;

// Poses of one tracker and the reference on the frames where both have one (reference in its own world frame).
struct WorldPairs {
  std::vector<double> tMs;
  std::vector<Rt> trk, ref;  // cam_from_map, cam_from_world (CV)

  void add(double t, const Rt& a, const Rt& r) { tMs.push_back(t), trk.push_back(a), ref.push_back(r); }

  // Errors after the fit; returns the fit (scale, and the constant camera-side rotation's angle in cam_deg).
  Fit evaluate(Stats& out, double& cam_deg, std::vector<double>* per_frame_cm) const;
};

bool has_rotation(const Rt& T) { return std::fabs(T.R[0]) + std::fabs(T.R[4]) + std::fabs(T.R[8]) + std::fabs(T.R[1]) > 0; }

struct Stats {
  std::vector<double> pos, rot;
  int posed = 0;
  void add(const Rt& T, const Rt& gt) {
    posed++;
    pos.push_back(pos_err(T, gt));
    rot.push_back(rot_err_deg(T, gt));
  }
  static double pct(std::vector<double> v, double q) {
    if (v.empty()) return NAN;
    std::sort(v.begin(), v.end());
    return v[std::min(v.size() - 1, static_cast<size_t>(q * (v.size() - 1) + 0.5))];
  }
};

Fit WorldPairs::evaluate(Stats& out, double& cam_deg, std::vector<double>* per_frame_cm) const {
  std::vector<std::array<double, 3>> a, b;
  for (size_t i = 0; i < trk.size(); i++) {
    double ca[3], cb[3];
    center(ref[i], ca);
    center(trk[i], cb);
    a.push_back({ca[0], ca[1], ca[2]});
    b.push_back({cb[0], cb[1], cb[2]});
  }
  const Fit f = fit_rigid(a, b);
  cam_deg = NAN;
  if (!f.ok) return f;
  // Constant camera-side rotation C with R_cm(trk) ≈ C · R_cw(ref) · R_wm: mean of the per-frame offsets.
  double Rwm[9];
  transpose3(f.R, Rwm);
  std::vector<std::array<double, 4>> qs;
  double qm[4] = {0, 0, 0, 0};
  for (size_t i = 0; i < trk.size(); i++) {
    double P[9], PT[9], D[9], q[4];
    mul3(ref[i].R, Rwm, P);  // cam_from_map predicted by the reference
    transpose3(P, PT);
    mul3(trk[i].R, PT, D);
    quat_from_mat(D, q);
    if (q[0] * qm[0] + q[1] * qm[1] + q[2] * qm[2] + q[3] * qm[3] < 0) for (double& v : q) v = -v;
    for (int k = 0; k < 4; k++) qm[k] += q[k];
  }
  const double n = std::sqrt(qm[0] * qm[0] + qm[1] * qm[1] + qm[2] * qm[2] + qm[3] * qm[3]);
  for (double& v : qm) v /= n;
  double C[9];
  mat_from_quat(qm, C);
  cam_deg = angle_deg(C);
  for (size_t i = 0; i < trk.size(); i++) {
    double P[9], Q[9];
    mul3(ref[i].R, Rwm, P);
    mul3(C, P, Q);
    Rt pred;
    std::memcpy(pred.R, Q, sizeof Q);
    double p[3];  // predicted camera centre in the map = R_mw · c_ref + t
    for (int r = 0; r < 3; r++) p[r] = f.R[r * 3] * a[i][0] + f.R[r * 3 + 1] * a[i][1] + f.R[r * 3 + 2] * a[i][2] + f.t[r];
    for (int r = 0; r < 3; r++) pred.t[r] = -(Q[r * 3] * p[0] + Q[r * 3 + 1] * p[1] + Q[r * 3 + 2] * p[2]);
    out.add(trk[i], pred);
    if (per_frame_cm) per_frame_cm->push_back(100 * out.pos.back());
  }
  return f;
}

double mean(const std::vector<double>& v) {
  double s = 0;
  for (double x : v) s += x;
  return v.empty() ? NAN : s / v.size();
}

void print_stats(const char* name, const Stats& s, int frames, bool json, bool last) {
  const double cov = frames ? static_cast<double>(s.posed) / frames : 0;
  if (json) {
    std::printf("  \"%s\": {\"posed\": %d, \"coverage\": %.4f, \"posP50Cm\": %.3f, \"posP95Cm\": %.3f, \"posMaxCm\": %.3f, \"rotP95Deg\": %.3f}%s\n", name,
                s.posed, cov, 100 * Stats::pct(s.pos, 0.5), 100 * Stats::pct(s.pos, 0.95), 100 * Stats::pct(s.pos, 1), Stats::pct(s.rot, 0.95),
                last ? "" : ",");
  } else {
    std::printf("%-7s posed %4d/%d (%.1f%%)  pos p50 %.2f cm  p95 %.2f cm  max %.2f cm  rot p95 %.2f°\n", name, s.posed, frames, 100 * cov,
                100 * Stats::pct(s.pos, 0.5), 100 * Stats::pct(s.pos, 0.95), 100 * Stats::pct(s.pos, 1), Stats::pct(s.rot, 0.95));
  }
}

}  // namespace

int main(int argc, char** argv) {
  if (argc < 2) {
    std::fprintf(stderr, "usage: tracker_replay FILE [--json] [--trace] [--no-imu] [--outdoor | --indoor] [--dump FILE]\n");
    return 2;
  }
  bool json = false, trace = false, no_imu = false;
  int outdoor_opt = -1;  // --outdoor 1, --indoor 0, else from the header
  FILE* dump = nullptr;  // --dump FILE: per frame the native and reference cam_from_map, and the IMU samples (analysis)
  for (int a = 2; a < argc; a++) {
    if (std::string(argv[a]) == "--dump" && a + 1 < argc) dump = std::fopen(argv[++a], "w");
    if (std::string(argv[a]) == "--no-imu") no_imu = true;
    if (std::string(argv[a]) == "--outdoor") outdoor_opt = 1;
    if (std::string(argv[a]) == "--indoor") outdoor_opt = 0;
    if (std::string(argv[a]) == "--json") json = true;
    if (std::string(argv[a]) == "--trace") trace = true;  // one line per frame on stderr
  }
  std::ifstream in(argv[1], std::ios::binary);
  Reader rd;
  rd.buf.assign(std::istreambuf_iterator<char>(in), {});
  const bool v2 = rd.buf.size() >= 10 && std::memcmp(rd.buf.data(), "ARFR2\n", 6) == 0;
  if (rd.buf.size() < 10 || (!v2 && std::memcmp(rd.buf.data(), "ARFR1\n", 6) != 0)) {
    std::fprintf(stderr, "not an ARFR1/ARFR2 file\n");
    return 2;
  }
  rd.pos = 6;
  const uint32_t jl = rd.get<uint32_t>();
  const std::string head(reinterpret_cast<const char*>(rd.buf.data() + rd.pos), jl);
  rd.pos += jl;
  const uint32_t W = static_cast<uint32_t>(num(head, "width")), H = static_cast<uint32_t>(num(head, "height"));
  const double fx = num(head, "fx"), fy = num(head, "fy"), cx = num(head, "cx"), cy = num(head, "cy");
  const int frames = static_cast<int>(num(head, "frames"));
  const auto sc = head.find("\"scenario\":\"");
  const std::string scenario = sc == std::string::npos ? "?" : head.substr(sc + 12, head.find('"', sc + 12) - sc - 12);

  ar_tracker_config_v1 cfg{};
  cfg.struct_size = sizeof cfg;
  cfg.version = 1;
  cfg.marker_id = static_cast<int32_t>(num(head, "markerId"));
  cfg.max_width = W;
  cfg.max_height = H;
  cfg.max_markers = 64;
  cfg.marker_size_m = num(head, "markerSizeM");
  const bool outdoor = outdoor_opt >= 0 ? outdoor_opt == 1 : head.find("\"outdoor\":true") != std::string::npos;
  if (outdoor) cfg.flags |= AR_TRACKER_CONFIG_OUTDOOR;
  ar_tracker* t = nullptr;
  if (ar_tracker_create(&cfg, &t) != AR_OK) {
    std::fprintf(stderr, "ar_tracker_create failed\n");
    return 1;
  }
  const bool has_gt = head.find("\"groundTruth\":false") == std::string::npos;
  const bool gt_world = has_gt && head.find("\"gtFrame\":\"world\"") != std::string::npos;
  const bool use_imu = v2 && !no_imu && head.find("\"cameraFromDevice\":[") != std::string::npos;
  if (use_imu) {
    ar_tracker_imu_config_v1 ic{};
    ic.struct_size = sizeof ic;
    ic.version = 1;
    ic.imu_minus_camera_us = static_cast<int64_t>(std::llround(num(head, "offsetMs") * 1000));
    const auto at = head.find("\"cameraFromDevice\":[");
    const char* p = at == std::string::npos ? nullptr : head.c_str() + at + 20;
    for (double& v : ic.camera_from_device) {
      char* e = nullptr;
      v = p ? std::strtod(p, &e) : NAN;
      p = e && *e == ',' ? e + 1 : e;
    }
    if (ar_tracker_set_imu(t, &ic) != AR_OK) {
      std::fprintf(stderr, "ar_tracker_set_imu failed\n");
      return 1;
    }
  }
  std::vector<ar_tracker_imu_sample_v1> imu;
  Stats nat, ts;
  WorldPairs wnat, wts;  // gt_world: pairs for the fit
  int nat_posed = 0, ts_posed = 0;
  int states[4] = {0, 0, 0, 0};
  std::vector<ar_tracker_marker_v1> markers;
  std::vector<double> ms;  // push_frame wall time per frame
  Rt gt_first{};
  bool gt_seen = false, gt_moved = false;  // a reference that never moves is no reference (no pose driver on the device)
  for (int i = 0; i < frames && rd.ok; i++) {
    const double tMs = rd.get<double>();
    const Rt gt = rd.rt();
    const uint8_t ran = rd.get<uint8_t>();
    const uint32_t nm = rd.get<uint32_t>();
    markers.assign(nm, ar_tracker_marker_v1{});
    for (auto& m : markers) {
      m.id = rd.get<int32_t>();
      for (double& v : m.corners) v = rd.get<double>();
    }
    if (v2) {
      const uint32_t ni = rd.get<uint32_t>();
      imu.assign(ni, ar_tracker_imu_sample_v1{});
      for (auto& x : imu) {
        x.timestamp_us = static_cast<int64_t>(std::llround(rd.get<double>() * 1000));
        for (double& v : x.gyro_rad_s) v = rd.get<double>();
        for (double& v : x.accel_m_s2) v = rd.get<double>();
        if (dump)
          std::fprintf(dump, "I %.3f %.9g %.9g %.9g %.9g %.9g %.9g\n", x.timestamp_us / 1000.0, x.gyro_rad_s[0], x.gyro_rad_s[1],
                       x.gyro_rad_s[2], x.accel_m_s2[0], x.accel_m_s2[1], x.accel_m_s2[2]);
      }
      if (use_imu && ni) {
        ar_tracker_imu_batch_v1 b{};
        b.struct_size = sizeof b;
        b.version = 1;
        for (uint32_t k = 0; k < ni; k += 256) {
          b.count = std::min<uint32_t>(256, ni - k);
          b.samples = imu.data() + k;
          if (ar_tracker_push_imu(t, &b) != AR_OK) std::fprintf(stderr, "push_imu refused at frame %d\n", i);
        }
      }
    }
    const uint8_t* px = rd.buf.data() + rd.pos;
    rd.pos += static_cast<size_t>(W) * H;
    const uint8_t tsPose = rd.get<uint8_t>();
    rd.get<uint8_t>();
    const Rt tsT = rd.rt();
    if (!rd.ok) break;
    const bool gt_here = has_gt && (!gt_world || has_rotation(gt));
    if (gt_world && has_rotation(gt)) {
      if (!gt_seen) gt_first = gt, gt_seen = true;
      else if (std::memcmp(&gt, &gt_first, sizeof gt) != 0) gt_moved = true;
    }
    if (tsPose) {
      ts_posed++;
      if (gt_world) {
        if (gt_here) wts.add(tMs, tsT, gt);
      } else if (has_gt) ts.add(tsT, gt);
      else ts.posed++;
    }

    ar_tracker_frame_v1 f{};
    f.struct_size = sizeof f;
    f.version = 1;
    f.timestamp_us = static_cast<int64_t>(std::llround(tMs * 1000));
    f.format = AR_PIXEL_GRAY8;
    f.width = W;
    f.height = H;
    f.stride_bytes = W;
    f.data_len = static_cast<uint64_t>(W) * H;
    f.data = px;
    f.fx = fx;
    f.fy = fy;
    f.cx = cx;
    f.cy = cy;
    f.markers_detected = ran;
    f.marker_count = ran ? nm : 0;
    f.markers = ran && nm ? markers.data() : nullptr;
    ar_tracker_result_v1 r{};
    r.struct_size = sizeof r;
    r.version = 1;
    const auto c0 = std::chrono::steady_clock::now();
    const ar_status s = ar_tracker_push_frame(t, &f, &r);
    ms.push_back(std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - c0).count());
    if (s != AR_OK) continue;  // e.g. a repeated timestamp (scenario 'repeated-frames'): refused, as specified
    if (r.state < 4) states[r.state]++;
    if (dump) {
      const Rt n = r.pose_valid ? from_result(r.map_from_camera) : Rt{};
      std::fprintf(dump, "F %.3f %d %d", tMs, r.pose_valid ? 1 : 0, static_cast<int>(r.state));
      for (const Rt* q : {&n, &gt}) {
        for (double v : q->R) std::fprintf(dump, " %.9g", v);
        for (double v : q->t) std::fprintf(dump, " %.9g", v);
      }
      std::fputc('\n', dump);
    }
    if (r.pose_valid) nat_posed++;
    if (r.pose_valid && gt_world) {
      if (gt_here) wnat.add(tMs, from_result(r.map_from_camera), gt);
    } else if (r.pose_valid) {
      if (has_gt) nat.add(from_result(r.map_from_camera), gt);
      else if (tsPose) nat.add(from_result(r.map_from_camera), tsT);
      else nat.posed++;
    }
    if (trace) {
      const Rt& ref = has_gt ? gt : tsT;
      const double en = r.pose_valid && !gt_world && (has_gt || tsPose) ? 100 * pos_err(from_result(r.map_from_camera), ref) : NAN;
      const double et = tsPose && has_gt && !gt_world ? 100 * pos_err(tsT, gt) : NAN;
      std::fprintf(stderr, "%8.0f ms  state %u src %u mk %u inl %3u  native %6.2f cm  ts %6.2f cm\n", tMs, r.state, r.source,
                   r.marker_used, r.inliers, en, et);
    }
  }
  ar_tracker_destroy(t);
  if (!rd.ok) {
    std::fprintf(stderr, "truncated file\n");
    return 1;
  }
  Fit fn, ft;
  double cam_n = NAN, cam_t = NAN;
  if (gt_world) {
    std::vector<double> per;
    fn = wnat.evaluate(nat, cam_n, trace ? &per : nullptr);
    ft = wts.evaluate(ts, cam_t, nullptr);
    nat.posed = nat_posed;
    ts.posed = ts_posed;
    if (trace)
      for (size_t i = 0; i < per.size(); i++) std::fprintf(stderr, "%8.0f ms  native vs reference (aligned) %6.2f cm\n", wnat.tMs[i], per[i]);
  }
  if (json) {
    std::printf("{\n  \"scenario\": \"%s\", \"frames\": %d, \"groundTruth\": %s,\n  \"states\": {\"initializing\": %d, \"tracking\": %d, \"limited\": %d, \"lost\": %d},\n",
                scenario.c_str(), frames, has_gt ? "true" : "false", states[0], states[1], states[2], states[3]);
    if (gt_seen && !gt_moved) std::printf("  \"referenceFrozen\": true,\n");
    if (gt_world)
      std::printf("  \"reference\": {\"world\": true, \"pairs\": %zu, \"nativeScale\": %.4f, \"nativeCamRotDeg\": %.2f, \"devicePairs\": %zu, \"deviceScale\": %.4f},\n",
                  wnat.trk.size(), fn.scale, cam_n, wts.trk.size(), ft.scale);
    print_stats("native", nat, frames, true, false);
    if (gt_world) print_stats("device", ts, frames, true, false);
    else if (has_gt) print_stats("ts", ts, frames, true, false);
    else std::printf("  \"device\": {\"posed\": %d, \"coverage\": %.4f},\n", ts.posed, frames ? static_cast<double>(ts.posed) / frames : 0);
    std::printf("  \"frameMs\": {\"mean\": %.3f, \"p50\": %.3f, \"p95\": %.3f, \"max\": %.3f}\n}\n", mean(ms), Stats::pct(ms, 0.5), Stats::pct(ms, 0.95),
                Stats::pct(ms, 1));
  } else {
    std::printf("%s: %d frames; native states init %d tracking %d limited %d lost %d\n", scenario.c_str(), frames, states[0], states[1], states[2], states[3]);
    if (!has_gt) std::printf("device recording, no ground truth: native errors are vs the answer recorded on the device\n");
    if (gt_seen && !gt_moved) std::printf("WARNING: the reference pose never changes (nothing drove the device camera): comparison is meaningless\n");
    if (gt_world)
      std::printf("reference in its own world (e.g. ARCore): errors after the best rigid fit over %zu frames; native scale %.4f "
                  "(1 = right), camera axes differ by %.1f°\n", wnat.trk.size(), fn.scale, cam_n);
    print_stats("native", nat, frames, false, false);
    if (gt_world) print_stats("device", ts, frames, false, true);
    else if (has_gt) print_stats("ts", ts, frames, false, true);
    else std::printf("device  posed %4d/%d\n", ts.posed, frames);
    std::printf("native push_frame  mean %.2f ms  p50 %.2f ms  p95 %.2f ms  max %.2f ms\n", mean(ms), Stats::pct(ms, 0.5), Stats::pct(ms, 0.95),
                Stats::pct(ms, 1));
  }
  if (dump) std::fclose(dump);
  return 0;
}
