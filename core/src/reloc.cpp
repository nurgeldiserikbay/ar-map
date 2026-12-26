// See reloc.h. Operation order follows the TypeScript reference where it matters for exactness (the descriptor);
// the geometry (P3P, RANSAC) only has to agree to rounding.
#include "reloc.h"

#include <cmath>
#include <cstring>

#include "vision_internal.h"

namespace ar_map_internal {
namespace {

// descriptor.ts BRIEF_PAIRS (x1, y1, x2, y2 per test), generated there from mulberry32(0x0b51ef); sha256 of the
// int8 bytes is pinned in tests/contracts/brief256-v1.json and checked by core/test/reloc_test.cpp.
const int8_t kPairs[256 * 4] = {
    13, 1, 7, 5, 3, 9, 3, 8, -12, -12, 7, -9, -2, 5, 5, -8, -4, 11, 8, 12, 6, -2, 9, 0, -4, 2, -4, 2, -5, 0, 5, 8,
    -8, 3, 5, -3, 0, 0, 6, 3, -1, 9, 5, -1, 0, 0, -1, -1, -8, 2, -5, 6, -1, -13, -2, 1, 12, 0, -12, 9, -5, 5, 1, 5,
    -5, -5, 6, 1, 2, -9, -2, 5, -11, -3, 2, -6, -1, 2, -1, -3, 6, 3, 9, 1, -4, -5, -1, 5, 6, 6, 12, 6, -6, -8, 12, 1,
    12, 5, -2, 5, 5, 1, 5, 12, -4, 1, 4, 5, -1, 11, 3, 10, 6, 5, -3, -2, 7, -2, 1, 8, 0, 1, -12, 2, -3, -5, -5, 0,
    10, -1, 3, 6, -6, -2, 12, 3, 6, -2, -1, 2, 3, 2, -8, 2, -1, -10, -4, -9, 6, 5, 2, 0, 10, -3, -5, 3, 8, -10, -3, -8,
    6, -1, 1, -6, 9, 11, -1, 2, 7, 1, 5, -10, -12, 1, 0, -6, 10, 2, 3, -7, 0, 1, -7, -1, 10, 0, 8, -1, -6, 5, -10, 3,
    1, 1, 6, -3, -5, 0, 3, 0, -10, -4, -1, 1, 3, 7, -1, 0, 3, 0, -3, -2, -1, 9, 8, 4, -5, -3, 6, 6, 9, 0, 4, -9,
    -7, -5, -1, 5, -7, -9, 0, -1, 1, 6, -2, 6, -2, 3, 4, -8, 1, 0, -9, -2, 3, -1, -10, -6, -5, -5, 5, -2, 6, 0, -6, -8,
    7, 4, -1, 0, -3, -1, -10, -9, 2, 1, -9, 10, 0, -9, 4, 5, -7, -4, 5, 10, -7, -1, 3, -3, 6, 5, -7, 3, 11, -4, -1, 6,
    2, -5, 7, -6, -4, -9, 4, 6, 4, -9, 0, 4, 3, -6, 11, 4, 4, 3, -10, 7, -3, 6, 3, 1, 1, -2, -3, 9, 10, -11, 4, -5,
    3, -1, -4, -2, 2, 1, 4, 4, 2, 5, 3, -2, -6, 3, 1, -5, 1, 2, -5, -3, -5, -8, -9, -2, -2, 9, 11, -12, 5, -3, 8, -7,
    -3, -5, 5, 0, 7, -4, 0, 7, -8, 9, -5, 4, 7, -2, 5, -2, 0, 1, -1, 1, -3, 2, -2, 7, -10, -7, -3, 3, -10, -4, 1, -7,
    -4, 5, -3, -5, 12, -10, 1, 3, -1, 4, -1, 3, -7, 9, 3, 9, -8, 2, 6, 13, 3, 2, 1, -1, 2, -9, -10, 0, -1, 0, 4, -1,
    -7, 7, -9, 5, -6, 0, 1, 7, -2, -12, 0, 1, -3, 3, 8, -4, 3, -8, 7, -10, 3, 4, 4, -2, 2, 11, -12, 0, 3, -1, 8, -6,
    5, -9, -8, 2, -5, -2, 10, -9, 3, -2, 6, -1, 3, 6, 8, 0, 13, 8, 0, 2, 6, 4, -4, 3, -1, -1, 1, 3, -8, 0, -2, -2,
    1, -4, 0, 4, 3, -3, 4, 5, -2, 5, 3, 0, -6, -13, 7, 2, 11, -4, 8, -6, 2, 8, 9, -1, 5, -5, 4, 9, 6, -7, -4, -5,
    12, -11, 6, 5, -11, 5, 1, -10, -3, -5, -8, 3, -5, -1, 4, -9, 3, 3, 11, 4, 0, -2, -4, 0, -7, 1, 6, -7, 10, -5, -7, -3,
    5, 6, 7, -6, -3, -11, -4, 0, 8, 11, 9, 7, 1, -3, 4, -2, -2, 1, 9, -10, -1, 2, 1, -7, -1, -2, 1, 3, -3, 4, -8, 6,
    -4, -5, 2, 6, 4, -6, 0, 1, -7, 9, -1, 2, 1, -9, -13, 2, 1, -3, 0, 6, -2, -4, -7, 5, -9, 6, 10, 2, 0, 1, 1, -8,
    0, 8, -5, 4, 3, 2, -5, 8, -2, 7, -8, 4, -7, 1, -2, -7, -12, 4, -8, 11, -2, 2, -3, 1, -2, 3, -1, -3, -4, 6, -1, 3,
    6, 9, 2, 4, -7, 1, 9, 11, -6, -5, -2, -10, -2, -11, -2, 0, -8, 9, 6, 1, 6, 3, -4, -2, 4, -4, 4, -4, 3, -10, 2, -5,
    -4, 7, -1, 4, -2, 1, -1, -9, -5, -3, -1, 5, 5, -1, 6, -6, 8, -1, 6, 3, 1, -2, 4, 4, -2, 7, 6, -5, 2, 12, -3, 1,
    6, 13, 10, -3, -2, -5, -10, 0, -4, 3, -3, 1, -6, -5, -4, 7, 5, -10, 1, -4, -10, 7, -10, 1, -4, 0, -7, 7, -3, -10, 1, -8,
    1, 9, 5, 9, 9, -7, 2, -2, 6, -4, 4, -8, 6, -7, 4, -4, -1, 6, -3, -10, -4, 2, 3, -4, -2, -7, 7, -2, 12, -3, -9, 2,
    3, -2, -5, -2, -2, -12, -3, 3, -3, 2, -5, -4, 1, 10, -1, 7, 1, 5, -11, -4, -7, -13, -3, 5, -2, 1, 8, -7, 7, -5, 2, -5,
    0, 9, 4, 2, 5, 6, 4, 4, 6, 1, -7, -9, -4, -7, 6, -6, -1, -6, -2, -2, -2, 2, 8, 3, -12, -5, 2, -3, 2, -3, -3, -2,
    -10, 13, 0, 6, -9, 6, -3, 0, 5, -8, 3, 0, -10, 2, -3, -5, 0, 8, 6, 4, 3, 0, -6, -1, -2, 1, -3, 4, -5, -2, -6, 5,
    1, -3, 1, 7, -1, 4, 9, -9, 1, 3, -3, 8, 0, 11, -2, 12, -9, -8, 12, -6, 3, 4, 0, 3, 1, 7, 3, 8, -2, 0, -7, 2,
    -3, 1, -7, -1, 6, -8, -1, -7, 4, -7, 3, -1, -3, 0, 2, -1, 5, -5, -6, 4, 7, -5, -3, -7, 6, -13, -2, 2, 2, 1, -6, -5,
    4, 7, 12, 2, 7, 6, -1, -5, 5, 4, 1, -5, 2, 0, 2, 0, 1, -2, 13, -7, 6, 3, 0, -1, -3, -3, -6, 0, -3, 2, -1, 2,
    0, 0, 4, 2, -4, -3, 10, 9, -1, -4, -5, 1, 5, 10, 0, -3, 2, 2, 5, -7, 6, -1, 3, 5, 0, 0, -4, -9, -2, 7, -5, 2,
    1, 3, -7, 2, -7, 2, -3, -5, -6, -7, 1, 5, -7, -5, -4, -7, 10, -7, -8, 1, -3, 4, 7, -3, -5, -4, 3, 4, 0, 2, 12, 7,
};

// image.ts sample(): bilinear, clamped.
double sample(const float* d, int w, int h, double x, double y) {
  const double xc = x < 0 ? 0 : x > w - 1.001 ? w - 1.001 : x;
  const double yc = y < 0 ? 0 : y > h - 1.001 ? h - 1.001 : y;
  const int x0 = static_cast<int>(xc);
  const int y0 = static_cast<int>(yc);
  const double ax = xc - x0;
  const double ay = yc - y0;
  const int i = y0 * w + x0;
  return (1 - ay) * ((1 - ax) * static_cast<double>(d[i]) + ax * static_cast<double>(d[i + 1])) +
         ay * ((1 - ax) * static_cast<double>(d[i + w]) + ax * static_cast<double>(d[i + w + 1]));
}

int popcount32(uint32_t v) {
  v = v - ((v >> 1) & 0x55555555u);
  v = (v & 0x33333333u) + ((v >> 2) & 0x33333333u);
  return static_cast<int>((((v + (v >> 4)) & 0x0f0f0f0fu) * 0x01010101u) >> 24);
}

double dot3(const double* a, const double* b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
double dist2(const double* a, const double* b) {
  const double d[3] = {a[0] - b[0], a[1] - b[1], a[2] - b[2]};
  return dot3(d, d);
}

// geometry.ts symEigen (cyclic Jacobi); returns the eigenvector of the largest eigenvalue of a symmetric 4×4.
void largest_eigvec4(const double* Ain, double* v) {
  double A[16], V[16] = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
  std::memcpy(A, Ain, sizeof A);
  const int n = 4;
  for (int sweep = 0; sweep < 60; sweep++) {
    double off = 0;
    for (int p = 0; p < n; p++)
      for (int q = p + 1; q < n; q++) off += A[p * n + q] * A[p * n + q];
    if (off < 1e-30) break;
    for (int p = 0; p < n; p++)
      for (int q = p + 1; q < n; q++) {
        const double apq = A[p * n + q];
        if (std::fabs(apq) < 1e-300) continue;
        const double theta = (A[q * n + q] - A[p * n + p]) / (2 * apq);
        const double sg = theta > 0 ? 1.0 : theta < 0 ? -1.0 : 1.0;
        const double t = sg / (std::fabs(theta) + std::sqrt(theta * theta + 1));
        const double c = 1 / std::sqrt(t * t + 1);
        const double s = t * c;
        for (int k = 0; k < n; k++) {
          const double akp = A[k * n + p], akq = A[k * n + q];
          A[k * n + p] = c * akp - s * akq;
          A[k * n + q] = s * akp + c * akq;
        }
        for (int k = 0; k < n; k++) {
          const double apk = A[p * n + k], aqk = A[q * n + k];
          A[p * n + k] = c * apk - s * aqk;
          A[q * n + k] = s * apk + c * aqk;
        }
        for (int k = 0; k < n; k++) {
          const double vkp = V[k * n + p], vkq = V[k * n + q];
          V[k * n + p] = c * vkp - s * vkq;
          V[k * n + q] = s * vkp + c * vkq;
        }
      }
  }
  int best = 0;
  for (int i = 1; i < n; i++)
    if (A[i * n + i] >= A[best * n + best]) best = i;
  for (int k = 0; k < n; k++) v[k] = V[k * n + best];
}

// geometry.ts absoluteOrientation (Horn): b ≈ R a + t for three point pairs.
void absolute_orientation(const double* a, const double* b, double* T) {
  double ca[3] = {0, 0, 0}, cb[3] = {0, 0, 0};
  for (int i = 0; i < 3; i++)
    for (int k = 0; k < 3; k++) {
      ca[k] += a[3 * i + k];
      cb[k] += b[3 * i + k];
    }
  for (int k = 0; k < 3; k++) {
    ca[k] /= 3;
    cb[k] /= 3;
  }
  double S[9] = {0};
  for (int i = 0; i < 3; i++) {
    const double p[3] = {a[3 * i] - ca[0], a[3 * i + 1] - ca[1], a[3 * i + 2] - ca[2]};
    const double q[3] = {b[3 * i] - cb[0], b[3 * i + 1] - cb[1], b[3 * i + 2] - cb[2]};
    for (int r = 0; r < 3; r++)
      for (int c = 0; c < 3; c++) S[r * 3 + c] += p[r] * q[c];
  }
  const double Sxx = S[0], Sxy = S[1], Sxz = S[2], Syx = S[3], Syy = S[4], Syz = S[5], Szx = S[6], Szy = S[7], Szz = S[8];
  const double N[16] = {Sxx + Syy + Szz, Syz - Szy, Szx - Sxz, Sxy - Syx,  //
                        Syz - Szy, Sxx - Syy - Szz, Sxy + Syx, Szx + Sxz,  //
                        Szx - Sxz, Sxy + Syx, -Sxx + Syy - Szz, Syz + Szy, //
                        Sxy - Syx, Szx + Sxz, Syz + Szy, -Sxx - Syy + Szz};
  double v[4];
  largest_eigvec4(N, v);
  const double w = v[0], x = v[1], y = v[2], z = v[3];
  const double R[9] = {1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
                       2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
                       2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)};
  std::memcpy(T, R, sizeof R);
  for (int r = 0; r < 3; r++) T[9 + r] = cb[r] - (R[r * 3] * ca[0] + R[r * 3 + 1] * ca[1] + R[r * 3 + 2] * ca[2]);
}

// pnp.ts realRoots for a quartic (Durand–Kerner, then Newton polish). Returns the count written to out (≤ 4).
int real_roots4(const double* coeffs, double* out) {
  double c[5];
  int n0 = 0, m = 5;
  double mx = 0;
  for (int i = 0; i < 5; i++) mx = std::fmax(mx, std::fabs(coeffs[i]));
  while (m - n0 > 1 && std::fabs(coeffs[n0]) < 1e-14 * mx) n0++;
  const int deg = m - n0 - 1;
  for (int i = 0; i <= deg; i++) c[i] = coeffs[n0 + i];
  if (deg < 1) return 0;
  if (deg == 1) {
    out[0] = -c[1] / c[0];
    return 1;
  }
  double a[5];
  for (int i = 0; i <= deg; i++) a[i] = c[i] / c[0];
  double re[4], im[4];
  double amax = 0;
  for (int i = 1; i <= deg; i++) amax = std::fmax(amax, std::fabs(a[i]));
  const double rr = 1 + amax;
  for (int i = 0; i < deg; i++) {
    const double ang = (2 * 3.141592653589793 * i) / deg + 0.4;
    re[i] = rr * 0.5 * std::cos(ang);
    im[i] = rr * 0.5 * std::sin(ang);
  }
  for (int it = 0; it < 200; it++) {
    double delta = 0;
    for (int i = 0; i < deg; i++) {
      double pr = 1, pi = 0;
      for (int k = 1; k <= deg; k++) {
        const double nr = pr * re[i] - pi * im[i] + a[k];
        pi = pr * im[i] + pi * re[i];
        pr = nr;
      }
      double dr = 1, di = 0;
      for (int j = 0; j < deg; j++) {
        if (j == i) continue;
        const double xr = re[i] - re[j], xi = im[i] - im[j];
        const double nr = dr * xr - di * xi;
        di = dr * xi + di * xr;
        dr = nr;
      }
      double den = dr * dr + di * di;
      if (den == 0) den = 1e-300;
      const double qr = (pr * dr + pi * di) / den;
      const double qi = (pi * dr - pr * di) / den;
      re[i] -= qr;
      im[i] -= qi;
      delta = std::fmax(delta, std::fabs(qr) + std::fabs(qi));
    }
    if (delta < 1e-14) break;
  }
  int k = 0;
  for (int i = 0; i < deg; i++) {
    if (std::fabs(im[i]) > 1e-6 * (1 + std::fabs(re[i]))) continue;
    double x = re[i];
    for (int s = 0; s < 5; s++) {
      double P = 0, D = 0;
      for (int j = 0; j <= deg; j++) P = P * x + a[j];
      for (int j = 0; j < deg; j++) D = D * x + a[j] * (deg - j);
      if (std::fabs(D) < 1e-300) break;
      x -= P / D;
    }
    out[k++] = x;
  }
  return k;
}

// pnp.ts p3p (Grunert): f unit bearings (CV camera), P map points; up to 4 cam_from_map solutions in T[12·k].
int p3p(const double* f, const double* P, double* T) {
  const double a2 = dist2(P + 3, P + 6), b2 = dist2(P, P + 6), c2 = dist2(P, P + 3);
  if (a2 < 1e-12 || b2 < 1e-12 || c2 < 1e-12) return 0;
  const double ca = dot3(f + 3, f + 6), cb = dot3(f, f + 6), cg = dot3(f, f + 3);
  const double amc = (a2 - c2) / b2, apc = (a2 + c2) / b2;
  const double A4 = (amc - 1) * (amc - 1) - ((4 * c2) / b2) * ca * ca;
  const double A3 = 4 * (amc * (1 - amc) * cb - (1 - apc) * ca * cg + 2 * (c2 / b2) * ca * ca * cb);
  const double A2 = 2 * (amc * amc - 1 + 2 * amc * amc * cb * cb + 2 * ((b2 - c2) / b2) * ca * ca - 4 * apc * ca * cb * cg +
                         2 * ((b2 - a2) / b2) * cg * cg);
  const double A1 = 4 * (-amc * (1 + amc) * cb + 2 * (a2 / b2) * cg * cg * cb - (1 - apc) * ca * cg);
  const double A0 = (1 + amc) * (1 + amc) - ((4 * a2) / b2) * cg * cg;
  const double coeffs[5] = {A4, A3, A2, A1, A0};
  double roots[4];
  const int nr = real_roots4(coeffs, roots);
  int ns = 0;
  for (int r = 0; r < nr; r++) {
    const double v = roots[r];
    if (!(v > 0)) continue;
    const double den = 2 * (cg - v * ca);
    if (std::fabs(den) < 1e-12) continue;
    const double u = ((-1 + amc) * v * v - 2 * amc * cb * v + 1 + amc) / den;
    if (!(u > 0)) continue;
    const double s1sq = b2 / (1 + v * v - 2 * v * cb);
    if (!(s1sq > 0)) continue;
    const double s1 = std::sqrt(s1sq);
    double Q[9];
    for (int k = 0; k < 3; k++) {
      Q[k] = f[k] * s1;
      Q[3 + k] = f[3 + k] * u * s1;
      Q[6 + k] = f[6 + k] * v * s1;
    }
    const double e = std::fabs(dist2(Q + 3, Q + 6) - a2) + std::fabs(dist2(Q, Q + 6) - b2) + std::fabs(dist2(Q, Q + 3) - c2);
    if (e > 1e-6 * (a2 + b2 + c2)) continue;
    absolute_orientation(P, Q, T + 12 * ns);
    ns++;
  }
  return ns;
}

}  // namespace

void blur121x2(const float* src, int w, int h, float* out, float* tmp) {
  float* a = out;
  float* b = tmp;
  std::memcpy(a, src, sizeof(float) * static_cast<size_t>(w) * h);
  for (int pass = 0; pass < 2; pass++) {
    for (int y = 0; y < h; y++) {
      const int r = y * w;
      b[r] = static_cast<float>((3.0 * a[r] + a[r + 1]) / 4);
      for (int x = 1; x < w - 1; x++) b[r + x] = static_cast<float>((static_cast<double>(a[r + x - 1]) + 2.0 * a[r + x] + a[r + x + 1]) / 4);
      b[r + w - 1] = static_cast<float>((static_cast<double>(a[r + w - 2]) + 3.0 * a[r + w - 1]) / 4);
    }
    // Vertical pass row by row (each output depends only on its column: same values as column by column, cache-friendly).
    for (int x = 0; x < w; x++) a[x] = static_cast<float>((3.0 * b[x] + b[w + x]) / 4);
    for (int y = 1; y < h - 1; y++) {
      const float* up = b + (y - 1) * w;
      const float* mid = b + y * w;
      const float* dn = b + (y + 1) * w;
      float* o = a + y * w;
      for (int x = 0; x < w; x++) o[x] = static_cast<float>((static_cast<double>(up[x]) + 2.0 * mid[x] + dn[x]) / 4);
    }
    for (int x = 0; x < w; x++)
      a[(h - 1) * w + x] = static_cast<float>((static_cast<double>(b[(h - 2) * w + x]) + 3.0 * b[(h - 1) * w + x]) / 4);
  }
}

bool can_describe(int w, int h, double x, double y) {
  return x >= kPatchRadius + 2 && y >= kPatchRadius + 2 && x < w - kPatchRadius - 2 && y < h - kPatchRadius - 2;
}

double orientation(const float* g, int w, double x, double y) {
  double m10 = 0, m01 = 0;
  const int R = kPatchRadius;
  const int xi = static_cast<int>(std::floor(x + 0.5));  // Math.round
  const int yi = static_cast<int>(std::floor(y + 0.5));
  for (int j = -R; j <= R; j++) {
    const int span = static_cast<int>(std::floor(std::sqrt(static_cast<double>(R * R - j * j))));
    const int row = (yi + j) * w;
    for (int i = -span; i <= span; i++) {
      const double v = g[row + xi + i];
      m10 += i * v;
      m01 += j * v;
    }
  }
  return std::atan2(m01, m10);
}

void describe(const float* g, int w, int h, double x, double y, uint32_t out[kDescWords]) {
  const double a = orientation(g, w, x, y);
  const double c = std::cos(a), s = std::sin(a);
  for (int k = 0; k < kDescWords; k++) out[k] = 0;
  for (int i = 0; i < 256; i++) {
    const double x1 = kPairs[4 * i], y1 = kPairs[4 * i + 1], x2 = kPairs[4 * i + 2], y2 = kPairs[4 * i + 3];
    const double v1 = sample(g, w, h, x + c * x1 - s * y1, y + s * x1 + c * y1);
    const double v2 = sample(g, w, h, x + c * x2 - s * y2, y + s * x2 + c * y2);
    if (v1 < v2) out[i >> 5] |= 1u << (i & 31);
  }
}

void describe_affine(const float* g, int w, int h, double x, double y, const double* A, uint32_t out[kDescWords]) {
  const double a = A[0], b = A[1], c = A[2], d = A[3];
  for (int k = 0; k < kDescWords; k++) out[k] = 0;
  for (int i = 0; i < 256; i++) {
    const double x1 = kPairs[4 * i], y1 = kPairs[4 * i + 1], x2 = kPairs[4 * i + 2], y2 = kPairs[4 * i + 3];
    const double v1 = sample(g, w, h, x + a * x1 + b * y1, y + c * x1 + d * y1);
    const double v2 = sample(g, w, h, x + a * x2 + b * y2, y + c * x2 + d * y2);
    if (v1 < v2) out[i >> 5] |= 1u << (i & 31);
  }
}

int affine_distance(const float* g, int w, int h, double x, double y, const double* A, const uint32_t* ref, int bound) {
  const double a = A[0], b = A[1], c = A[2], d = A[3];
  int dist = 0;
  for (int k = 0; k < kDescWords; k++) {
    uint32_t word = 0;
    for (int j = 0; j < 32; j++) {
      const int i = 32 * k + j;
      const double x1 = kPairs[4 * i], y1 = kPairs[4 * i + 1], x2 = kPairs[4 * i + 2], y2 = kPairs[4 * i + 3];
      const double v1 = sample(g, w, h, x + a * x1 + b * y1, y + c * x1 + d * y1);
      const double v2 = sample(g, w, h, x + a * x2 + b * y2, y + c * x2 + d * y2);
      if (v1 < v2) word |= 1u << j;
    }
    dist += popcount32(word ^ ref[k]);
    if (dist > bound) return dist;
  }
  return dist;
}

bool can_describe_affine(int w, int h, double x, double y, const double* A) {
  const double r = kPatchRadius - 2;
  const double ex = r * (std::fabs(A[0]) + std::fabs(A[1])) + 1;
  const double ey = r * (std::fabs(A[2]) + std::fabs(A[3])) + 1;
  return x - ex >= 0 && y - ey >= 0 && x + ex < w - 1 && y + ey < h - 1;
}

int hamming(const uint32_t* a, const uint32_t* b) {
  int d = 0;
  for (int k = 0; k < kDescWords; k++) d += popcount32(a[k] ^ b[k]);
  return d;
}

uint32_t match_descriptors(const uint32_t* query, uint32_t nq, const uint32_t* train, uint32_t nt, int max_dist, double ratio,
                           int32_t* scratch, DescMatch* out) {
  int32_t* bestT = scratch;
  int32_t* bestD = bestT + nq;
  int32_t* second = bestD + nq;
  int32_t* bestQforT = second + nq;
  int32_t* bestDforT = bestQforT + nt;
  for (uint32_t i = 0; i < nq; i++) {
    bestT[i] = -1;
    bestD[i] = second[i] = 1 << 30;
  }
  for (uint32_t j = 0; j < nt; j++) {
    bestQforT[j] = -1;
    bestDforT[j] = 1 << 30;
  }
  for (uint32_t i = 0; i < nq; i++)
    for (uint32_t j = 0; j < nt; j++) {
      const int d = hamming(query + kDescWords * i, train + kDescWords * j);
      if (d < bestD[i]) {
        second[i] = bestD[i];
        bestD[i] = d;
        bestT[i] = static_cast<int32_t>(j);
      } else if (d < second[i]) {
        second[i] = d;
      }
      if (d < bestDforT[j]) {
        bestDforT[j] = d;
        bestQforT[j] = static_cast<int32_t>(i);
      }
    }
  uint32_t n = 0;
  for (uint32_t i = 0; i < nq; i++) {
    const int32_t j = bestT[i];
    if (j < 0 || bestD[i] > max_dist || bestD[i] >= ratio * second[i] || bestQforT[j] != static_cast<int32_t>(i)) continue;
    out[n++] = DescMatch{static_cast<int32_t>(i), j, bestD[i]};
  }
  return n;
}

double Rng::next() {
  a = a + 0x6d2b79f5u;
  uint32_t t = a;
  t = (t ^ (t >> 15)) * (t | 1u);
  t ^= t + (t ^ (t >> 7)) * (t | 61u);
  return static_cast<double>(t ^ (t >> 14)) / 4294967296.0;
}

bool alternative_pose(const double* K, uint32_t n, const double* X, const double* p, const double* T, double range, Rng& rng,
                      double* out, double* bearings) {
  if (n < 4) return false;
  for (uint32_t i = 0; i < n; i++) {
    double b[3] = {(p[2 * i] - K[2]) / K[0], (p[2 * i + 1] - K[3]) / K[1], 1};
    const double l = std::sqrt(dot3(b, b));
    for (int k = 0; k < 3; k++) bearings[3 * i + k] = b[k] / l;
  }
  auto center = [](const double* H, double* c) {
    for (int k = 0; k < 3; k++) c[k] = -(H[k] * H[9] + H[3 + k] * H[10] + H[6 + k] * H[11]);
  };
  double c0[3];
  center(T, c0);
  uint32_t best = 0;
  for (int it = 0; it < 150; it++) {
    const uint32_t i0 = static_cast<uint32_t>(std::floor(rng.next() * n));
    const uint32_t i1 = static_cast<uint32_t>(std::floor(rng.next() * n));
    const uint32_t i2 = static_cast<uint32_t>(std::floor(rng.next() * n));
    if (i0 == i1 || i1 == i2 || i0 == i2) continue;
    double f[9], P[9], sols[48];
    for (int k = 0; k < 3; k++) {
      f[k] = bearings[3 * i0 + k];
      f[3 + k] = bearings[3 * i1 + k];
      f[6 + k] = bearings[3 * i2 + k];
      P[k] = X[3 * i0 + k];
      P[3 + k] = X[3 * i1 + k];
      P[6 + k] = X[3 * i2 + k];
    }
    const int ns = p3p(f, P, sols);
    for (int s = 0; s < ns; s++) {
      const double* H = sols + 12 * s;
      double c1[3];
      center(H, c1);
      double tr = 0;
      for (int k = 0; k < 9; k++) tr += H[k] * T[k];
      const double angle = std::acos(std::fmax(-1.0, std::fmin(1.0, (tr - 1) / 2)));
      if (std::sqrt(dist2(c0, c1)) < 0.08 * range && angle < 0.1) continue;
      uint32_t count = 0;
      for (uint32_t i = 0; i < n; i++) {
        const double* Xi = X + 3 * i;
        const double x = H[0] * Xi[0] + H[1] * Xi[1] + H[2] * Xi[2] + H[9];
        const double y = H[3] * Xi[0] + H[4] * Xi[1] + H[5] * Xi[2] + H[10];
        const double z = H[6] * Xi[0] + H[7] * Xi[1] + H[8] * Xi[2] + H[11];
        if (z < 1e-3) continue;
        const double ex = (K[0] * x) / z + K[2] - p[2 * i], ey = (K[1] * y) / z + K[3] - p[2 * i + 1];
        if (ex * ex + ey * ey <= 16) count++;
      }
      if (count > best) {
        best = count;
        std::memcpy(out, H, 12 * sizeof(double));
      }
    }
  }
  return best > 0 && best >= 0.6 * n;
}

bool ransac_pnp(const double* K, uint32_t n, const double* X, const double* p, const double* w, double threshold_px,
                uint32_t max_iterations, uint32_t min_inliers, Rng& rng, double* T, double* stats, uint8_t* inl,
                double* depths, double* bearings) {
  if (n < (min_inliers > 4 ? min_inliers : 4)) return false;
  for (uint32_t i = 0; i < n; i++) {
    double b[3] = {(p[2 * i] - K[2]) / K[0], (p[2 * i + 1] - K[3]) / K[1], 1};
    const double l = std::sqrt(dot3(b, b));
    for (int k = 0; k < 3; k++) bearings[3 * i + k] = b[k] / l;
  }
  const double thr2 = threshold_px * threshold_px;
  auto count = [&](const double* H) {
    uint32_t k = 0;
    for (uint32_t i = 0; i < n; i++) {
      const double* Xi = X + 3 * i;
      const double x = H[0] * Xi[0] + H[1] * Xi[1] + H[2] * Xi[2] + H[9];
      const double y = H[3] * Xi[0] + H[4] * Xi[1] + H[5] * Xi[2] + H[10];
      const double z = H[6] * Xi[0] + H[7] * Xi[1] + H[8] * Xi[2] + H[11];
      if (z < 1e-3) continue;
      const double ex = (K[0] * x) / z + K[2] - p[2 * i];
      const double ey = (K[1] * y) / z + K[3] - p[2 * i + 1];
      if (ex * ex + ey * ey <= thr2) k++;
    }
    return k;
  };
  double best[12];
  uint32_t best_count = 0;
  double max_it = max_iterations;
  const double conf = 0.995;
  for (uint32_t it = 0; it < max_it; it++) {
    const uint32_t i0 = static_cast<uint32_t>(std::floor(rng.next() * n));
    const uint32_t i1 = static_cast<uint32_t>(std::floor(rng.next() * n));
    const uint32_t i2 = static_cast<uint32_t>(std::floor(rng.next() * n));
    if (i1 == i0 || i2 == i0 || i2 == i1) continue;
    double f[9], P[9], sols[48];
    for (int k = 0; k < 3; k++) {
      f[k] = bearings[3 * i0 + k];
      f[3 + k] = bearings[3 * i1 + k];
      f[6 + k] = bearings[3 * i2 + k];
      P[k] = X[3 * i0 + k];
      P[3 + k] = X[3 * i1 + k];
      P[6 + k] = X[3 * i2 + k];
    }
    const int ns = p3p(f, P, sols);
    for (int s = 0; s < ns; s++) {
      const uint32_t k = count(sols + 12 * s);
      if (k > best_count) {
        best_count = k;
        std::memcpy(best, sols + 12 * s, sizeof best);
        const double wr = static_cast<double>(k) / n;
        const double pr = 1 - wr * wr * wr;
        if (pr <= 1e-12) max_it = 0;
        else max_it = std::fmin(max_it, std::ceil(std::log(1 - conf) / std::log(pr)));
      }
    }
  }
  if (best_count < min_inliers || best_count == 0) return false;
  double H[36];
  const double opts[3] = {10, threshold_px / 2, threshold_px};
  if (pnp_refine(K, n, X, p, w, best, opts, T, inl, H, stats, depths) != AR_OK) return false;
  for (int i = 0; i < 12; i++)
    if (!std::isfinite(T[i])) return false;
  return stats[0] >= min_inliers;
}

}  // namespace ar_map_internal
