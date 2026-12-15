// Replays a synthetic frame file (ARFR1, prototypes/visual-tracking `npm run export-frames`) through the native
// tracker and compares it with ground truth and with the TypeScript tracker's answers recorded in the same file.
//
//   tracker_replay FILE [--json] [--trace] [--no-imu]
//
// ARFR2 files (export-frames --imu) also carry the IMU stream: it is given to the tracker (ar_tracker_set_imu /
// push_imu) unless --no-imu, so the same file measures the tracker with and without the gyroscope.
//
// Device recordings (sdk/unity ArfrRecorder: the phone's own camera, markers and IMU) carry no ground truth
// ("groundTruth":false in the header); the reference slot then holds the tracker's answer on the phone, and the
// native errors printed are the distance to that answer (same library and input: should be ~0 unless the builds
// differ), plus coverage, states and frame time on this machine.
//
// Prints coverage (frames with a pose), position / rotation error against ground truth for the native and the TS
// tracker, and the native states. Errors use the camera centre (metres) and the rotation angle (degrees) of
// cam_from_map, the same measures as prototypes/visual-tracking/bench/metrics.ts.
#include <algorithm>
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
    std::fprintf(stderr, "usage: tracker_replay FILE [--json] [--trace] [--no-imu]\n");
    return 2;
  }
  bool json = false, trace = false, no_imu = false;
  for (int a = 2; a < argc; a++) {
    if (std::string(argv[a]) == "--no-imu") no_imu = true;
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
  ar_tracker* t = nullptr;
  if (ar_tracker_create(&cfg, &t) != AR_OK) {
    std::fprintf(stderr, "ar_tracker_create failed\n");
    return 1;
  }
  const bool has_gt = head.find("\"groundTruth\":false") == std::string::npos;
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
  int states[4] = {0, 0, 0, 0};
  std::vector<ar_tracker_marker_v1> markers;
  std::vector<double> ms;  // push_frame wall time per frame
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
    if (tsPose) {
      if (has_gt) ts.add(tsT, gt);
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
    if (r.pose_valid) {
      if (has_gt) nat.add(from_result(r.map_from_camera), gt);
      else if (tsPose) nat.add(from_result(r.map_from_camera), tsT);
      else nat.posed++;
    }
    if (trace) {
      const Rt& ref = has_gt ? gt : tsT;
      const double en = r.pose_valid && (has_gt || tsPose) ? 100 * pos_err(from_result(r.map_from_camera), ref) : NAN;
      const double et = tsPose && has_gt ? 100 * pos_err(tsT, gt) : NAN;
      std::fprintf(stderr, "%8.0f ms  state %u src %u mk %u inl %3u  native %6.2f cm  ts %6.2f cm\n", tMs, r.state, r.source,
                   r.marker_used, r.inliers, en, et);
    }
  }
  ar_tracker_destroy(t);
  if (!rd.ok) {
    std::fprintf(stderr, "truncated file\n");
    return 1;
  }
  if (json) {
    std::printf("{\n  \"scenario\": \"%s\", \"frames\": %d, \"groundTruth\": %s,\n  \"states\": {\"initializing\": %d, \"tracking\": %d, \"limited\": %d, \"lost\": %d},\n",
                scenario.c_str(), frames, has_gt ? "true" : "false", states[0], states[1], states[2], states[3]);
    print_stats("native", nat, frames, true, false);
    if (has_gt) print_stats("ts", ts, frames, true, false);
    else std::printf("  \"device\": {\"posed\": %d, \"coverage\": %.4f},\n", ts.posed, frames ? static_cast<double>(ts.posed) / frames : 0);
    std::printf("  \"frameMs\": {\"p50\": %.3f, \"p95\": %.3f, \"max\": %.3f}\n}\n", Stats::pct(ms, 0.5), Stats::pct(ms, 0.95), Stats::pct(ms, 1));
  } else {
    std::printf("%s: %d frames; native states init %d tracking %d limited %d lost %d\n", scenario.c_str(), frames, states[0], states[1], states[2], states[3]);
    if (!has_gt) std::printf("device recording, no ground truth: native errors are vs the answer recorded on the device\n");
    print_stats("native", nat, frames, false, false);
    if (has_gt) print_stats("ts", ts, frames, false, true);
    else std::printf("device  posed %4d/%d\n", ts.posed, frames);
    std::printf("native push_frame  p50 %.2f ms  p95 %.2f ms  max %.2f ms\n", Stats::pct(ms, 0.5), Stats::pct(ms, 0.95), Stats::pct(ms, 1));
  }
  return 0;
}
