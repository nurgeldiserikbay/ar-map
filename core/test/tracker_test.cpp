// Native checks of the tracker handle (ar_map/tracker.h): lifecycle, input
// validation (outputs and state unchanged on failure), timestamps, reset,
// independent handles, the marker pose on exact projections (phase 1) and
// visual odometry over a rendered floor after the marker leaves (phase 2).
#include "ar_map/tracker.h"

#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <vector>

// Allocation check: on glibc without sanitizers this executable interposes malloc and friends and counts calls
// while a flag is set. push_frame must not allocate (tracker.h). Elsewhere the check is skipped (and says so).
#if defined(__GLIBC__) && !defined(__SANITIZE_ADDRESS__) && !defined(__SANITIZE_THREAD__)
#if defined(__has_feature)
#if !__has_feature(address_sanitizer) && !__has_feature(memory_sanitizer) && !__has_feature(thread_sanitizer)
#define AR_COUNT_ALLOCS 1
#endif
#else
#define AR_COUNT_ALLOCS 1
#endif
#endif

#ifdef AR_COUNT_ALLOCS
extern "C" void* __libc_malloc(size_t);
extern "C" void* __libc_calloc(size_t, size_t);
extern "C" void* __libc_realloc(void*, size_t);
extern "C" void* __libc_memalign(size_t, size_t);
static bool g_counting = false;
static long g_allocs = 0;
extern "C" void* malloc(size_t n) {
  if (g_counting) g_allocs++;
  return __libc_malloc(n);
}
extern "C" void* calloc(size_t a, size_t b) {
  if (g_counting) g_allocs++;
  return __libc_calloc(a, b);
}
extern "C" void* realloc(void* p, size_t n) {
  if (g_counting) g_allocs++;
  return __libc_realloc(p, n);
}
extern "C" void* memalign(size_t a, size_t n) {
  if (g_counting) g_allocs++;
  return __libc_memalign(a, n);
}
#endif

namespace {
void check(bool b, const char* what) {
  if (!b) {
    std::cerr << "tracker: " << what << "\n";
    std::exit(1);
  }
}

ar_tracker_config_v1 config() {
  ar_tracker_config_v1 c{};
  c.struct_size = sizeof c;
  c.version = 1;
  c.marker_id = 7;
  c.max_width = 640;
  c.max_height = 480;
  c.max_markers = 8;
  c.marker_size_m = 0.15;
  return c;
}

struct Cam {
  double pos[3];  // map
  double yaw;     // about map +Y, radians (0: looking along -Z)
  double pitch;   // about camera +X (negative: looking down)
};

// map_from_camera rotation (graphics axes) as a row-major matrix: R = Ry(yaw) · Rx(pitch).
void rot(const Cam& c, double R[9]) {
  const double cy = std::cos(c.yaw), sy = std::sin(c.yaw), cp = std::cos(c.pitch), sp = std::sin(c.pitch);
  const double Ry[9] = {cy, 0, sy, 0, 1, 0, -sy, 0, cy};
  const double Rx[9] = {1, 0, 0, 0, cp, -sp, 0, sp, cp};
  for (int r = 0; r < 3; r++)
    for (int k = 0; k < 3; k++) {
      R[r * 3 + k] = 0;
      for (int j = 0; j < 3; j++) R[r * 3 + k] += Ry[r * 3 + j] * Rx[j * 3 + k];
    }
}

// Marker corners (map: TL, TR, BR, BL at y = 0) projected through the camera, pixels.
ar_tracker_marker_v1 seen(int id, const Cam& c, double fx, double cx, double cy, double size = 0.15) {
  const double h = size / 2;
  const double X[4][3] = {{-h, 0, -h}, {h, 0, -h}, {h, 0, h}, {-h, 0, h}};
  double R[9];
  rot(c, R);
  ar_tracker_marker_v1 m{};
  m.id = id;
  for (int i = 0; i < 4; i++) {
    const double d[3] = {X[i][0] - c.pos[0], X[i][1] - c.pos[1], X[i][2] - c.pos[2]};
    // camera (graphics) = Rᵀ d; CV = (x, -y, -z)
    const double gx = R[0] * d[0] + R[3] * d[1] + R[6] * d[2];
    const double gy = R[1] * d[0] + R[4] * d[1] + R[7] * d[2];
    const double gz = R[2] * d[0] + R[5] * d[1] + R[8] * d[2];
    m.corners[2 * i] = fx * gx / -gz + cx;
    m.corners[2 * i + 1] = fx * -gy / -gz + cy;
  }
  return m;
}

struct Frame {
  std::vector<uint8_t> px;
  std::vector<ar_tracker_marker_v1> markers;
  ar_tracker_frame_v1 f{};
  Frame(int64_t t, uint32_t w = 320, uint32_t h = 240) : px(static_cast<size_t>(w) * h, 128) {
    f.struct_size = sizeof f;
    f.version = 1;
    f.timestamp_us = t;
    f.format = AR_PIXEL_GRAY8;
    f.width = w;
    f.height = h;
    f.stride_bytes = w;
    f.data_len = px.size();
    f.data = px.data();
    f.fx = f.fy = 300;
    f.cx = w / 2.0;
    f.cy = h / 2.0;
    f.markers_detected = 1;
  }
  ar_tracker_frame_v1* with(std::vector<ar_tracker_marker_v1> m) {
    markers = std::move(m);
    f.marker_count = static_cast<uint32_t>(markers.size());
    f.markers = markers.empty() ? nullptr : markers.data();
    return &f;
  }
};

ar_tracker_result_v1 result() {
  ar_tracker_result_v1 r;
  std::memset(&r, 0xAB, sizeof r);  // sentinel: must stay untouched on failure
  r.struct_size = sizeof r;
  r.version = 1;
  return r;
}

bool same(const ar_tracker_result_v1& a, const ar_tracker_result_v1& b) { return std::memcmp(&a, &b, sizeof a) == 0; }

const Cam kCam{{0.3, 1.2, 0.9}, 0.25, -0.9};

void lifecycle() {
  check(ar_tracker_abi_version() == AR_TRACKER_ABI_VERSION, "abi version");
  check(ar_tracker_capabilities() == (AR_TRACKER_CAP_MARKER_POSE | AR_TRACKER_CAP_VISUAL_ODOMETRY | AR_TRACKER_CAP_GYRO | AR_TRACKER_CAP_MAP_POINTS |
                                      AR_TRACKER_CAP_MAP_EXPORT | AR_TRACKER_CAP_PRIOR_MAP | AR_TRACKER_CAP_OUTDOOR),
        "capabilities: marker pose + visual odometry + gyroscope + map points + map export + prior map + outdoor");
  ar_tracker* t = reinterpret_cast<ar_tracker*>(0x1);
  auto c = config();
  check(ar_tracker_create(nullptr, &t) == AR_INVALID && t == reinterpret_cast<ar_tracker*>(0x1), "null config, out unchanged");
  check(ar_tracker_create(&c, nullptr) == AR_INVALID, "null out");
  auto bad = c;
  bad.struct_size = sizeof c - 8;
  check(ar_tracker_create(&bad, &t) == AR_INVALID, "struct size");
  bad = c; bad.version = 2;
  check(ar_tracker_create(&bad, &t) == AR_INVALID, "version");
  bad = c; bad.marker_id = 250;
  check(ar_tracker_create(&bad, &t) == AR_INVALID, "marker id");
  bad = c; bad.marker_size_m = 0;
  check(ar_tracker_create(&bad, &t) == AR_INVALID, "marker size");
  bad = c; bad.marker_size_m = NAN;
  check(ar_tracker_create(&bad, &t) == AR_INVALID, "marker size nan");
  bad = c; bad.max_width = 8192;
  check(ar_tracker_create(&bad, &t) == AR_INVALID, "max width");
  bad = c; bad.max_markers = 0;
  check(ar_tracker_create(&bad, &t) == AR_INVALID, "max markers");
  bad = c; bad.flags = 2;
  check(ar_tracker_create(&bad, &t) == AR_INVALID, "flags: unknown bit");
  bad = c; bad.flags = AR_TRACKER_CONFIG_OUTDOOR | 0x80000000u;
  check(ar_tracker_create(&bad, &t) == AR_INVALID, "flags: outdoor with an unknown bit");
  check(t == reinterpret_cast<ar_tracker*>(0x1), "out unchanged after failures");
  bad = c; bad.flags = AR_TRACKER_CONFIG_OUTDOOR;
  check(ar_tracker_create(&bad, &t) == AR_OK && t != nullptr, "create outdoor");
  ar_tracker_destroy(t);
  t = reinterpret_cast<ar_tracker*>(0x1);
  check(ar_tracker_create(&c, &t) == AR_OK && t != nullptr, "create");
  check(ar_tracker_reset(nullptr) == AR_INVALID, "reset null");
  ar_tracker_destroy(t);
  ar_tracker_destroy(nullptr);  // no-op
}

void invalid_frames() {
  auto c = config();
  ar_tracker* t = nullptr;
  check(ar_tracker_create(&c, &t) == AR_OK, "create");
  Frame ok(1000);
  auto r = result();
  auto before = r;
  struct Case {
    const char* what;
    void (*edit)(ar_tracker_frame_v1&);
  };
  const Case cases[] = {
      {"frame struct size", [](ar_tracker_frame_v1& f) { f.struct_size -= 8; }},
      {"frame version", [](ar_tracker_frame_v1& f) { f.version = 0; }},
      {"format", [](ar_tracker_frame_v1& f) { f.format = 2; }},
      {"null data", [](ar_tracker_frame_v1& f) { f.data = nullptr; }},
      {"too wide", [](ar_tracker_frame_v1& f) { f.width = 641; f.stride_bytes = 641; }},
      {"too small", [](ar_tracker_frame_v1& f) { f.width = 8; }},
      {"stride < width", [](ar_tracker_frame_v1& f) { f.stride_bytes = f.width - 1; }},
      {"short buffer", [](ar_tracker_frame_v1& f) { f.data_len -= 1; }},
      {"stride overflow vs length", [](ar_tracker_frame_v1& f) { f.stride_bytes = 0xFFFFFFFFu; }},
      {"fx <= 0", [](ar_tracker_frame_v1& f) { f.fx = 0; }},
      {"cy nan", [](ar_tracker_frame_v1& f) { f.cy = NAN; }},
      {"markers_detected 2", [](ar_tracker_frame_v1& f) { f.markers_detected = 2; }},
      {"markers without detector", [](ar_tracker_frame_v1& f) { f.markers_detected = 0; }},
      {"too many markers", [](ar_tracker_frame_v1& f) { f.marker_count = 9; }},
      {"null markers", [](ar_tracker_frame_v1& f) { f.markers = nullptr; }},
  };
  for (const auto& k : cases) {
    Frame fr(1000);
    auto* f = fr.with({seen(7, kCam, 300, 160, 120)});
    k.edit(*f);
    check(ar_tracker_push_frame(t, f, &r) == AR_INVALID, k.what);
    check(same(r, before), k.what);
  }
  {
    Frame fr(1000);
    auto* f = fr.with({seen(7, kCam, 300, 160, 120)});
    f->markers = fr.markers.data();
    fr.markers[0].corners[3] = INFINITY;
    check(ar_tracker_push_frame(t, f, &r) == AR_INVALID && same(r, before), "corner inf");
  }
  {
    auto bad = r;
    bad.struct_size = 4;
    check(ar_tracker_push_frame(t, ok.with({}), &bad) == AR_INVALID, "result struct size");
    check(ar_tracker_push_frame(nullptr, ok.with({}), &r) == AR_INVALID && same(r, before), "null tracker");
    check(ar_tracker_push_frame(t, nullptr, &r) == AR_INVALID && same(r, before), "null frame");
    check(ar_tracker_push_frame(t, ok.with({}), nullptr) == AR_INVALID, "null result");
  }
  // Padded rows: stride > width with the exact minimal length is fine.
  {
    Frame fr(1000, 320, 240);
    fr.f.stride_bytes = 336;
    fr.px.assign(static_cast<size_t>(336) * 239 + 320, 128);
    fr.f.data = fr.px.data();
    fr.f.data_len = fr.px.size();
    check(ar_tracker_push_frame(t, fr.with({}), &r) == AR_OK, "padded stride");
  }
  ar_tracker_destroy(t);
}

double dist(const ar_vec3& a, const double b[3]) { return std::sqrt((a.x - b[0]) * (a.x - b[0]) + (a.y - b[1]) * (a.y - b[1]) + (a.z - b[2]) * (a.z - b[2])); }

// Angle between the result's rotation and the camera's, radians.
double angle(const ar_quat& q, const Cam& c) {
  double R[9];
  rot(c, R);
  const double x = q.x, y = q.y, z = q.z, w = q.w;
  const double Q[9] = {1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
                       2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
                       2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)};
  double tr = 0;
  for (int i = 0; i < 3; i++)
    for (int k = 0; k < 3; k++) tr += Q[k * 3 + i] * R[k * 3 + i];
  return std::acos(std::fmin(1, std::fmax(-1, (tr - 1) / 2)));
}

void marker_pose_and_states() {
  auto c = config();
  ar_tracker* t = nullptr;
  check(ar_tracker_create(&c, &t) == AR_OK, "create");
  auto r = result();
  // Before any marker: initializing, no pose.
  Frame f0(1000);
  check(ar_tracker_push_frame(t, f0.with({}), &r) == AR_OK, "empty frame");
  check(r.state == AR_TRACK_INITIALIZING && r.pose_valid == 0 && r.source == AR_POSE_NONE, "initializing");
  check(r.reproj_rms_px < 0 && r.position_std_m < 0 && r.rotation_std_rad < 0, "unknown is negative");
  check(r.map_from_camera.q.w == 1 && r.map_from_camera.t.x == 0, "no pose = identity placeholder");
  // Another id only: still nothing.
  Frame f1(2000);
  check(ar_tracker_push_frame(t, f1.with({seen(3, kCam, 300, 160, 120)}), &r) == AR_OK && r.state == AR_TRACK_INITIALIZING, "other id");
  // The defining marker: exact pose.
  Frame f2(3000);
  check(ar_tracker_push_frame(t, f2.with({seen(3, kCam, 300, 160, 120), seen(7, kCam, 300, 160, 120)}), &r) == AR_OK, "marker frame");
  check(r.state == AR_TRACK_TRACKING && r.pose_valid == 1 && r.source == AR_POSE_MARKER && r.marker_used == 1, "tracking");
  check(r.timestamp_us == 3000 && r.inliers == 4, "timestamp, inliers");
  check(dist(r.map_from_camera.t, kCam.pos) < 1e-7, "position");
  check(angle(r.map_from_camera.q, kCam) < 1e-7, "rotation");
  check(r.reproj_rms_px >= 0 && r.reproj_rms_px < 1e-6, "rms");
  // Same timestamp again: invalid, state unchanged (next valid frame still continues from 3000).
  Frame dup(3000);
  auto before = r;
  check(ar_tracker_push_frame(t, dup.with({}), &r) == AR_INVALID && same(r, before), "repeated timestamp");
  Frame back(2500);
  check(ar_tracker_push_frame(t, back.with({}), &r) == AR_INVALID && same(r, before), "timestamp back");
  // Marker gone: lost (phase 1 has no map), never a pose.
  Frame f3(4000);
  check(ar_tracker_push_frame(t, f3.with({}), &r) == AR_OK && r.state == AR_TRACK_LOST && r.pose_valid == 0, "lost");
  Frame f4(5000);
  f4.f.markers_detected = 0;
  check(ar_tracker_push_frame(t, f4.with({}), &r) == AR_OK && r.state == AR_TRACK_LOST, "detector not run");
  // Two copies of the defining marker: refused (lost), not guessed.
  Frame f5(6000);
  Cam other = kCam;
  other.pos[0] += 0.4;
  check(ar_tracker_push_frame(t, f5.with({seen(7, kCam, 300, 160, 120), seen(7, other, 300, 160, 120)}), &r) == AR_OK && r.pose_valid == 0, "duplicate marker");
  // Corners off by 3 px: still a pose (tracking or limited by the fit).
  Frame f6(7000);
  auto m = seen(7, kCam, 300, 160, 120);
  m.corners[0] += 3; m.corners[3] -= 3; m.corners[4] += 3; m.corners[7] -= 3;
  check(ar_tracker_push_frame(t, f6.with({m}), &r) == AR_OK && r.pose_valid == 1, "noisy marker posed");
  check(r.state == AR_TRACK_LIMITED || r.state == AR_TRACK_TRACKING, "noisy state");
  // Reset: initializing again, and an older timestamp is accepted.
  check(ar_tracker_reset(t) == AR_OK, "reset");
  Frame f7(10);
  check(ar_tracker_push_frame(t, f7.with({}), &r) == AR_OK && r.state == AR_TRACK_INITIALIZING, "after reset");
  ar_tracker_destroy(t);
}

// Hostile but finite inputs: never a pose, never NaN, never a crash.
void adversarial() {
  auto c = config();
  ar_tracker* t = nullptr;
  check(ar_tracker_create(&c, &t) == AR_OK, "create");
  auto r = result();
  int64_t ts = 1000;
  auto expect_no_pose = [&](ar_tracker_frame_v1* f, const char* what) {
    f->timestamp_us = ts += 1000;
    check(ar_tracker_push_frame(t, f, &r) == AR_OK, what);
    check(r.pose_valid == 0 && r.source == AR_POSE_NONE && r.marker_used == 0, what);
    check(r.map_from_camera.q.w == 1 && std::isfinite(r.reproj_rms_px), what);
  };
  const auto good = seen(7, kCam, 300, 160, 120);
  {
    Frame fr(0);
    auto m = good;
    for (int i = 0; i < 8; i += 2) { m.corners[i] = good.corners[0]; m.corners[i + 1] = good.corners[1]; }
    expect_no_pose(fr.with({m}), "all corners equal");
  }
  {
    Frame fr(0);
    auto m = good;
    m.corners[2] = m.corners[0]; m.corners[3] = m.corners[1];
    expect_no_pose(fr.with({m}), "duplicate corner");
  }
  {
    Frame fr(0);
    auto m = good;
    std::swap(m.corners[2], m.corners[4]); std::swap(m.corners[3], m.corners[5]);
    expect_no_pose(fr.with({m}), "crossed corners");
  }
  {
    Frame fr(0);  // the marker's back: the same corners wound the other way round
    auto m = good;
    std::swap(m.corners[2], m.corners[6]); std::swap(m.corners[3], m.corners[7]);
    expect_no_pose(fr.with({m}), "back side");
  }
  {
    Frame fr(0);  // camera below the floor looking up at the marker's back
    const Cam under{{0.2, -1.0, 0.3}, 0.1, 1.2};
    expect_no_pose(fr.with({seen(7, under, 300, 160, 120)}), "seen from below");
  }
  {
    Frame fr(0);  // 60 m away: a few pixels wide
    const Cam far{{0, 60, 0.5}, 0, -1.5};
    expect_no_pose(fr.with({seen(7, far, 300, 160, 120)}), "tiny marker");
  }
  {
    Frame fr(0);  // almost a line
    auto m = good;
    for (int i = 0; i < 4; i++) m.corners[2 * i + 1] = 100 + 0.01 * i + (i == 2 ? 0.5 : 0);
    expect_no_pose(fr.with({m}), "near collinear");
  }
  {
    Frame fr(0);
    auto m = good;
    for (double& v : m.corners) v *= 1e300;
    expect_no_pose(fr.with({m}), "huge corners");
  }
  {
    Frame fr(0);
    fr.f.fx = fr.f.fy = 1e300;
    expect_no_pose(fr.with({good}), "huge focal length");
  }
  {
    Frame fr(0);
    fr.f.fx = fr.f.fy = 1e-300;
    expect_no_pose(fr.with({good}), "tiny focal length");
  }
  {
    Frame fr(0);
    fr.f.cx = 1e300; fr.f.cy = -1e300;
    expect_no_pose(fr.with({good}), "huge principal point");
  }
  {
    Frame fr(0);  // stride beyond the row padding budget
    fr.f.stride_bytes = fr.f.width + 4097;
    fr.f.data_len = UINT64_MAX;
    auto before = r;
    fr.f.timestamp_us = ts += 1000;
    check(ar_tracker_push_frame(t, fr.with({}), &r) == AR_INVALID && same(r, before), "stride budget");
  }
  {
    Frame fr(0);
    auto m = good;
    m.id = 250;
    auto before = r;
    fr.f.timestamp_us = ts += 1000;
    check(ar_tracker_push_frame(t, fr.with({m}), &r) == AR_INVALID && same(r, before), "marker id range");
  }
  ar_tracker_destroy(t);
}

// Corners come in the marker's own order, whatever the camera's roll or side: the pose follows.
void physical_corner_order() {
  auto c = config();
  ar_tracker* t = nullptr;
  check(ar_tracker_create(&c, &t) == AR_OK, "create");
  auto r = result();
  const double yaws[] = {0, 1.5707963267948966, 3.141592653589793, -2.2};
  int64_t ts = 0;
  for (double yaw : yaws) {
    const Cam cam{{0.8 * std::sin(yaw), 1.1, 0.8 * std::cos(yaw)}, yaw, -0.8};
    Frame fr(ts += 1000);
    check(ar_tracker_push_frame(t, fr.with({seen(7, cam, 300, 160, 120)}), &r) == AR_OK && r.state == AR_TRACK_TRACKING, "rolled marker");
    check(dist(r.map_from_camera.t, cam.pos) < 1e-7 && angle(r.map_from_camera.q, cam) < 1e-7, "rolled marker pose");
  }
  ar_tracker_destroy(t);
}


// Textured floor seen through a moving camera (ray cast per pixel): value noise on a 3 cm grid.
double floor_tex(double x, double z) {
  auto h = [](int i, int j) {
    uint32_t k = static_cast<uint32_t>(i) * 73856093u ^ static_cast<uint32_t>(j) * 19349663u;
    k ^= k >> 13;
    k *= 0x5bd1e995u;
    k ^= k >> 15;
    return static_cast<double>(k & 255);
  };
  const double gx = x / 0.03, gz = z / 0.03;
  const int i = static_cast<int>(std::floor(gx)), j = static_cast<int>(std::floor(gz));
  const double ax = gx - i, az = gz - j;
  return (1 - az) * ((1 - ax) * h(i, j) + ax * h(i + 1, j)) + az * ((1 - ax) * h(i, j + 1) + ax * h(i + 1, j + 1));
}

// shade < 1: stripes of shadow lie on the floor (0.2 of every 0.5 m), with sharp edges.
void render_floor(const Cam& c, double fx, double cx, double cy, Frame& fr, double shade = 1) {
  double R[9];
  rot(c, R);
  const uint32_t w = fr.f.width, h = fr.f.height;
  for (uint32_t v = 0; v < h; v++)
    for (uint32_t u = 0; u < w; u++) {
      // CV ray → graphics camera (x, −y, −z) → map.
      const double g[3] = {(u - cx) / fx, -(v - cy) / fx, -1};
      const double d[3] = {R[0] * g[0] + R[1] * g[1] + R[2] * g[2], R[3] * g[0] + R[4] * g[1] + R[5] * g[2],
                           R[6] * g[0] + R[7] * g[1] + R[8] * g[2]};
      uint8_t val = 200;  // sky (above the horizon)
      if (d[1] < -1e-6) {
        const double s = -c.pos[1] / d[1];
        const double x = c.pos[0] + s * d[0], z = c.pos[2] + s * d[2], a = (0.9 * x + 1.3 * z) / 0.5;
        val = static_cast<uint8_t>(floor_tex(x, z) * (a - std::floor(a) < 0.4 ? shade : 1));
      }
      fr.px[static_cast<size_t>(v) * w + u] = val;
    }
}

// Phase 2: the map keeps the pose after the marker leaves the view (visual odometry), without allocating.
// Map read-out after the floor walk: the points lie on the floor (y = 0); count query, partial copy, refusals.
void map_points(ar_tracker* t) {
  uint32_t n = 12345;
  check(ar_tracker_map_points(t, nullptr, 0, &n) == AR_OK && n > 50, "map points: count");
  std::vector<ar_tracker_map_point_v1> pts(n + 4);
  uint32_t n2 = 0;
#ifdef AR_COUNT_ALLOCS
  g_allocs = 0;
  g_counting = true;
#endif
  const ar_status s = ar_tracker_map_points(t, pts.data(), static_cast<uint32_t>(pts.size()), &n2);
#ifdef AR_COUNT_ALLOCS
  g_counting = false;
  check(g_allocs == 0, "map points: allocated memory");
#endif
  check(s == AR_OK && n2 == n, "map points: copy");
  int on_floor = 0, anchored = 0;
  for (uint32_t i = 0; i < n; i++) {
    const auto& p = pts[i];
    check(std::isfinite(p.position[0]) && std::isfinite(p.position[1]) && std::isfinite(p.position[2]), "map points: finite");
    check((p.flags & ~AR_TRACKER_POINT_ANCHORED) == 0, "map points: flags");
    if (std::fabs(p.position[1]) < 0.02) on_floor++;
    if (p.flags & AR_TRACKER_POINT_ANCHORED) anchored++;
  }
  std::cout << "tracker: map points " << n << ", on the floor " << on_floor << ", anchored " << anchored << "\n";
  check(on_floor >= static_cast<int>(n * 9 / 10), "map points: on the synthetic floor");
  check(anchored > 0, "map points: some made with the marker in view");
  // Partial copy writes exactly capacity entries, same first points, and still reports the total.
  std::vector<ar_tracker_map_point_v1> few(5);
  ar_tracker_map_point_v1 guard{};
  guard.seen = 777;
  few.push_back(guard);
  uint32_t n3 = 0;
  check(ar_tracker_map_points(t, few.data(), 5, &n3) == AR_OK && n3 == n, "map points: partial count");
  check(few[5].seen == 777 && std::memcmp(few.data(), pts.data(), 5 * sizeof(ar_tracker_map_point_v1)) == 0, "map points: partial copy");
  // Refusals leave the outputs unchanged.
  uint32_t keep = 99;
  check(ar_tracker_map_points(nullptr, pts.data(), 1, &keep) == AR_INVALID && keep == 99, "map points: null tracker");
  check(ar_tracker_map_points(t, pts.data(), 1, nullptr) == AR_INVALID, "map points: null count");
  check(ar_tracker_map_points(t, nullptr, 1, &keep) == AR_INVALID && keep == 99, "map points: null out");
  check(ar_tracker_capabilities() & AR_TRACKER_CAP_MAP_POINTS, "map points: capability");
}

// Map export: the same points in the same order as map_points, with a descriptor each; no allocation; refusals.
void map_export(ar_tracker* t) {
  uint32_t n = 0;
  check(ar_tracker_map_points(t, nullptr, 0, &n) == AR_OK && n > 50, "map export: count");
  std::vector<ar_tracker_map_point_v1> pts(n);
  std::vector<ar_tracker_map_landmark_v1> lms(n + 1);
  ar_tracker_map_landmark_v1 guard{};
  guard.seen = 4242;
  lms[n] = guard;
  uint32_t n1 = 0, n2 = 0;
  check(ar_tracker_map_points(t, pts.data(), n, &n1) == AR_OK && n1 == n, "map export: points");
#ifdef AR_COUNT_ALLOCS
  g_allocs = 0;
  g_counting = true;
#endif
  const ar_status s = ar_tracker_map_export(t, lms.data(), n, &n2);
#ifdef AR_COUNT_ALLOCS
  g_counting = false;
  check(g_allocs == 0, "map export: allocated memory");
#endif
  check(s == AR_OK && n2 == n && lms[n].seen == 4242, "map export: copy");
  int nonzero = 0, distinct = 0;
  for (uint32_t i = 0; i < n; i++) {
    check(std::memcmp(lms[i].position, pts[i].position, sizeof pts[i].position) == 0 && lms[i].seen == pts[i].seen &&
              lms[i].flags == pts[i].flags,
          "map export: same points, same order as map_points");
    bool any = false;
    for (uint32_t w : lms[i].descriptor) any = any || w != 0;
    if (any) nonzero++;
    if (i > 0 && std::memcmp(lms[i].descriptor, lms[i - 1].descriptor, sizeof lms[i].descriptor) != 0) distinct++;
  }
  std::cout << "tracker: map export " << n << " points, descriptors set " << nonzero << ", differing from the previous " << distinct << "\n";
  check(nonzero == static_cast<int>(n), "map export: every point has a descriptor");
  check(distinct >= static_cast<int>(n * 9 / 10), "map export: descriptors differ between points");
  uint32_t keep = 99;
  check(ar_tracker_map_export(nullptr, lms.data(), 1, &keep) == AR_INVALID && keep == 99, "map export: null tracker");
  check(ar_tracker_map_export(t, lms.data(), 1, nullptr) == AR_INVALID, "map export: null count");
  check(ar_tracker_map_export(t, nullptr, 1, &keep) == AR_INVALID && keep == 99, "map export: null out");
  check(ar_tracker_map_export(t, nullptr, 0, &keep) == AR_OK && keep == n, "map export: count only");
}

std::vector<ar_tracker_map_landmark_v1> g_saved_map;  // the floor walk's map, for the prior-map test

void visual_odometry() {
  auto c = config();
  ar_tracker* t = nullptr;
  check(ar_tracker_create(&c, &t) == AR_OK, "create");
  auto r = result();
  const int frames = 120;
  int map_frames = 0;
  double worst = 0;
  long allocs = 0;
  for (int i = 0; i < frames; i++) {
    Cam cam{{0.0 + 0.006 * i, 1.0, 0.6 + 0.002 * i}, 0.05 * std::sin(i * 0.05), -0.95};
    Frame fr(1000 + 50000LL * i);
    render_floor(cam, 300, 160, 120, fr);
    // The marker is reported for the first 40 frames, then the detector finds nothing.
    std::vector<ar_tracker_marker_v1> m;
    if (i < 40) m.push_back(seen(7, cam, 300, 160, 120));
    auto* f = fr.with(m);
#ifdef AR_COUNT_ALLOCS
    g_allocs = 0;
    g_counting = true;
#endif
    const ar_status s = ar_tracker_push_frame(t, f, &r);
#ifdef AR_COUNT_ALLOCS
    g_counting = false;
    allocs += g_allocs;
#endif
    check(s == AR_OK, "vo frame");
    check(r.pose_valid == 1, "vo: pose on every frame");
    if (i >= 40) {
      check(r.source == AR_POSE_MAP && r.marker_used == 0, "vo: pose from the map without the marker");
      map_frames++;
    }
    worst = std::fmax(worst, dist(r.map_from_camera.t, cam.pos));
  }
  std::cout << "tracker: vo worst " << worst * 100 << " cm, inliers " << r.inliers << "\n";
  check(map_frames == frames - 40, "vo: map frames");
  // 0.5 m walked without the marker over a synthetic floor: centimetre level, not metres.
  if (!(worst < 0.03)) {
    std::cerr << "tracker: vo worst position error " << worst << " m\n";
    check(false, "vo accuracy");
  }
  check(allocs == 0, "vo: push_frame allocated memory");
  map_points(t);
  map_export(t);
  uint32_t nsave = 0;
  check(ar_tracker_map_export(t, nullptr, 0, &nsave) == AR_OK, "save map: count");
  g_saved_map.resize(nsave);
  check(ar_tracker_map_export(t, g_saved_map.data(), nsave, &nsave) == AR_OK, "save map");
  // Reset forgets the map: no pose until the marker is seen again.
  check(ar_tracker_reset(t) == AR_OK, "vo reset");
  Frame fr(1);
  render_floor(Cam{{0.3, 1.0, 0.8}, 0, -0.95}, 300, 160, 120, fr);
  check(ar_tracker_push_frame(t, fr.with({}), &r) == AR_OK && r.pose_valid == 0 && r.state == AR_TRACK_INITIALIZING, "vo: reset forgets the map");
  uint32_t left = 1;
  check(ar_tracker_map_points(t, nullptr, 0, &left) == AR_OK && left == 0, "map points: reset empties the map");
  ar_tracker_destroy(t);
}

// A second device: a new handle loads the saved map of the floor walk and finds itself in it without the marker,
// from another position, heading and height. From 1.7× farther the map's descriptors are seen 1.7× smaller: found
// only thanks to the multi-scale search (today: without it no pose at 1.7 and 2.0×, found at frame 0 with it).
struct PriorRun {
  int first_pose = -1;
  double worst = 0;
  int posed = 0;
};

PriorRun prior_walk(const std::vector<ar_tracker_map_landmark_v1>& map, double height, double yaw0, ar_tracker** keep = nullptr, double light = 1, double shade = 1) {
  auto c = config();
  ar_tracker* t = nullptr;
  check(ar_tracker_create(&c, &t) == AR_OK, "prior: create");
  check(ar_tracker_load_prior_map(t, map.data(), static_cast<uint32_t>(map.size())) == AR_OK, "prior: load");
  PriorRun run;
  auto r = result();
  for (int i = 0; i < 40; i++) {
    Cam cam{{0.25 + 0.004 * i, height, 0.72 - 0.002 * i}, yaw0 + 0.004 * i, -0.95};
    Frame fr(5000 + 50000LL * i);
    render_floor(cam, 300, 160, 120, fr, shade);
    if (light < 1) for (auto& p : fr.px) p = static_cast<uint8_t>(p * light + 0.5);
    check(ar_tracker_push_frame(t, fr.with({}), &r) == AR_OK, "prior: frame");
    if (!r.pose_valid) {
      check(run.first_pose < 0 && r.state == AR_TRACK_INITIALIZING, "prior: initializing until the map is found");
      continue;
    }
    if (run.first_pose < 0) {
      run.first_pose = i;
      check(r.source == AR_POSE_RELOC && r.marker_used == 0, "prior: first pose from the map");
    }
    run.posed++;
    run.worst = std::fmax(run.worst, dist(r.map_from_camera.t, cam.pos));
  }
  if (keep) *keep = t;
  else ar_tracker_destroy(t);
  return run;
}

void prior_map() {
  check(ar_tracker_capabilities() & AR_TRACKER_CAP_PRIOR_MAP, "prior: capability");
  const auto& map = g_saved_map;
  check(map.size() > 50, "prior: saved map");
  ar_tracker* t = nullptr;
  const PriorRun same = prior_walk(map, 1.0, 0.3, &t);
  const PriorRun far = prior_walk(map, 1.7, -0.25);
  std::cout << "tracker: prior map " << map.size() << " points; same height: first pose at frame " << same.first_pose << ", "
            << same.posed << "/40 posed, worst " << same.worst * 100 << " cm; 1.7x farther: frame " << far.first_pose << ", "
            << far.posed << "/40, worst " << far.worst * 100 << " cm\n";
  check(same.first_pose >= 0 && same.first_pose <= 2 && same.posed >= 38, "prior: found at once from another heading");
  check(same.worst < 0.03, "prior: position in the saved map's frame");
  check(far.first_pose >= 0 && far.first_pose <= 6 && far.posed >= 34, "prior: found from farther away (scales)");
  check(far.worst < 0.04, "prior: position from farther away");
  // The map was made in good light; the second visit has 30 % of it. With a fixed corner threshold it was never found.
  const PriorRun dark = prior_walk(map, 1.0, 0.3, nullptr, 0.3);
  std::cout << "tracker: prior map in 30 % of the light: frame " << dark.first_pose << ", " << dark.posed << "/40, worst "
            << dark.worst * 100 << " cm\n";
  check(dark.first_pose >= 0 && dark.first_pose <= 2 && dark.posed >= 38, "prior: found in a dim room");
  check(dark.worst < 0.04, "prior: position in a dim room");
  // Shadows that were not there when the map was made spoil most descriptors: too few matches for a pose at once, but
  // enough to propose one that the map confirms (find_in_prior_map).
  const PriorRun shadow = prior_walk(map, 1.0, 0.3, nullptr, 1, 0.1);
  std::cout << "tracker: prior map under new shadows: frame " << shadow.first_pose << ", " << shadow.posed << "/40, worst "
            << shadow.worst * 100 << " cm\n";
  check(shadow.first_pose >= 0 && shadow.first_pose <= 6 && shadow.posed >= 34, "prior: found under new shadows");
  check(shadow.worst < 0.04, "prior: position under new shadows");
  // The loaded points are frozen: they come first in the export, bit-identical, after the whole walk.
  uint32_t n = 0;
  check(ar_tracker_map_export(t, nullptr, 0, &n) == AR_OK && n >= map.size(), "prior: map kept");
  std::vector<ar_tracker_map_landmark_v1> now(n);
  check(ar_tracker_map_export(t, now.data(), n, &n) == AR_OK, "prior: export");
  bool frozen = true;
  for (size_t i = 0; i < map.size(); i++)
    frozen = frozen && std::memcmp(now[i].position, map[i].position, sizeof map[i].position) == 0 &&
             std::memcmp(now[i].descriptor, map[i].descriptor, sizeof map[i].descriptor) == 0;
  check(frozen, "prior: loaded points never move");
  // Refusals change nothing (the session keeps its pose and map).
  auto bad = map;
  bad[3].position[1] = std::nan("");
  check(ar_tracker_load_prior_map(t, bad.data(), static_cast<uint32_t>(bad.size())) == AR_INVALID, "prior: NaN refused");
  bad = map;
  bad[0].position[0] = 1000.5;
  check(ar_tracker_load_prior_map(t, bad.data(), static_cast<uint32_t>(bad.size())) == AR_INVALID, "prior: far point refused");
  check(ar_tracker_load_prior_map(t, map.data(), 0) == AR_INVALID, "prior: empty refused");
  check(ar_tracker_load_prior_map(t, nullptr, 3) == AR_INVALID, "prior: null points refused");
  check(ar_tracker_load_prior_map(nullptr, map.data(), 3) == AR_INVALID, "prior: null tracker refused");
  std::vector<ar_tracker_map_landmark_v1> big(AR_TRACKER_MAX_PRIOR_POINTS + 1, map[0]);
  check(ar_tracker_load_prior_map(t, big.data(), static_cast<uint32_t>(big.size())) == AR_RANGE, "prior: too many refused");
  uint32_t after = 0;
  check(ar_tracker_map_export(t, nullptr, 0, &after) == AR_OK && after == n, "prior: refusals keep the map");
  // A map of unrelated points (descriptors that match nothing) never gives a pose.
  auto noise = map;
  for (size_t i = 0; i < noise.size(); i++)
    for (int k = 0; k < 8; k++) noise[i].descriptor[k] = 0x9e3779b9u * static_cast<uint32_t>(i * 8 + k + 1);
  check(ar_tracker_load_prior_map(t, noise.data(), static_cast<uint32_t>(noise.size())) == AR_OK, "prior: load unrelated");
  auto r = result();
  int wrong = 0;
  for (int i = 0; i < 10; i++) {
    Frame fr(1000 + 50000LL * i);
    render_floor(Cam{{0.3, 1.0, 0.7}, 0.1, -0.95}, 300, 160, 120, fr);
    check(ar_tracker_push_frame(t, fr.with({}), &r) == AR_OK, "prior: unrelated frame");
    if (r.pose_valid) wrong++;
  }
  check(wrong == 0, "prior: an unrelated map gives no pose");
  // reset forgets the prior map.
  check(ar_tracker_reset(t) == AR_OK && ar_tracker_map_export(t, nullptr, 0, &after) == AR_OK && after == 0, "prior: reset");
  ar_tracker_destroy(t);
}

ar_tracker_imu_config_v1 imu_config() {
  ar_tracker_imu_config_v1 c{};
  c.struct_size = sizeof c;
  c.version = 1;
  const double I[9] = {1, 0, 0, 0, 1, 0, 0, 0, 1};  // device frame = CV camera frame
  std::memcpy(c.camera_from_device, I, sizeof I);
  return c;
}

ar_status push_samples(ar_tracker* t, std::vector<ar_tracker_imu_sample_v1> s) {
  ar_tracker_imu_batch_v1 b{};
  b.struct_size = sizeof b;
  b.version = 1;
  b.count = static_cast<uint32_t>(s.size());
  b.samples = s.data();
  return ar_tracker_push_imu(t, &b);
}

ar_tracker_imu_sample_v1 sample(int64_t ts, double wx = 0, double wy = 0, double wz = 0) {
  ar_tracker_imu_sample_v1 x{};
  x.timestamp_us = ts;
  x.gyro_rad_s[0] = wx;
  x.gyro_rad_s[1] = wy;
  x.gyro_rad_s[2] = wz;
  x.accel_m_s2[1] = -9.81;
  return x;
}

// IMU input validation: every refusal leaves the tracker as it was.
void imu_api() {
  auto c = config();
  ar_tracker* t = nullptr;
  check(ar_tracker_create(&c, &t) == AR_OK, "create");
  check(push_samples(t, {sample(100)}) == AR_INVALID, "imu: push before set_imu");
  auto ic = imu_config();
  check(ar_tracker_set_imu(nullptr, &ic) == AR_INVALID && ar_tracker_set_imu(t, nullptr) == AR_INVALID, "imu: null");
  auto bad = ic;
  bad.struct_size = 8;
  check(ar_tracker_set_imu(t, &bad) == AR_INVALID, "imu: config size");
  bad = ic;
  bad.version = 2;
  check(ar_tracker_set_imu(t, &bad) == AR_INVALID, "imu: config version");
  bad = ic;
  bad.camera_from_device[8] = -1;  // a reflection
  check(ar_tracker_set_imu(t, &bad) == AR_INVALID, "imu: improper rotation");
  bad = ic;
  bad.camera_from_device[0] = 2;
  check(ar_tracker_set_imu(t, &bad) == AR_INVALID, "imu: not a rotation");
  bad = ic;
  bad.camera_from_device[4] = std::nan("");
  check(ar_tracker_set_imu(t, &bad) == AR_INVALID, "imu: nan rotation");
  bad = ic;
  bad.imu_minus_camera_us = 1000001;
  check(ar_tracker_set_imu(t, &bad) == AR_INVALID, "imu: offset range");
  bad = ic;
  bad.flags = 1;
  check(ar_tracker_set_imu(t, &bad) == AR_INVALID, "imu: flags");
  check(push_samples(t, {sample(100)}) == AR_INVALID, "imu: still off after refused configs");
  check(ar_tracker_set_imu(t, &ic) == AR_OK, "imu: set");
  check(push_samples(t, {}) == AR_INVALID, "imu: empty batch");
  check(push_samples(t, std::vector<ar_tracker_imu_sample_v1>(257, sample(1))) == AR_INVALID, "imu: batch too large");
  check(push_samples(t, {sample(100), sample(100)}) == AR_INVALID, "imu: repeated timestamp");
  check(push_samples(t, {sample(100, std::nan(""))}) == AR_INVALID, "imu: nan gyro");
  check(push_samples(t, {sample(100, 51)}) == AR_INVALID, "imu: gyro range");
  auto inf = sample(100);
  inf.accel_m_s2[2] = INFINITY;
  check(push_samples(t, {inf}) == AR_INVALID, "imu: inf accel");
  ar_tracker_imu_batch_v1 b{};
  b.struct_size = sizeof b;
  b.version = 1;
  b.count = 1;
  check(ar_tracker_push_imu(t, &b) == AR_INVALID, "imu: null samples");
  check(ar_tracker_push_imu(t, nullptr) == AR_INVALID && ar_tracker_push_imu(nullptr, &b) == AR_INVALID, "imu: null batch");
  check(push_samples(t, {sample(100)}) == AR_OK, "imu: sample");
  // A batch refused half-way stores nothing: 300 was not kept, so 200 is still accepted.
  check(push_samples(t, {sample(300), sample(250)}) == AR_INVALID, "imu: out of order in batch");
  check(push_samples(t, {sample(50)}) == AR_INVALID, "imu: before the last sample");
  check(push_samples(t, {sample(200)}) == AR_OK, "imu: refused batch stored nothing");
  // set_imu and reset forget the samples: an earlier timestamp is accepted again.
  check(ar_tracker_reset(t) == AR_OK && push_samples(t, {sample(150)}) == AR_OK, "imu: reset forgets samples");
  check(ar_tracker_set_imu(t, &ic) == AR_OK && push_samples(t, {sample(120)}) == AR_OK, "imu: set_imu forgets samples");
  ar_tracker_destroy(t);
}

// Gyroscope-aided prediction: a turn over the floor after the marker; the same frames with and without the
// gyroscope (biased by 0.02 rad/s per axis; the bias is not given to the tracker).
struct TurnRun {
  int posed = 0;
  double worst = 0;
  long allocs = 0;
};
TurnRun turn_run(bool gyro) {
  auto c = config();
  ar_tracker* t = nullptr;
  check(ar_tracker_create(&c, &t) == AR_OK, "create");
  if (gyro) {
    auto ic = imu_config();
    check(ar_tracker_set_imu(t, &ic) == AR_OK, "turn: set_imu");
  }
  auto r = result();
  TurnRun out;
  const int frames = 160;
  const double dt = 0.05;
  auto cam_at = [](double s) {  // s: seconds
    const double turn = s < 3 ? 0 : 0.55 * std::sin((s - 3) * 2.6);  // up to 82°/s
    return Cam{{0.0 + 0.04 * s, 1.0, 0.6 + 0.01 * s}, 0.05 * std::sin(s) + turn, -0.95};
  };
  auto Rwd = [&](double s, double R[9]) {  // map <- CV camera (= device)
    double G[9];
    rot(cam_at(s), G);
    for (int k = 0; k < 3; k++) {
      R[k * 3] = G[k * 3];
      R[k * 3 + 1] = -G[k * 3 + 1];
      R[k * 3 + 2] = -G[k * 3 + 2];
    }
  };
  int64_t next_imu = 0;
  for (int i = 0; i < frames; i++) {
    const double s = i * dt;
    const Cam cam = cam_at(s);
    const int64_t ts = 1000 + static_cast<int64_t>(llround(s * 1e6));
    if (gyro) {
      // 200 Hz body rates from the true motion (central differences), plus a constant bias.
      std::vector<ar_tracker_imu_sample_v1> batch;
      for (; next_imu <= ts; next_imu += 5000) {
        const double u = (next_imu - 1000) * 1e-6, h = 1e-4;
        double A[9], B[9], At[9], D[9], w[3];
        Rwd(u - h, A);
        Rwd(u + h, B);
        for (int a = 0; a < 3; a++)
          for (int b2 = 0; b2 < 3; b2++) At[b2 * 3 + a] = A[a * 3 + b2];
        for (int a = 0; a < 3; a++)
          for (int b2 = 0; b2 < 3; b2++) D[a * 3 + b2] = At[a * 3] * B[b2] + At[a * 3 + 1] * B[3 + b2] + At[a * 3 + 2] * B[6 + b2];
        w[0] = (D[7] - D[5]) / 2 / (2 * h);
        w[1] = (D[2] - D[6]) / 2 / (2 * h);
        w[2] = (D[3] - D[1]) / 2 / (2 * h);
        batch.push_back(sample(next_imu, w[0] + 0.02, w[1] - 0.02, w[2] + 0.02));
      }
      if (!batch.empty()) check(push_samples(t, batch) == AR_OK, "turn: imu batch");
    }
    Frame fr(ts);
    render_floor(cam, 300, 160, 120, fr);
    std::vector<ar_tracker_marker_v1> m;
    if (i < 40) m.push_back(seen(7, cam, 300, 160, 120));
    auto* f = fr.with(m);
#ifdef AR_COUNT_ALLOCS
    g_allocs = 0;
    g_counting = true;
#endif
    const ar_status st = ar_tracker_push_frame(t, f, &r);
#ifdef AR_COUNT_ALLOCS
    g_counting = false;
    out.allocs += g_allocs;
#endif
    check(st == AR_OK, "turn frame");
    if (r.pose_valid) {
      out.posed++;
      out.worst = std::fmax(out.worst, dist(r.map_from_camera.t, cam.pos));
    }
  }
  ar_tracker_destroy(t);
  return out;
}

void gyro_turn() {
  const TurnRun a = turn_run(false), b = turn_run(true);
  std::cout << "tracker: turn without gyro " << a.posed << "/160 posed, worst " << a.worst * 100 << " cm; with gyro "
            << b.posed << "/160, worst " << b.worst * 100 << " cm\n";
  check(a.posed == 160 && b.posed == 160, "gyro: pose on every frame of the turn");
  // Today 1.51 cm without the gyroscope, 1.46 cm with it (the replays show the larger effects).
  check(b.worst < 0.02 && b.worst <= a.worst, "gyro: the turn is tracked at least as well with the gyroscope");
  check(b.allocs == 0, "gyro: push_frame allocated memory");
}

void no_allocation() {
#ifdef AR_COUNT_ALLOCS
  auto c = config();
  ar_tracker* t = nullptr;
  check(ar_tracker_create(&c, &t) == AR_OK, "create");
  auto r = result();
  Frame a(1000), b(2000), d(3000);
  auto* fa = a.with({seen(3, kCam, 300, 160, 120), seen(7, kCam, 300, 160, 120)});
  auto* fb = b.with({});
  auto m = seen(7, kCam, 300, 160, 120);
  m.corners[0] += 3;
  auto* fd = d.with({m});
  g_allocs = 0;
  g_counting = true;
  const bool ok = ar_tracker_push_frame(t, fa, &r) == AR_OK && r.pose_valid == 1 && ar_tracker_push_frame(t, fb, &r) == AR_OK &&
                  ar_tracker_push_frame(t, fd, &r) == AR_OK && r.pose_valid == 1;
  g_counting = false;
  check(ok, "frames for the allocation check");
  check(g_allocs == 0, "push_frame allocated memory");
  // The counter works at all.
  g_counting = true;
  void* p = std::malloc(16);
  g_counting = false;
  std::free(p);
  check(g_allocs == 1, "allocation counter");
  ar_tracker_destroy(t);
#else
  std::cout << "tracker: allocation check skipped (needs glibc without sanitizers)\n";
#endif
}

void independent_handles() {
  auto c = config();
  auto c2 = c;
  c2.marker_id = 3;
  c2.marker_size_m = 0.2;
  ar_tracker *a = nullptr, *b = nullptr;
  check(ar_tracker_create(&c, &a) == AR_OK && ar_tracker_create(&c2, &b) == AR_OK && a != b, "two handles");
  auto ra = result(), rb = result();
  const Cam camB{{-0.2, 1.0, 1.1}, -0.3, -0.7};
  for (int i = 1; i <= 3; i++) {
    Frame fa(i * 1000), fb(i * 1000);
    check(ar_tracker_push_frame(a, fa.with({seen(7, kCam, 300, 160, 120), seen(3, camB, 300, 160, 120, 0.2)}), &ra) == AR_OK, "a");
    check(ar_tracker_push_frame(b, fb.with({seen(7, kCam, 300, 160, 120), seen(3, camB, 300, 160, 120, 0.2)}), &rb) == AR_OK, "b");
    check(dist(ra.map_from_camera.t, kCam.pos) < 1e-7 && dist(rb.map_from_camera.t, camB.pos) < 1e-7, "each handle its own marker");
  }
  // Resetting one does not touch the other.
  check(ar_tracker_reset(a) == AR_OK, "reset a");
  Frame fb(3000);  // repeated timestamp on b is still invalid: b kept its history
  check(ar_tracker_push_frame(b, fb.with({}), &rb) == AR_INVALID, "b unaffected by a's reset");
  ar_tracker_destroy(a);
  ar_tracker_destroy(b);
}
}  // namespace

int main() {
  lifecycle();
  invalid_frames();
  marker_pose_and_states();
  independent_handles();
  adversarial();
  physical_corner_order();
  no_allocation();
  visual_odometry();
  prior_map();
  imu_api();
  gyro_turn();
  std::cout << "tracker: ok\n";
  return 0;
}
