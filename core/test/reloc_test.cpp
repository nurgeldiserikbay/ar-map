// Relocalisation pieces of the native tracker (core/src/reloc.cpp): brief256-v1 descriptor against the golden
// vectors of tests/contracts/brief256-v1.json (copied below; that contract never changes silently), matching,
// P3P + RANSAC on a synthetic scene with outliers.
#include "../src/reloc.h"

#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <vector>

using namespace ar_map_internal;

namespace {
void check(bool b, const char* what) {
  if (!b) {
    std::cerr << "reloc: " << what << "\n";
    std::exit(1);
  }
}

struct Golden {
  double x, y, orientation;
  const char* hex;
};
// tests/contracts/brief256-v1.json "points"
const Golden kGolden[] = {
    {48.0, 40.0, 0.079213167, "9bea419a5fcbbd32f45dcbd44f936ff8f443c66e9ad89cd101683232c056478e"},
    {20.0, 20.0, 2.975825389, "2d7a60e21c1ff8ea241d070866b8c02937db37b327da2f1e30acf3bb90f1f6c4"},
    {70.25, 33.5, -1.303464528, "1bca4d34c75a56120daea3521d00fd97a2cc96c815a9e098c9f38f59a68029e2"},
    {33.75, 58.125, 1.712041829, "291b068e947ddcba0c83aba07ccc9a2b49353d48837a41747dcf7a1b89d071e2"},
    {60.0, 61.0, -2.362368574, "0cb7e5c0d6d26b7062a02a5316026e2cdd04e58c96cdfe76a24b93186045df65"}
};

void descriptor_golden() {
  const int w = 96, h = 80;
  std::vector<float> img(w * h), bl(w * h), tmp(w * h);
  for (int y = 0; y < h; y++)
    for (int x = 0; x < w; x++) img[y * w + x] = static_cast<float>((x * 37 + y * 91 + ((x * y) % 23) * 7 + ((x ^ y) & 15) * 5) % 256);
  blur121x2(img.data(), w, h, bl.data(), tmp.data());
  int bad_bits = 0;
  for (const Golden& g : kGolden) {
    const double o = orientation(bl.data(), w, g.x, g.y);
    check(std::fabs(o - g.orientation) < 2e-9, "orientation");
    uint32_t d[kDescWords];
    describe(bl.data(), w, h, g.x, g.y, d);
    char hex[65];
    for (int k = 0; k < kDescWords; k++)
      for (int b = 0; b < 4; b++) std::snprintf(hex + 8 * k + 2 * b, 3, "%02x", (d[k] >> (8 * b)) & 0xff);
    // The contract allows bits whose two samples tie within float rounding to differ; count them.
    for (int k = 0; k < 64; k += 2) {
      unsigned a = 0, b = 0;
      std::sscanf(hex + k, "%2x", &a);
      std::sscanf(g.hex + k, "%2x", &b);
      for (unsigned v = a ^ b; v; v &= v - 1) bad_bits++;
    }
  }
  if (bad_bits) std::cerr << "reloc: " << bad_bits << " descriptor bits differ from the golden vectors\n";
  check(bad_bits == 0, "brief256-v1 golden descriptors");
}

// A scene of points in front of a camera; matches with a share of wrong ones; RANSAC must find the pose.
void ransac() {
  const double K[4] = {300, 300, 160, 120};
  // Camera: cam_from_map with a rotation about y and a translation.
  const double a = 0.4;
  const double T[12] = {std::cos(a), 0, -std::sin(a), 0, 1, 0, std::sin(a), 0, std::cos(a), 0.1, -0.2, 0.5};
  Rng rng{12345};
  const uint32_t n = 80;
  std::vector<double> X(3 * n), p(2 * n), w(n, 1), depths(n), bear(3 * n);
  std::vector<uint8_t> inl(n);
  for (uint32_t i = 0; i < n; i++) {
    // Pick a pixel and a depth, back-project into the map.
    const double u = 20 + rng.next() * 280, v = 20 + rng.next() * 200, z = 1 + rng.next() * 3;
    const double c[3] = {(u - K[2]) / K[0] * z - T[9], (v - K[3]) / K[1] * z - T[10], z - T[11]};
    for (int r = 0; r < 3; r++) X[3 * i + r] = T[r] * c[0] + T[3 + r] * c[1] + T[6 + r] * c[2];  // Rᵀ (c − t)
    p[2 * i] = u + (rng.next() - 0.5) * 0.4;
    p[2 * i + 1] = v + (rng.next() - 0.5) * 0.4;
    if (i % 3 == 0) {  // a third are wrong matches
      p[2 * i] = 20 + rng.next() * 280;
      p[2 * i + 1] = 20 + rng.next() * 200;
    }
  }
  double out[12], stats[4];
  Rng r2{1};
  check(ransac_pnp(K, n, X.data(), p.data(), w.data(), 3, 400, 20, r2, out, stats, inl.data(), depths.data(), bear.data()),
        "ransac found a pose");
  double err = 0;
  for (int i = 0; i < 12; i++) err = std::fmax(err, std::fabs(out[i] - T[i]));
  check(err < 5e-3, "ransac pose");
  check(stats[0] >= n * 0.6, "ransac inliers");
  // Too few correspondences: no pose, no crash.
  check(!ransac_pnp(K, 3, X.data(), p.data(), w.data(), 3, 400, 20, r2, out, stats, inl.data(), depths.data(), bear.data()),
        "too few");
}

void matching() {
  // Train: 50 random descriptors; query: 10 of them with 5 bits flipped, plus 10 random ones.
  Rng rng{7};
  std::vector<uint32_t> train(50 * kDescWords), query(20 * kDescWords);
  for (auto& v : train) v = static_cast<uint32_t>(rng.next() * 4294967296.0);
  for (int i = 0; i < 10; i++) {
    std::memcpy(&query[i * kDescWords], &train[(i * 4) * kDescWords], sizeof(uint32_t) * kDescWords);
    for (int b = 0; b < 5; b++) query[i * kDescWords + b] ^= 1u << (3 * b + i);
  }
  for (int i = 10; i < 20; i++)
    for (int k = 0; k < kDescWords; k++) query[i * kDescWords + k] = static_cast<uint32_t>(rng.next() * 4294967296.0);
  std::vector<int32_t> scratch(3 * 20 + 2 * 50);
  std::vector<DescMatch> m(20);
  const uint32_t nm = match_descriptors(query.data(), 20, train.data(), 50, 70, 0.85, scratch.data(), m.data());
  check(nm == 10, "matches: exactly the 10 true pairs");
  for (uint32_t i = 0; i < nm; i++) check(m[i].t == m[i].q * 4 && m[i].dist == 5, "match identity");
}
}  // namespace

int main() {
  descriptor_golden();
  ransac();
  matching();
  std::cout << "reloc: ok\n";
  return 0;
}
