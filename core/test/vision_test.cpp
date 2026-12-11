// Native checks of the per-frame vision kernels (ar_map/vision.h): KLT follows
// a known sub-pixel shift with the forward–backward check, the affine template
// re-finds its patch, the detector finds the corners of a checkerboard, PnP
// refinement recovers a pose from a perturbed start, input validation.
// Bit parity with the TS reference (prototypes/visual-tracking/src) is checked
// through WASM in bindings/web and on every call by the visual-tracking bench.
#include "ar_map/vision.h"

#include <cmath>
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <vector>

namespace {
void check(bool b, const char* what) {
  if (!b) {
    std::cerr << "vision: " << what << "\n";
    std::exit(1);
  }
}

// Smooth random texture with a sub-pixel shift (sx, sy).
float tex(double x, double y) {
  return static_cast<float>(128 + 40 * std::sin(0.31 * x + 0.17 * y) + 30 * std::cos(0.23 * x - 0.41 * y) + 25 * std::sin(0.07 * x * y / 9 + 0.5 * y));
}
std::vector<float> image(int w, int h, double sx, double sy) {
  std::vector<float> d(static_cast<size_t>(w) * h);
  for (int y = 0; y < h; y++)
    for (int x = 0; x < w; x++) d[y * w + x] = tex(x - sx, y - sy);
  return d;
}
// 2× box pyramid as src/image.ts downsample.
std::vector<float> pyramid(const std::vector<float>& l0, int w, int h, int levels, std::vector<int32_t>& dims) {
  std::vector<float> all(l0);
  dims = {w, h};
  std::vector<float> cur(l0);
  for (int l = 1; l < levels; l++) {
    const int W = w, nw = w / 2, nh = h / 2;
    std::vector<float> nx(static_cast<size_t>(nw) * nh);
    for (int y = 0; y < nh; y++)
      for (int x = 0; x < nw; x++)
        nx[y * nw + x] = static_cast<float>(0.25 * (static_cast<double>(cur[2 * y * W + 2 * x]) + cur[2 * y * W + 2 * x + 1] + cur[(2 * y + 1) * W + 2 * x] + cur[(2 * y + 1) * W + 2 * x + 1]));
    all.insert(all.end(), nx.begin(), nx.end());
    dims.push_back(nw);
    dims.push_back(nh);
    cur = nx;
    w = nw;
    h = nh;
  }
  return all;
}
}  // namespace

int main() {
  const int W = 160, H = 120;
  std::vector<int32_t> dp, dn;
  const auto a = pyramid(image(W, H, 0, 0), W, H, 3, dp);
  const auto b = pyramid(image(W, H, 2.3, -1.6), W, H, 3, dn);

  // KLT.
  const double pts[6] = {60, 50, 80, 70, 100, 40};
  const double opts[5] = {4, 15, 14, 0.75, 2};
  double out[12];
  uint8_t ok[3];
  check(ar_klt_track(a.data(), dp.data(), 3, b.data(), dn.data(), 3, 3, pts, pts, opts, out, ok) == AR_OK, "klt status");
  for (int i = 0; i < 3; i++) {
    check(ok[i] == 1, "klt ok");
    check(std::fabs(out[4 * i] - (pts[2 * i] + 2.3)) < 0.1 && std::fabs(out[4 * i + 1] - (pts[2 * i + 1] - 1.6)) < 0.1, "klt shift");
    check(out[4 * i + 3] < 0.1, "klt fb");
  }
  check(ar_klt_track(nullptr, dp.data(), 3, b.data(), dn.data(), 3, 3, pts, pts, opts, out, ok) == AR_INVALID, "klt null");

  // Affine template: built on a, re-found on b from the KLT position.
  const uint32_t r = 5;
  const uint32_t rs = ar_tpl_record_size(r);
  check(rs == 55 + 8 * 121, "record size");
  std::vector<double> slab(2 * rs);
  const int32_t slot[1] = {1};
  const double xy[2] = {70, 60};
  check(ar_tpl_init(a.data(), W, H, r, 1, xy, slab.data(), slot) == AR_OK, "tpl init");
  check(slab[rs] == 1, "tpl ok flag");
  const double guess[2] = {72.0, 58.5};
  const double aopts[2] = {12, 8};
  double aout[3];
  uint8_t aok[1];
  check(ar_tpl_align(b.data(), W, H, r, 1, guess, slab.data(), slot, aopts, aout, aok) == AR_OK, "tpl align status");
  check(aok[0] == 1 && std::fabs(aout[0] - 72.3) < 0.05 && std::fabs(aout[1] - 58.4) < 0.05, "tpl align position");

  // Detector on a checkerboard: corners on the 16-px lattice.
  std::vector<float> cb(static_cast<size_t>(W) * H);
  for (int y = 0; y < H; y++)
    for (int x = 0; x < W; x++) cb[y * W + x] = (((x / 16) + (y / 16)) % 2) ? 200.f : 40.f;
  const double dopts[5] = {24, 2, 60, 8, 0};
  std::vector<double> cor(3 * 7 * 5);
  uint32_t nc = 0;
  check(ar_corners_detect(cb.data(), W, H, dopts, nullptr, 35, cor.data(), &nc) == AR_OK, "detect status");
  check(nc > 10, "detect count");
  for (uint32_t i = 0; i < nc; i++) {
    const double fx = std::fmod(cor[3 * i] + 0.5, 16.0), fy = std::fmod(cor[3 * i + 1] + 0.5, 16.0);
    check((fx < 2 || fx > 14) && (fy < 2 || fy > 14), "detect on lattice");
    if (i) check(cor[3 * i + 2] <= cor[3 * (i - 1) + 2], "detect sorted");
  }
  check(ar_corners_detect(cb.data(), W, H, dopts, nullptr, 3, cor.data(), &nc) == AR_RANGE, "detect cap");

  // PnP: 30 points, pose perturbed by ~3° and 5 cm.
  const double K[4] = {280, 280, 160, 120};
  const int n = 30;
  std::vector<double> X(3 * n), p(2 * n), wt(n, 1.0);
  const double c = std::cos(0.1), s = std::sin(0.1);
  const double Tt[12] = {c, 0, s, 0, 1, 0, -s, 0, c, 0.1, -0.05, 0.3};
  for (int i = 0; i < n; i++) {
    X[3 * i] = std::sin(i * 1.7) * 1.2;
    X[3 * i + 1] = std::cos(i * 2.3) * 0.8;
    X[3 * i + 2] = 2.5 + std::sin(i * 0.9);
    double xc[3];
    for (int k = 0; k < 3; k++) xc[k] = Tt[3 * k] * X[3 * i] + Tt[3 * k + 1] * X[3 * i + 1] + Tt[3 * k + 2] * X[3 * i + 2] + Tt[9 + k];
    p[2 * i] = K[0] * xc[0] / xc[2] + K[2];
    p[2 * i + 1] = K[1] * xc[1] / xc[2] + K[3];
  }
  p[0] += 30;  // one gross outlier
  const double c2 = std::cos(0.15), s2 = std::sin(0.15);
  const double init[12] = {c2, 0, s2, 0, 1, 0, -s2, 0, c2, 0.15, -0.05, 0.3};
  const double popts[3] = {10, 2, 3};
  double T[12], Hm[36], st[4];
  std::vector<uint8_t> inl(n);
  check(ar_pnp_refine(K, n, X.data(), p.data(), wt.data(), init, popts, T, inl.data(), Hm, st) == AR_OK, "pnp status");
  for (int k = 0; k < 12; k++) check(std::fabs(T[k] - Tt[k]) < 1e-6, "pnp pose");
  check(inl[0] == 0 && st[0] == n - 1, "pnp outlier rejected");
  check(st[1] < 1e-6 && st[2] > 0 && std::isfinite(st[3]), "pnp stats");
  check(ar_pnp_refine(K, n, nullptr, p.data(), wt.data(), init, popts, T, inl.data(), Hm, st) == AR_INVALID, "pnp null");
  std::cout << "vision: ok\n";
  return 0;
}
