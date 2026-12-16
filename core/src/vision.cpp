// Per-frame image kernels of visual tracking (see ar_map/vision.h). Port of
// prototypes/visual-tracking/src/klt.ts, src/features.ts (detector) and
// src/pnp.ts (refinePose). Every expression keeps the TypeScript operand order,
// images are read as float and promoted to double before any arithmetic (as JS
// does), and Math.hypot, Math.sin, Math.cos are reproduced (jsHypot, jsSin,
// jsCos), so the results are the same numbers as the TypeScript, not just close.
#include "ar_map/vision.h"

#include "vision_internal.h"

#include <algorithm>
#include <initializer_list>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <limits>

namespace {

constexpr double kInf = std::numeric_limits<double>::infinity();

// ECMAScript engines (V8 math.tq MathHypot): normalise by the largest |x|,
// Kahan-sum the squares, sqrt, rescale. libm hypot rounds differently.
double jsHypot(const double* v, int n) {
  double mx = 0;
  bool nan = false;
  double a[3];
  for (int i = 0; i < n; i++) {
    if (std::isnan(v[i])) {
      nan = true;
      a[i] = 0;
    } else {
      a[i] = std::fabs(v[i]);
      if (a[i] > mx) mx = a[i];
    }
  }
  if (mx == kInf) return kInf;
  if (nan) return std::numeric_limits<double>::quiet_NaN();
  if (mx == 0) return 0;
  double sum = 0, comp = 0;
  for (int i = 0; i < n; i++) {
    const double q = a[i] / mx;
    const double s = q * q - comp;
    const double pre = sum + s;
    comp = (pre - sum) - s;
    sum = pre;
  }
  return std::sqrt(sum) * mx;
}
inline double hypot2(double x, double y) {
  const double v[2] = {x, y};
  return jsHypot(v, 2);
}
inline double hypot3(double x, double y, double z) {
  const double v[3] = {x, y, z};
  return jsHypot(v, 3);
}

// sin/cos as ECMAScript engines compute them (V8 src/base/ieee754.cc, from fdlibm):
// for |x| ≤ π/4 the fdlibm kernels below, bit for bit (checked against Node on 2·10⁶
// arguments). musl's kernels (FreeBSD) round differently in the last bit. Larger
// arguments (a Gauss–Newton rotation step over 45°, practically never) use libm.
inline uint32_t highWord(double x) {
  uint64_t b;
  std::memcpy(&b, &x, sizeof b);
  return static_cast<uint32_t>(b >> 32);
}
double jsCos(double x) {
  const uint32_t ix = highWord(x) & 0x7fffffffu;
  if (ix > 0x3fe921fbu) return std::cos(x);
  if (ix < 0x3e400000u && static_cast<int>(x) == 0) return 1.0;
  const double C1 = 4.16666666666666019037e-02, C2 = -1.38888888888741095749e-03, C3 = 2.48015872894767294178e-05,
               C4 = -2.75573143513906633035e-07, C5 = 2.08757232129817482790e-09, C6 = -1.13596475577881948265e-11;
  const double z = x * x;
  const double r = z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * C6)))));
  const double y = 0.0;
  if (ix < 0x3fd33333u) return 1.0 - (0.5 * z - (z * r - x * y));
  double qx;
  if (ix > 0x3fe90000u) {
    qx = 0.28125;
  } else {
    const uint64_t b = static_cast<uint64_t>(ix - 0x00200000u) << 32;
    std::memcpy(&qx, &b, sizeof qx);
  }
  const double iz = 0.5 * z - qx;
  const double a = 1.0 - qx;
  return a - (iz - (z * r - x * y));
}
double jsSin(double x) {
  const uint32_t ix = highWord(x) & 0x7fffffffu;
  if (ix > 0x3fe921fbu) return std::sin(x);
  if (ix < 0x3e400000u && static_cast<int>(x) == 0) return x;
  const double S1 = -1.66666666666666324348e-01, S2 = 8.33333333332248946124e-03, S3 = -1.98412698298579493134e-04,
               S4 = 2.75573137070700676789e-06, S5 = -2.50507602534068634195e-08, S6 = 1.58969099521155010221e-10;
  const double z = x * x;
  const double v = z * x;
  const double r = S2 + z * (S3 + z * (S4 + z * (S5 + z * S6)));
  return x + v * (S1 + z * r);
}

struct Img {
  const float* d;
  int w, h;
};

// src/image.ts sample(): bilinear, clamped.
inline double sample(const Img& g, double x, double y) {
  const int w = g.w;
  const double xc = x < 0 ? 0 : x > w - 1.001 ? w - 1.001 : x;
  const double yc = y < 0 ? 0 : y > g.h - 1.001 ? g.h - 1.001 : y;
  const int x0 = static_cast<int>(xc);
  const int y0 = static_cast<int>(yc);
  const double ax = xc - x0;
  const double ay = yc - y0;
  const int i = y0 * w + x0;
  const float* d = g.d;
  return (1 - ay) * ((1 - ax) * static_cast<double>(d[i]) + ax * static_cast<double>(d[i + 1])) +
         ay * ((1 - ax) * static_cast<double>(d[i + w]) + ax * static_cast<double>(d[i + w + 1]));
}

// sample() split per axis: the clamp, the integer cell and the weights depend only on x (or only on y), so on a
// patch sampled at a grid of coordinates they are worked out once per column and once per row. The arithmetic of
// each sample is that of sample() term for term, so results are bit-identical.
struct Ax {
  int i;
  double a, b;  // fraction and 1 − fraction
};

inline Ax axis(double x, int n) {
  const double xc = x < 0 ? 0 : x > n - 1.001 ? n - 1.001 : x;
  const int i = static_cast<int>(xc);
  const double a = xc - i;
  return {i, a, 1 - a};
}

inline double sample2(const Img& g, const Ax& X, const Ax& Y) {
  const int i = Y.i * g.w + X.i;
  const float* d = g.d;
  const int w = g.w;
  return Y.b * (X.b * static_cast<double>(d[i]) + X.a * static_cast<double>(d[i + 1])) +
         Y.a * (X.b * static_cast<double>(d[i + w]) + X.a * static_cast<double>(d[i + w + 1]));
}

constexpr int kMaxAxisR = 31;  // patches up to 63×63 take the per-axis path

bool readPyramid(const float* data, const int32_t* dims, uint32_t levels, Img* out) {
  if (!data || !dims || levels < 1 || levels > 16) return false;
  size_t off = 0;
  for (uint32_t l = 0; l < levels; l++) {
    const int w = dims[2 * l], h = dims[2 * l + 1];
    if (w < 2 || h < 2 || w > 16384 || h > 16384) return false;
    out[l] = {data + off, w, h};
    off += static_cast<size_t>(w) * h;
  }
  return true;
}

struct KltOpt {
  int r;
  int iters;
  double maxResidual, maxFb, minEigen;
};

struct KltRes {
  double x, y, residual;
  bool ok;
};

// src/klt.ts trackPoint().
KltRes trackPoint(const Img* prev, const Img* next, int levels, double px, double py, double gx, double gy, const KltOpt& o,
                  double* buf) {
  const int r = o.r;
  const int n = (2 * r + 1) * (2 * r + 1);
  const double sc = std::ldexp(1.0, levels - 1);
  double dx = (gx - px) / sc;
  double dy = (gy - py) / sc;
  double bias = 0;
  double residual = kInf;
  const KltRes fail = {gx, gy, kInf, false};
  for (int L = levels - 1; L >= 0; L--) {
    const Img& P = prev[L];
    const Img& N = next[L];
    const double s = std::ldexp(1.0, L);
    const double cx = px / s;
    const double cy = py / s;
    if (cx - r - 1 < 0 || cy - r - 1 < 0 || cx + r + 1 > P.w - 1 || cy + r + 1 > P.h - 1) {
      if (L == 0) return fail;
      dx *= 2;
      dy *= 2;
      continue;
    }
    double hxx = 0, hxy = 0, hyy = 0, hx1 = 0, hy1 = 0;
    int k = 0;
    const bool fast = r <= kMaxAxisR;
    Ax X0[2 * kMaxAxisR + 1], Xp[2 * kMaxAxisR + 1], Xm[2 * kMaxAxisR + 1];
    Ax Y0[2 * kMaxAxisR + 1], Yp[2 * kMaxAxisR + 1], Ym[2 * kMaxAxisR + 1];
    if (fast)
      for (int q = -r; q <= r; q++) {
        const double x = cx + q, y = cy + q;
        X0[q + r] = axis(x, P.w), Xp[q + r] = axis(x + 1, P.w), Xm[q + r] = axis(x - 1, P.w);
        Y0[q + r] = axis(y, P.h), Yp[q + r] = axis(y + 1, P.h), Ym[q + r] = axis(y - 1, P.h);
      }
    for (int j = -r; j <= r; j++) {
      for (int i = -r; i <= r; i++) {
        double t, tx, ty;
        if (fast) {
          const Ax &x0 = X0[i + r], &y0 = Y0[j + r];
          t = sample2(P, x0, y0);
          tx = 0.5 * (sample2(P, Xp[i + r], y0) - sample2(P, Xm[i + r], y0));
          ty = 0.5 * (sample2(P, x0, Yp[j + r]) - sample2(P, x0, Ym[j + r]));
        } else {
          const double x = cx + i;
          const double y = cy + j;
          t = sample(P, x, y);
          tx = 0.5 * (sample(P, x + 1, y) - sample(P, x - 1, y));
          ty = 0.5 * (sample(P, x, y + 1) - sample(P, x, y - 1));
        }
        buf[k] = t;
        buf[n + k] = tx;
        buf[2 * n + k] = ty;
        hxx += tx * tx;
        hxy += tx * ty;
        hyy += ty * ty;
        hx1 += tx;
        hy1 += ty;
        k++;
      }
    }
    const double minEig = 0.5 * (hxx + hyy) - std::sqrt(0.25 * ((hxx - hyy) * (hxx - hyy)) + hxy * hxy);
    if (minEig / n < o.minEigen) {
      if (L == 0) return fail;
      dx *= 2;
      dy *= 2;
      continue;
    }
    const double a = hxx, b = hxy, c = hx1, d = hyy, e = hy1, f = n;
    const double A = d * f - e * e;
    const double B = -(b * f - c * e);
    const double C = b * e - c * d;
    const double det = a * A + b * B + c * C;
    if (std::fabs(det) < 1e-9) return fail;
    const double D = a * f - c * c;
    const double E = -(a * e - b * c);
    const double F = a * d - b * b;
    const double inv[9] = {A / det, B / det, C / det, B / det, D / det, E / det, C / det, E / det, F / det};
    for (int it = 0; it < o.iters; it++) {
      double sx = 0, sy = 0, s1 = 0, sa = 0;
      k = 0;
      const double ox = cx + dx;
      const double oy = cy + dy;
      if (ox - r < 0 || oy - r < 0 || ox + r > N.w - 1.001 || oy + r > N.h - 1.001) return fail;
      Ax XN[2 * kMaxAxisR + 1], YN[2 * kMaxAxisR + 1];
      if (fast)
        for (int q = -r; q <= r; q++) XN[q + r] = axis(ox + q, N.w), YN[q + r] = axis(oy + q, N.h);
      for (int j = -r; j <= r; j++) {
        for (int i = -r; i <= r; i++) {
          const double res = (fast ? sample2(N, XN[i + r], YN[j + r]) : sample(N, ox + i, oy + j)) - buf[k] - bias;
          sx += buf[n + k] * res;
          sy += buf[2 * n + k] * res;
          s1 += res;
          sa += std::fabs(res);
          k++;
        }
      }
      const double ux = inv[0] * sx + inv[1] * sy + inv[2] * s1;
      const double uy = inv[3] * sx + inv[4] * sy + inv[5] * s1;
      const double ub = inv[6] * sx + inv[7] * sy + inv[8] * s1;
      dx -= ux;
      dy -= uy;
      bias += ub;
      residual = sa / n;
      if (ux * ux + uy * uy < 1e-4) break;
    }
    if (L > 0) {
      dx *= 2;
      dy *= 2;
    }
  }
  const double x = px + dx;
  const double y = py + dy;
  const bool ok = std::isfinite(x) && std::isfinite(y) && residual <= o.maxResidual;
  return {x, y, residual, ok};
}

// ------------------------------------------------------------------ affine template

inline int tplN(int r) { return (2 * r + 1) * (2 * r + 1); }
// Record: [ok, bias, A(4), Hinv(49), T(n), SD(7n)]
constexpr int kOk = 0, kBias = 1, kA = 2, kHinv = 6, kT = 55;

// src/klt.ts invertSPD (Gauss–Jordan with partial pivoting).
bool invertGJ(const double* M, int n, double* inv) {
  double a[49];
  std::memcpy(a, M, sizeof(double) * n * n);
  for (int i = 0; i < n * n; i++) inv[i] = 0;
  for (int i = 0; i < n; i++) inv[i * n + i] = 1;
  for (int col = 0; col < n; col++) {
    int piv = col;
    for (int r = col + 1; r < n; r++)
      if (std::fabs(a[r * n + col]) > std::fabs(a[piv * n + col])) piv = r;
    const double pv = a[piv * n + col];
    if (std::fabs(pv) < 1e-9) return false;
    if (piv != col) {
      for (int k = 0; k < n; k++) {
        std::swap(a[col * n + k], a[piv * n + k]);
        std::swap(inv[col * n + k], inv[piv * n + k]);
      }
    }
    for (int k = 0; k < n; k++) {
      a[col * n + k] = a[col * n + k] / pv;
      inv[col * n + k] = inv[col * n + k] / pv;
    }
    for (int r = 0; r < n; r++) {
      if (r == col) continue;
      const double f = a[r * n + col];
      if (f == 0) continue;
      for (int k = 0; k < n; k++) {
        a[r * n + k] = a[r * n + k] - f * a[col * n + k];
        inv[r * n + k] = inv[r * n + k] - f * inv[col * n + k];
      }
    }
  }
  return true;
}

void tplInit(const Img& g, double x, double y, int r, double* rec) {
  const int n = tplN(r);
  double* T = rec + kT;
  double* SD = rec + kT + n;
  double H[49] = {0};
  int k = 0;
  for (int j = -r; j <= r; j++) {
    for (int i = -r; i <= r; i++) {
      const double t = sample(g, x + i, y + j);
      const double tx = 0.5 * (sample(g, x + i + 1, y + j) - sample(g, x + i - 1, y + j));
      const double ty = 0.5 * (sample(g, x + i, y + j + 1) - sample(g, x + i, y + j - 1));
      T[k] = t;
      const double sd[7] = {tx * i, tx * j, ty * i, ty * j, tx, ty, 1};
      for (int a = 0; a < 7; a++) {
        SD[7 * k + a] = sd[a];
        for (int b = a; b < 7; b++) H[a * 7 + b] = H[a * 7 + b] + sd[a] * sd[b];
      }
      k++;
    }
  }
  for (int a = 0; a < 7; a++)
    for (int b = 0; b < a; b++) H[a * 7 + b] = H[b * 7 + a];
  double* Hinv = rec + kHinv;
  if (!invertGJ(H, 7, Hinv)) std::memset(Hinv, 0, sizeof(double) * 49);
  bool any = false;
  for (int q = 0; q < 49; q++)
    if (Hinv[q] != 0) any = true;
  rec[kOk] = any ? 1 : 0;
  rec[kBias] = 0;
  rec[kA] = 1;
  rec[kA + 1] = 0;
  rec[kA + 2] = 0;
  rec[kA + 3] = 1;
}

// AffineTemplate.align(); returns false for null.
bool tplAlign(const Img& g, double x, double y, int r, double* rec, double maxResidual, int iterations, double* out) {
  if (rec[kOk] == 0) return false;
  const int n = tplN(r);
  const double* T = rec + kT;
  const double* SD = rec + kT + n;
  const double* Hinv = rec + kHinv;
  double a = rec[kA], b = rec[kA + 1], c = rec[kA + 2], d = rec[kA + 3];
  double cx = x, cy = y;
  double residual = kInf;
  double v[7];
  for (int it = 0; it < iterations; it++) {
    for (double& q : v) q = 0;
    double sa = 0;
    int k = 0;
    const double ext = r * (std::fabs(a) + std::fabs(b) + std::fabs(c) + std::fabs(d));
    if (cx - ext < 0 || cy - ext < 0 || cx + ext > g.w - 1.001 || cy + ext > g.h - 1.001) return false;
    // Well inside the image the clamp in sample() never fires (rounding moves a coordinate by far less than the
    // margin), so it is skipped there: same values.
    const bool inside = cx - ext > 1e-6 && cy - ext > 1e-6 && cx + ext < g.w - 1.001 - 1e-6 && cy + ext < g.h - 1.001 - 1e-6;
    const double bias = rec[kBias];
    for (int j = -r; j <= r; j++) {
      for (int i = -r; i <= r; i++) {
        double sv;
        const double sx = cx + a * i + b * j, sy = cy + c * i + d * j;
        if (inside) {
          const int x0 = static_cast<int>(sx), y0 = static_cast<int>(sy);
          const double ax = sx - x0, ay = sy - y0;
          const int q = y0 * g.w + x0;
          const float* dd = g.d;
          sv = (1 - ay) * ((1 - ax) * static_cast<double>(dd[q]) + ax * static_cast<double>(dd[q + 1])) +
               ay * ((1 - ax) * static_cast<double>(dd[q + g.w]) + ax * static_cast<double>(dd[q + g.w + 1]));
        } else {
          sv = sample(g, sx, sy);
        }
        const double e = sv - T[k] - bias;
        sa += std::fabs(e);
        for (int q = 0; q < 7; q++) v[q] = v[q] + SD[7 * k + q] * e;
        k++;
      }
    }
    residual = sa / n;
    double D[7];
    for (int p = 0; p < 7; p++) {
      double s = 0;
      for (int q = 0; q < 7; q++) s += Hinv[p * 7 + q] * v[q];
      D[p] = s;
    }
    const double da = 1 + D[0], db = D[1], dc = D[2], dd = 1 + D[3];
    const double det = da * dd - db * dc;
    if (std::fabs(det) < 1e-6) return false;
    const double ia = dd / det, ib = -db / det, ic = -dc / det, id = da / det;
    const double na = a * ia + b * ic;
    const double nb = a * ib + b * id;
    const double nc = c * ia + d * ic;
    const double nd = c * ib + d * id;
    cx -= na * D[4] + nb * D[5];
    cy -= nc * D[4] + nd * D[5];
    a = na;
    b = nb;
    c = nc;
    d = nd;
    rec[kBias] += D[6];
    if (D[4] * D[4] + D[5] * D[5] < 1e-6 && std::fabs(D[0]) + std::fabs(D[1]) + std::fabs(D[2]) + std::fabs(D[3]) < 1e-4) break;
  }
  const double detA = a * d - b * c;
  if (!(detA > 0.55 && detA < 1.8) || residual > maxResidual) return false;
  rec[kA] = a;
  rec[kA + 1] = b;
  rec[kA + 2] = c;
  rec[kA + 3] = d;
  out[0] = cx;
  out[1] = cy;
  out[2] = residual;
  return true;
}

// ------------------------------------------------------------------ geometry (as src/geometry.ts)

inline void mmul(const double* A, const double* B, double* C) {
  for (int r = 0; r < 3; r++)
    for (int c = 0; c < 3; c++) C[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c];
}
inline void mvec(const double* A, const double* v, double* o) {
  o[0] = A[0] * v[0] + A[1] * v[1] + A[2] * v[2];
  o[1] = A[3] * v[0] + A[4] * v[1] + A[5] * v[2];
  o[2] = A[6] * v[0] + A[7] * v[1] + A[8] * v[2];
}
inline double vnorm(const double* a) { return hypot3(a[0], a[1], a[2]); }

void expSO3(const double* w, double* R) {
  const double th = vnorm(w);
  if (th < 1e-10) {
    const double r[9] = {1, -w[2], w[1], w[2], 1, -w[0], -w[1], w[0], 1};
    std::memcpy(R, r, sizeof r);
    return;
  }
  const double x = w[0] * (1 / th), y = w[1] * (1 / th), z = w[2] * (1 / th);
  const double c = jsCos(th), s = jsSin(th), v = 1 - c;
  const double r[9] = {c + x * x * v, x * y * v - z * s, x * z * v + y * s,
                       y * x * v + z * s, c + y * y * v, y * z * v - x * s,
                       z * x * v - y * s, z * y * v + x * s, c + z * z * v};
  std::memcpy(R, r, sizeof r);
}

void orthonormalize(const double* R, double* O) {
  double r0[3] = {R[0], R[1], R[2]};
  double n = 1 / vnorm(r0);
  for (double& v : r0) v *= n;
  const double d = r0[0] * R[3] + r0[1] * R[4] + r0[2] * R[5];
  double r1[3] = {R[3] - r0[0] * d, R[4] - r0[1] * d, R[5] - r0[2] * d};
  n = 1 / vnorm(r1);
  for (double& v : r1) v *= n;
  O[0] = r0[0]; O[1] = r0[1]; O[2] = r0[2];
  O[3] = r1[0]; O[4] = r1[1]; O[5] = r1[2];
  O[6] = r0[1] * r1[2] - r0[2] * r1[1];
  O[7] = r0[2] * r1[0] - r0[0] * r1[2];
  O[8] = r0[0] * r1[1] - r0[1] * r1[0];
}

bool solveSPD6(const double* A, const double* b, double* x) {
  constexpr int n = 6;
  double L[36] = {0}, y[6];
  for (int i = 0; i < n; i++)
    for (int j = 0; j <= i; j++) {
      double s = A[i * n + j];
      for (int k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k];
      if (i == j) {
        if (!(s > 0)) return false;
        L[i * n + i] = std::sqrt(s);
      } else
        L[i * n + j] = s / L[j * n + j];
    }
  for (int i = 0; i < n; i++) {
    double s = b[i];
    for (int k = 0; k < i; k++) s -= L[i * n + k] * y[k];
    y[i] = s / L[i * n + i];
  }
  for (int i = n - 1; i >= 0; i--) {
    double s = y[i];
    for (int k = i + 1; k < n; k++) s -= L[k * n + i] * x[k];
    x[i] = s / L[i * n + i];
  }
  return true;
}

// Smallest eigenvalue of a symmetric 6×6 (geometry.ts symEigen, cyclic Jacobi).
double minEigen6(const double* Ain) {
  constexpr int n = 6;
  double A[36];
  std::memcpy(A, Ain, sizeof A);
  for (int sweep = 0; sweep < 60; sweep++) {
    double off = 0;
    for (int p = 0; p < n; p++)
      for (int q = p + 1; q < n; q++) off += A[p * n + q] * A[p * n + q];
    if (off < 1e-30) break;
    for (int p = 0; p < n; p++) {
      for (int q = p + 1; q < n; q++) {
        const double apq = A[p * n + q];
        if (std::fabs(apq) < 1e-300) continue;
        const double app = A[p * n + p];
        const double aqq = A[q * n + q];
        const double theta = (aqq - app) / (2 * apq);
        const double sg = theta > 0 ? 1 : theta < 0 ? -1 : 1;  // Math.sign(theta || 1)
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
      }
    }
  }
  double mn = A[0];
  for (int i = 1; i < n; i++)
    if (A[i * n + i] < mn) mn = A[i * n + i];
  return mn;
}

struct Pnp {
  const double* K;
  int n;
  const double* X;
  const double* p;
  const double* wt;
};

// pnp.ts residual(): false for points behind the camera.
inline bool residual(const Pnp& P, const double* T, int i, double& ex, double& ey, double* x) {
  double m[3];
  mvec(T, P.X + 3 * i, m);
  x[0] = m[0] + T[9];
  x[1] = m[1] + T[10];
  x[2] = m[2] + T[11];
  if (x[2] < 1e-3) return false;
  ex = (P.K[0] * x[0]) / x[2] + P.K[2] - P.p[2 * i];
  ey = (P.K[1] * x[1]) / x[2] + P.K[3] - P.p[2 * i + 1];
  return true;
}

void accumulate(const Pnp& P, const double* T, double gate, double huber, double* H, double* g) {
  for (int i = 0; i < 36; i++) H[i] = 0;
  for (int i = 0; i < 6; i++) g[i] = 0;
  const double fx = P.K[0], fy = P.K[1];
  for (int c = 0; c < P.n; c++) {
    double ex, ey, x[3];
    if (!residual(P, T, c, ex, ey, x)) continue;
    const double e = hypot2(ex, ey);
    if (e > gate) continue;
    const double w = P.wt[c] * (e <= huber ? 1 : huber / e);
    const double iz = 1 / x[2];
    const double fxz = fx * iz;
    const double fyz = fy * iz;
    const double du[3] = {fxz, 0, -fxz * x[0] * iz};
    const double dv[3] = {0, fyz, -fyz * x[1] * iz};
    const double Ju[6] = {du[1] * -x[2] + du[2] * x[1], du[0] * x[2] + du[2] * -x[0], du[0] * -x[1] + du[1] * x[0], du[0], du[1], du[2]};
    const double Jv[6] = {dv[1] * -x[2] + dv[2] * x[1], dv[0] * x[2] + dv[2] * -x[0], dv[0] * -x[1] + dv[1] * x[0], dv[0], dv[1], dv[2]};
    for (int i = 0; i < 6; i++) {
      g[i] = g[i] + w * (Ju[i] * ex + Jv[i] * ey);
      for (int j = i; j < 6; j++) H[i * 6 + j] = H[i * 6 + j] + w * (Ju[i] * Ju[j] + Jv[i] * Jv[j]);
    }
  }
  for (int i = 0; i < 6; i++)
    for (int j = 0; j < i; j++) H[i * 6 + j] = H[j * 6 + i];
}

}  // namespace

namespace ar_map_internal {

ar_status pnp_refine(const double* K, uint32_t n, const double* X, const double* p, const double* wt, const double* init,
                     const double* opts, double* T_out, uint8_t* inliers, double* H_out, double* stats, double* depths) {
  if (!K || !init || !opts || !T_out || !H_out || !stats || !depths || (n && (!X || !p || !wt || !inliers))) return AR_INVALID;
  const Pnp P{K, static_cast<int>(n), X, p, wt};
  const int iters = static_cast<int>(opts[0]);
  const double huber = opts[1];
  const double inlierPx = opts[2];
  double T[12];
  std::memcpy(T, init, sizeof T);
  double H[36], g[6];
  double gate = kInf;
  for (int it = 0; it < iters; it++) {
    if (it == 3) gate = std::max(4 * inlierPx, 8.0);
    accumulate(P, T, gate, huber, H, g);
    double Hd[36], ng[6], d[6];
    std::memcpy(Hd, H, sizeof Hd);
    for (int i = 0; i < 6; i++) Hd[i * 7] = Hd[i * 7] * (1 + 1e-6) + 1e-9;
    for (int i = 0; i < 6; i++) ng[i] = -g[i];
    if (!solveSPD6(Hd, ng, d)) break;
    double dR[9], R2[9], t2[3];
    expSO3(d, dR);
    mmul(dR, T, R2);
    orthonormalize(R2, T);
    mvec(dR, T + 9, t2);
    T[9] = t2[0] + d[3];
    T[10] = t2[1] + d[4];
    T[11] = t2[2] + d[5];
    if (hypot3(d[0], d[1], d[2]) < 1e-7 && hypot3(d[3], d[4], d[5]) < 1e-7) break;
  }
  // Inliers, RMS and the median depth.
  double se = 0;
  int cnt = 0;
  for (uint32_t i = 0; i < n; i++) {
    double ex, ey, x[3];
    const bool in = residual(P, T, static_cast<int>(i), ex, ey, x) && hypot2(ex, ey) <= inlierPx;
    inliers[i] = in ? 1 : 0;
    if (!in) continue;
    se += ex * ex + ey * ey;
    depths[cnt++] = x[2];
  }
  accumulate(P, T, inlierPx, huber, H, g);
  double conditioning = 0, relStd = kInf;
  if (cnt >= 3) {
    std::sort(depths, depths + cnt);
    const double zm = depths[cnt >> 1];
    const double S[6] = {1, 1, 1, zm, zm, zm};
    double Hn[36];
    for (int i = 0; i < 6; i++)
      for (int j = 0; j < 6; j++) Hn[i * 6 + j] = (H[i * 6 + j] / (S[i] * S[j])) * (1.0 / cnt / (K[0] * K[0]));
    const double e = minEigen6(Hn);
    conditioning = std::isnan(e) ? e : std::max(0.0, e);
    relStd = conditioning > 0 ? 1 / (K[0] * std::sqrt(conditioning * cnt)) : kInf;
  }
  std::memcpy(T_out, T, sizeof T);
  std::memcpy(H_out, H, sizeof H);
  stats[0] = cnt;
  stats[1] = cnt ? std::sqrt(se / cnt) : kInf;
  stats[2] = conditioning;
  stats[3] = relStd;
  return AR_OK;
}

ar_status klt_track(const float* prev, const int32_t* prev_dims, uint32_t prev_levels, const float* next,
                       const int32_t* next_dims, uint32_t next_levels, uint32_t n, const double* pts,
                       const double* guesses, const double* opts, double* out, uint8_t* ok, double* buf) {
  Img P[16], N[16];
  if (!readPyramid(prev, prev_dims, prev_levels, P) || !readPyramid(next, next_dims, next_levels, N)) return AR_INVALID;
  if (!opts || (n && (!pts || !guesses || !out || !ok))) return AR_INVALID;
  KltOpt o{static_cast<int>(opts[0]), static_cast<int>(opts[1]), opts[2], opts[3], opts[4]};
  if (o.r < 1 || o.r > 15 || o.iters < 0) return AR_INVALID;
  const int levels = static_cast<int>(std::min(prev_levels, next_levels));
  const bool fbOn = std::isfinite(o.maxFb);
  for (uint32_t i = 0; i < n; i++) {
    const double px = pts[2 * i], py = pts[2 * i + 1];
    const KltRes f = trackPoint(P, N, levels, px, py, guesses[2 * i], guesses[2 * i + 1], o, buf);
    double* q = out + 4 * i;
    q[0] = f.x;
    q[1] = f.y;
    q[2] = f.residual;
    if (!f.ok) {
      q[3] = kInf;
      ok[i] = 0;
      continue;
    }
    if (!fbOn) {
      q[3] = 0;
      ok[i] = 1;
      continue;
    }
    const KltRes b = trackPoint(N, P, levels, f.x, f.y, px, py, o, buf);
    const double fb = b.ok ? hypot2(b.x - px, b.y - py) : kInf;
    q[3] = fb;
    ok[i] = fb <= o.maxFb ? 1 : 0;
  }
  return AR_OK;
}

size_t corners_scratch_bytes(int32_t w, int32_t h, int cell) {
  // Integral images (3 × (w+1)(h+1) doubles), candidates (3 per cell), scores (w·h floats), sort order (1 int per cell).
  const size_t cells = static_cast<size_t>((w + cell - 1) / cell) * static_cast<size_t>((h + cell - 1) / cell);
  return sizeof(double) * (3 * (static_cast<size_t>(w) + 1) * (static_cast<size_t>(h) + 1) + 3 * cells) +
         sizeof(float) * static_cast<size_t>(w) * h + sizeof(int) * cells;
}

ar_status corners_detect(const float* gd, int32_t w, int32_t h, const double* opts, const uint8_t* occupied, uint32_t cap,
                            double* out, uint32_t* n_out, void* scratch) {
  if (!gd || !opts || !out || !n_out || w < 2 || h < 2 || w > 16384 || h > 16384) return AR_INVALID;
  const int cell = static_cast<int>(opts[0]);
  const int radius = static_cast<int>(opts[1]);
  const double minScore = opts[2];
  const int border = std::max(static_cast<int>(opts[3]), radius + 2);
  const uint32_t maxN = opts[4] > 0 ? static_cast<uint32_t>(opts[4]) : 0;
  if (cell < 1 || radius < 0 || radius > 64) return AR_INVALID;
  const int cols = (w + cell - 1) / cell, rows = (h + cell - 1) / cell;
  if (cap < static_cast<uint32_t>(cols * rows)) return AR_RANGE;
  // shiTomasi(): integral images of the gradient products, then the min eigenvalue per pixel.
  const int W = w + 1;
  const size_t nI = static_cast<size_t>(W) * (h + 1);
  char* mem = static_cast<char*>(scratch);
  double* Ixx = reinterpret_cast<double*>(mem);
  double* Iyy = Ixx + nI;
  double* Ixy = Iyy + nI;
  double* cand = Ixy + nI;
  float* S = reinterpret_cast<float*>(cand + 3 * cols * rows);
  // Only the integral images' first row and column are read without being written first (the scores are read only
  // where they were computed, the candidates only once written): zero just those.
  for (double* I : {Ixx, Iyy, Ixy}) {
    std::memset(I, 0, sizeof(double) * W);
    for (int y = 1; y <= h; y++) I[static_cast<size_t>(y) * W] = 0;
  }
  for (int y = 0; y < h; y++) {
    double sxx = 0, syy = 0, sxy = 0;
    for (int x = 0; x < w; x++) {
      double gx = 0, gy = 0;
      if (x > 0 && x < w - 1 && y > 0 && y < h - 1) {
        const int i = y * w + x;
        gx = 0.5 * (static_cast<double>(gd[i + 1]) - static_cast<double>(gd[i - 1]));
        gy = 0.5 * (static_cast<double>(gd[i + w]) - static_cast<double>(gd[i - w]));
      }
      sxx += gx * gx;
      syy += gy * gy;
      sxy += gx * gy;
      const size_t o = static_cast<size_t>(y + 1) * W + x + 1;
      Ixx[o] = Ixx[o - W] + sxx;
      Iyy[o] = Iyy[o - W] + syy;
      Ixy[o] = Ixy[o - W] + sxy;
    }
  }
  const double nw = (2 * radius + 1) * (2 * radius + 1);
  auto box = [W](const double* I, int x0, int y0, int x1, int y1) {
    return I[y1 * W + x1] - I[y0 * W + x1] - I[y1 * W + x0] + I[y0 * W + x0];
  };
  auto score = [&](int xa, int xb, int ya, int yb) {  // S over [xa, xb) × [ya, yb), clipped to where it is defined
    xa = std::max(xa, radius + 1), ya = std::max(ya, radius + 1);
    xb = std::min(xb, w - radius - 1), yb = std::min(yb, h - radius - 1);
    for (int y = ya; y < yb; y++) {
      for (int x = xa; x < xb; x++) {
        const int x0 = x - radius, y0 = y - radius, x1 = x + radius + 1, y1 = y + radius + 1;
        const double a = box(Ixx, x0, y0, x1, y1) / nw;
        const double c = box(Iyy, x0, y0, x1, y1) / nw;
        const double b = box(Ixy, x0, y0, x1, y1) / nw;
        S[y * w + x] = static_cast<float>(0.5 * (a + c) - std::sqrt(0.25 * (a - c) * (a - c) + b * b));
      }
    }
  };
  if (!occupied) {
    score(0, w, 0, h);
  } else {
    // Only free cells are searched: their pixels and a one-pixel ring (the local-maximum test) need a score.
    for (int cy = 0; cy < rows; cy++)
      for (int cx = 0; cx < cols; cx++)
        if (!occupied[cy * cols + cx]) score(cx * cell - 1, (cx + 1) * cell + 1, cy * cell - 1, (cy + 1) * cell + 1);
  }
  // detectCorners(): best local maximum per free cell.
  uint32_t m = 0;
  for (int cy = 0; cy < rows; cy++) {
    for (int cx = 0; cx < cols; cx++) {
      if (occupied && occupied[cy * cols + cx]) continue;
      double best = minScore;
      int bx = -1, by = -1;
      const int xe = std::min(w - border, (cx + 1) * cell);
      const int ye = std::min(h - border, (cy + 1) * cell);
      for (int y = std::max(border, cy * cell); y < ye; y++) {
        for (int x = std::max(border, cx * cell); x < xe; x++) {
          const double v = S[y * w + x];
          if (v <= best) continue;
          const int i = y * w + x;
          if (v < S[i - 1] || v < S[i + 1] || v < S[i - w] || v < S[i + w] || v < S[i - w - 1] || v < S[i - w + 1] || v < S[i + w - 1] || v < S[i + w + 1])
            continue;
          best = v;
          bx = x;
          by = y;
        }
      }
      if (bx >= 0) {
        cand[3 * m] = bx;
        cand[3 * m + 1] = by;
        cand[3 * m + 2] = best;
        m++;
      }
    }
  }
  // Stable sort by score, descending (Array.prototype.sort is stable).
  // (Insertion sort: stable like std::stable_sort, without its temporary buffer.)
  int* order = reinterpret_cast<int*>(S + static_cast<size_t>(w) * h);
  for (uint32_t i = 0; i < m; i++) {
    const int v = static_cast<int>(i);
    uint32_t j = i;
    while (j > 0 && cand[3 * v + 2] - cand[3 * order[j - 1] + 2] > 0) {
      order[j] = order[j - 1];
      j--;
    }
    order[j] = v;
  }
  const uint32_t k = maxN && maxN < m ? maxN : m;
  for (uint32_t i = 0; i < k; i++) {
    out[3 * i] = cand[3 * order[i]];
    out[3 * i + 1] = cand[3 * order[i] + 1];
    out[3 * i + 2] = cand[3 * order[i] + 2];
  }
  *n_out = k;
  return AR_OK;
}

}  // namespace ar_map_internal

extern "C" {

ar_status ar_klt_track(const float* prev, const int32_t* prev_dims, uint32_t prev_levels, const float* next,
                       const int32_t* next_dims, uint32_t next_levels, uint32_t n, const double* pts,
                       const double* guesses, const double* opts, double* out, uint8_t* ok) {
  if (!opts) return AR_INVALID;
  const int r = static_cast<int>(opts[0]);
  if (r < 1 || r > 15) return AR_INVALID;
  double* buf = static_cast<double*>(std::malloc(sizeof(double) * 3 * tplN(r)));
  if (!buf) return AR_RANGE;
  const ar_status s = ar_map_internal::klt_track(prev, prev_dims, prev_levels, next, next_dims, next_levels, n, pts, guesses,
                                                 opts, out, ok, buf);
  std::free(buf);
  return s;
}

uint32_t ar_tpl_record_size(uint32_t r) { return static_cast<uint32_t>(kT + 8 * tplN(static_cast<int>(r))); }

ar_status ar_tpl_init(const float* g, int32_t w, int32_t h, uint32_t r, uint32_t n, const double* xy, double* slab,
                      const int32_t* slot) {
  if (!g || w < 2 || h < 2 || r < 1 || r > 15 || (n && (!xy || !slab || !slot))) return AR_INVALID;
  for (uint32_t i = 0; i < n; i++)
    if (slot[i] < 0) return AR_INVALID;
  const Img I{g, w, h};
  const size_t rs = ar_tpl_record_size(r);
  for (uint32_t i = 0; i < n; i++) tplInit(I, xy[2 * i], xy[2 * i + 1], static_cast<int>(r), slab + rs * slot[i]);
  return AR_OK;
}

ar_status ar_tpl_align(const float* g, int32_t w, int32_t h, uint32_t r, uint32_t n, const double* xy, double* slab,
                       const int32_t* slot, const double* opts, double* out, uint8_t* ok) {
  if (!g || w < 2 || h < 2 || r < 1 || r > 15 || !opts || (n && (!xy || !slab || !slot || !out || !ok))) return AR_INVALID;
  for (uint32_t i = 0; i < n; i++)
    if (slot[i] < 0) return AR_INVALID;
  const Img I{g, w, h};
  const size_t rs = ar_tpl_record_size(r);
  const int iters = static_cast<int>(opts[1]);
  for (uint32_t i = 0; i < n; i++) ok[i] = tplAlign(I, xy[2 * i], xy[2 * i + 1], static_cast<int>(r), slab + rs * slot[i], opts[0], iters, out + 3 * i) ? 1 : 0;
  return AR_OK;
}

ar_status ar_corners_detect(const float* gd, int32_t w, int32_t h, const double* opts, const uint8_t* occupied, uint32_t cap,
                            double* out, uint32_t* n_out) {
  if (!gd || !opts || !out || !n_out || w < 2 || h < 2 || w > 16384 || h > 16384) return AR_INVALID;
  const int cell = static_cast<int>(opts[0]);
  if (cell < 1) return AR_INVALID;
  void* mem = std::malloc(ar_map_internal::corners_scratch_bytes(w, h, cell));
  if (!mem) return AR_RANGE;
  const ar_status s = ar_map_internal::corners_detect(gd, w, h, opts, occupied, cap, out, n_out, mem);
  std::free(mem);
  return s;
}

ar_status ar_pnp_refine(const double* K, uint32_t n, const double* X, const double* p, const double* wt, const double* init,
                        const double* opts, double* T_out, uint8_t* inliers, double* H_out, double* stats) {
  if (!K || !init || !opts || !T_out || !H_out || !stats || (n && (!X || !p || !wt || !inliers))) return AR_INVALID;
  double* depths = static_cast<double*>(std::malloc(sizeof(double) * (n ? n : 1)));
  if (!depths) return AR_RANGE;
  const ar_status s = ar_map_internal::pnp_refine(K, n, X, p, wt, init, opts, T_out, inliers, H_out, stats, depths);
  std::free(depths);
  return s;
}

}  // extern "C"
