// Native checks of ar_ba_solve (ar_map/ba.h): convergence from a perturbed
// start, gyroscope priors fixing a drift the images cannot see, no-op when
// everything is fixed, and input validation. Parity with the TS reference
// (prototypes/visual-tracking/src/ba.ts) is checked through WASM in bindings/web.
#include "ar_map/ba.h"

#include <cmath>
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <random>
#include <vector>

namespace {
void check(bool b, const char* what) {
  if (!b) {
    std::cerr << "ba: " << what << "\n";
    std::exit(1);
  }
}
const double K[4] = {280, 280, 160, 120};

void rodrigues(const double* w, double* R) {
  const double th = std::sqrt(w[0] * w[0] + w[1] * w[1] + w[2] * w[2]);
  if (th < 1e-12) {
    const double I[9] = {1, 0, 0, 0, 1, 0, 0, 0, 1};
    std::memcpy(R, I, sizeof I);
    return;
  }
  const double x = w[0] / th, y = w[1] / th, z = w[2] / th, c = std::cos(th), s = std::sin(th), v = 1 - c;
  const double r[9] = {c + x * x * v, x * y * v - z * s, x * z * v + y * s, y * x * v + z * s, c + y * y * v,
                       y * z * v - x * s, z * x * v - y * s, z * y * v + x * s, c + z * z * v};
  std::memcpy(R, r, sizeof r);
}
void mmul(const double* A, const double* B, double* C) {
  for (int r = 0; r < 3; r++)
    for (int c = 0; c < 3; c++) C[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c];
}
// Pose = R(9), t(3); camera centre C → t = −R C.
void setPose(double* P, const double* R, const double* C) {
  std::memcpy(P, R, 9 * sizeof(double));
  for (int r = 0; r < 3; r++) P[9 + r] = -(R[r * 3] * C[0] + R[r * 3 + 1] * C[1] + R[r * 3 + 2] * C[2]);
}
void centre(const double* P, double* C) {
  for (int c = 0; c < 3; c++) C[c] = -(P[c] * P[9] + P[3 + c] * P[10] + P[6 + c] * P[11]);
}
double dist(const double* a, const double* b) { return std::hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); }
double rotErrDeg(const double* A, const double* B) {
  double c = 0;
  for (int k = 0; k < 9; k++) c += A[k] * B[k];  // trace(A Bᵀ)
  c = std::fmax(-1, std::fmin(1, (c - 1) / 2));
  return std::acos(c) * 180 / 3.14159265358979323846;
}

struct Scene {
  int n;
  std::vector<double> poses, points;
  std::vector<int32_t> oi;
  std::vector<double> oxy;
};
Scene scene(int n, unsigned seed) {
  std::mt19937 g(seed);
  std::uniform_real_distribution<double> u(0, 1);
  Scene s{n, std::vector<double>(12 * n), {}, {}, {}};
  for (int i = 0; i < n; i++) {
    const double w[3] = {0, 0.04 * i, 0}, C[3] = {0.2 * i, 0, 0};
    double R[9];
    rodrigues(w, R);
    setPose(&s.poses[12 * i], R, C);
  }
  for (int j = 0; j < 220; j++) {
    s.points.push_back(-1 + u(g) * (0.2 * n + 2));
    s.points.push_back(-1 + 2 * u(g));
    s.points.push_back(2.5 + u(g));
  }
  for (int i = 0; i < n; i++)
    for (int j = 0; j < 220; j++) {
      const double* P = &s.poses[12 * i];
      const double* X = &s.points[3 * j];
      double x[3];
      for (int r = 0; r < 3; r++) x[r] = P[r * 3] * X[0] + P[r * 3 + 1] * X[1] + P[r * 3 + 2] * X[2] + P[9 + r];
      if (x[2] < 0.1) continue;
      const double px = K[0] * x[0] / x[2] + K[2], py = K[1] * x[1] / x[2] + K[3];
      if (px < 0 || py < 0 || px > 320 || py > 240) continue;
      s.oi.push_back(i);
      s.oi.push_back(j);
      s.oxy.push_back(px + (u(g) - 0.5) * 0.6);
      s.oxy.push_back(py + (u(g) - 0.5) * 0.6);
    }
  return s;
}
}  // namespace

int main() {
  // 1. Perturbed poses (two oldest fixed) and points are pulled back.
  {
    Scene s = scene(8, 1);
    std::vector<double> P = s.poses, X = s.points;
    std::mt19937 g(7);
    std::uniform_real_distribution<double> u(-0.02, 0.02);
    for (int i = 2; i < 8; i++) {
      double C[3];
      centre(&P[12 * i], C);
      C[0] += 0.02 * i; C[1] -= 0.01 * i; C[2] += 0.015 * i;
      const double w[3] = {0, 0.004 * i, 0.002 * i};
      double dR[9], R[9];
      rodrigues(w, dR);
      mmul(dR, &P[12 * i], R);
      setPose(&P[12 * i], R, C);
    }
    for (double& x : X) x += u(g);
    std::vector<uint8_t> pf(8, 0), xf(220, 0);
    pf[0] = pf[1] = 1;
    double before = 0;
    for (int i = 0; i < 8; i++) {
      double a[3], b[3];
      centre(&P[12 * i], a);
      centre(&s.poses[12 * i], b);
      before = std::fmax(before, dist(a, b));
    }
    std::vector<double> fixed0(P.begin(), P.begin() + 12);
    double st[4];
    check(ar_ba_solve(K, 8, P.data(), pf.data(), 220, X.data(), xf.data(), uint32_t(s.oi.size() / 2), s.oi.data(),
                      s.oxy.data(), 0, nullptr, nullptr, 0.5, 2, 10, st) == AR_OK, "solve");
    check(st[1] < st[0] * 0.05, "cost drops");
    double after = 0, rot = 0;
    for (int i = 0; i < 8; i++) {
      double a[3], b[3];
      centre(&P[12 * i], a);
      centre(&s.poses[12 * i], b);
      after = std::fmax(after, dist(a, b));
      rot = std::fmax(rot, rotErrDeg(&P[12 * i], &s.poses[12 * i]));
    }
    check(before > 0.08 && after < 0.01 && rot < 0.2, "poses recovered");
    check(std::memcmp(fixed0.data(), P.data(), 12 * sizeof(double)) == 0, "fixed pose untouched");
  }
  // 2. Gyroscope priors remove a joint rotation drift of late poses and their points.
  {
    const int n = 8;
    Scene s = scene(n, 3);
    std::vector<uint8_t> early(220, 0);
    for (size_t k = 0; k < s.oi.size() / 2; k++)
      if (s.oi[2 * k] < 3) early[s.oi[2 * k + 1]] = 1;
    double pivot[3];
    centre(&s.poses[24], pivot);
    const double dw[3] = {0, 0.05, 0.02};
    double D[9];
    rodrigues(dw, D);
    auto rotX = [&](const double* X, double* out) {
      const double v[3] = {X[0] - pivot[0], X[1] - pivot[1], X[2] - pivot[2]};
      for (int r = 0; r < 3; r++) out[r] = D[r * 3] * v[0] + D[r * 3 + 1] * v[1] + D[r * 3 + 2] * v[2] + pivot[r];
    };
    std::vector<double> P0 = s.poses, X0 = s.points;
    double Dt[9] = {D[0], D[3], D[6], D[1], D[4], D[7], D[2], D[5], D[8]};
    for (int i = 3; i < n; i++) {
      double C[3], C2[3], R[9];
      centre(&s.poses[12 * i], C);
      rotX(C, C2);
      mmul(&s.poses[12 * i], Dt, R);
      setPose(&P0[12 * i], R, C2);
    }
    for (int j = 0; j < 220; j++)
      if (!early[j]) rotX(&s.points[3 * j], &X0[3 * j]);
    std::vector<int32_t> oi;
    std::vector<double> oxy;
    for (size_t k = 0; k < s.oi.size() / 2; k++)
      if ((s.oi[2 * k] < 3) == bool(early[s.oi[2 * k + 1]])) {
        oi.push_back(s.oi[2 * k]); oi.push_back(s.oi[2 * k + 1]);
        oxy.push_back(s.oxy[2 * k]); oxy.push_back(s.oxy[2 * k + 1]);
      }
    std::vector<int32_t> qi;
    std::vector<double> qr;
    for (int i = 0; i + 1 < n; i++) {
      const double* Ri = &s.poses[12 * i];
      const double Rit[9] = {Ri[0], Ri[3], Ri[6], Ri[1], Ri[4], Ri[7], Ri[2], Ri[5], Ri[8]};
      double rel[9];
      mmul(&s.poses[12 * (i + 1)], Rit, rel);
      qi.push_back(i); qi.push_back(i + 1);
      qr.insert(qr.end(), rel, rel + 9);
      qr.push_back(0.002);
    }
    std::vector<uint8_t> pf(n, 0), xf(220, 0);
    pf[0] = pf[1] = 1;
    double st[4];
    std::vector<double> Pw = P0, Xw = X0, Pg = P0, Xg = X0;
    const uint32_t no = uint32_t(oi.size() / 2);
    check(ar_ba_solve(K, n, Pw.data(), pf.data(), 220, Xw.data(), xf.data(), no, oi.data(), oxy.data(), 0, nullptr,
                      nullptr, 0.5, 2, 15, st) == AR_OK, "solve w/o gyro");
    check(ar_ba_solve(K, n, Pg.data(), pf.data(), 220, Xg.data(), xf.data(), no, oi.data(), oxy.data(), n - 1, qi.data(),
                      qr.data(), 0.5, 2, 15, st) == AR_OK, "solve with gyro");
    const double eW = rotErrDeg(&Pw[12 * (n - 1)], &s.poses[12 * (n - 1)]);
    const double eG = rotErrDeg(&Pg[12 * (n - 1)], &s.poses[12 * (n - 1)]);
    check(eW > 1.5 && eG < eW * 0.4, "gyro priors fix drift");
  }
  // 3. All fixed: nothing moves, zero iterations.
  {
    Scene s = scene(4, 1);
    std::vector<double> P = s.poses, X = s.points;
    std::vector<uint8_t> pf(4, 1), xf(220, 1);
    double st[4];
    check(ar_ba_solve(K, 4, P.data(), pf.data(), 220, X.data(), xf.data(), uint32_t(s.oi.size() / 2), s.oi.data(),
                      s.oxy.data(), 0, nullptr, nullptr, 0.5, 2, 6, st) == AR_OK, "solve fixed");
    check(P == s.poses && X == s.points && st[2] == 0, "fixed no-op");
  }
  // 4. Invalid input: rejected, outputs untouched.
  {
    Scene s = scene(4, 1);
    std::vector<double> P = s.poses, X = s.points;
    std::vector<uint8_t> pf(4, 0), xf(220, 0);
    double st[4] = {-1, -1, -1, -1};
    std::vector<int32_t> bad = s.oi;
    bad[0] = 9;
    check(ar_ba_solve(K, 4, P.data(), pf.data(), 220, X.data(), xf.data(), uint32_t(bad.size() / 2), bad.data(),
                      s.oxy.data(), 0, nullptr, nullptr, 0.5, 2, 6, st) == AR_INVALID, "bad index");
    check(ar_ba_solve(K, 4, P.data(), pf.data(), 220, X.data(), xf.data(), uint32_t(s.oi.size() / 2), s.oi.data(),
                      s.oxy.data(), 0, nullptr, nullptr, 0, 2, 6, st) == AR_INVALID, "bad sigma");
    check(ar_ba_solve(nullptr, 4, P.data(), pf.data(), 220, X.data(), xf.data(), 0, nullptr, nullptr, 0, nullptr, nullptr,
                      0.5, 2, 6, st) == AR_INVALID, "null K");
    check(P == s.poses && X == s.points && st[0] == -1, "untouched on failure");
    const int32_t pi[1] = {300};
    const double nd[5] = {0, 1, 0, 0, 0.05};
    check(ar_ba_solve_planes(K, 4, P.data(), pf.data(), 220, X.data(), xf.data(), uint32_t(s.oi.size() / 2), s.oi.data(),
                             s.oxy.data(), 0, nullptr, nullptr, 1, pi, nd, 0.5, 2, 6, st) == AR_INVALID, "bad plane index");
    const int32_t p0[1] = {0};
    const double nd0[5] = {0, 1, 0, 0, 0};
    check(ar_ba_solve_planes(K, 4, P.data(), pf.data(), 220, X.data(), xf.data(), uint32_t(s.oi.size() / 2), s.oi.data(),
                             s.oxy.data(), 0, nullptr, nullptr, 1, p0, nd0, 0.5, 2, 6, st) == AR_INVALID, "bad plane sigma");
    check(P == s.poses && X == s.points && st[0] == -1, "untouched on plane failure");
  }
  // 5. Plane prior: a free point is pulled onto its plane; ar_ba_solve = no planes.
  {
    Scene s = scene(4, 1);
    std::vector<uint8_t> pf = {1, 1, 0, 0}, xf(220, 0);
    std::vector<double> P1 = s.poses, X1 = s.points, P2 = s.poses, X2 = s.points;
    double st1[4], st2[4];
    const int32_t pi[1] = {0};
    const double target = s.points[1] + 0.2;  // plane y = y0 + 0.2 for point 0
    const double nd[5] = {0, 1, 0, -target, 0.001};
    check(ar_ba_solve_planes(K, 4, P1.data(), pf.data(), 220, X1.data(), xf.data(), uint32_t(s.oi.size() / 2),
                             s.oi.data(), s.oxy.data(), 0, nullptr, nullptr, 1, pi, nd, 0.5, 2, 6, st1) == AR_OK,
          "solve plane");
    check(std::fabs(X1[1] - target) < 0.01, "point pulled onto plane");
    check(ar_ba_solve(K, 4, P2.data(), pf.data(), 220, X2.data(), xf.data(), uint32_t(s.oi.size() / 2), s.oi.data(),
                      s.oxy.data(), 0, nullptr, nullptr, 0.5, 2, 6, st2) == AR_OK, "solve no plane");
    check(std::fabs(X2[1] - s.points[1]) < 0.01, "no plane: point stays");
  }
  std::cout << "ba ok\n";
  return 0;
}
