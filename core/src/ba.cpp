// Local bundle adjustment (see ar_map/ba.h). Port of
// prototypes/visual-tracking/src/ba.ts: same cost, same Gauss–Newton /
// Levenberg schedule, same Schur elimination and the same order of every sum,
// so both give the same result up to rounding of libm (cos, sin, acos, hypot).
//
// One malloc per call sized from the problem; nothing is allocated inside the
// iterations, nothing is written to the caller's arrays unless the call succeeds.
#include "ar_map/ba.h"
#include "ba_internal.h"

#include <cmath>
#include <cstdlib>
#include <cstring>

namespace {

constexpr double kPi = 3.14159265358979323846;

inline void mmul(const double* A, const double* B, double* C) {
  for (int r = 0; r < 3; r++)
    for (int c = 0; c < 3; c++) C[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c];
}
inline void mT(const double* A, double* B) {
  B[0] = A[0]; B[1] = A[3]; B[2] = A[6];
  B[3] = A[1]; B[4] = A[4]; B[5] = A[7];
  B[6] = A[2]; B[7] = A[5]; B[8] = A[8];
}
inline void mvec(const double* A, const double* v, double* o) {
  o[0] = A[0] * v[0] + A[1] * v[1] + A[2] * v[2];
  o[1] = A[3] * v[0] + A[4] * v[1] + A[5] * v[2];
  o[2] = A[6] * v[0] + A[7] * v[1] + A[8] * v[2];
}
inline double vnorm(const double* a) { return std::hypot(a[0], a[1], a[2]); }

void expSO3(const double* w, double* R) {
  const double th = vnorm(w);
  if (th < 1e-10) {
    const double r[9] = {1, -w[2], w[1], w[2], 1, -w[0], -w[1], w[0], 1};
    std::memcpy(R, r, sizeof r);
    return;
  }
  const double x = w[0] * (1 / th), y = w[1] * (1 / th), z = w[2] * (1 / th);
  const double c = std::cos(th), s = std::sin(th), v = 1 - c;
  const double r[9] = {c + x * x * v, x * y * v - z * s, x * z * v + y * s,
                       y * x * v + z * s, c + y * y * v, y * z * v - x * s,
                       z * x * v - y * s, z * y * v + x * s, c + z * z * v};
  std::memcpy(R, r, sizeof r);
}

void logSO3(const double* R, double* out) {
  double cs = (R[0] + R[4] + R[8] - 1) / 2;
  cs = cs < -1 ? -1 : (cs > 1 ? 1 : cs);
  const double th = std::acos(cs);
  if (th < 1e-7) {
    out[0] = (R[7] - R[5]) / 2;
    out[1] = (R[2] - R[6]) / 2;
    out[2] = (R[3] - R[1]) / 2;
    return;
  }
  if (kPi - th < 1e-4) {
    const double xx = std::sqrt(std::fmax(0, (R[0] + 1) / 2));
    const double yy = std::sqrt(std::fmax(0, (R[4] + 1) / 2));
    const double zz = std::sqrt(std::fmax(0, (R[8] + 1) / 2));
    double a[3];
    if (xx >= yy && xx >= zz) { a[0] = xx; a[1] = (R[1] + R[3]) / (4 * xx); a[2] = (R[2] + R[6]) / (4 * xx); }
    else if (yy >= zz) { a[0] = (R[1] + R[3]) / (4 * yy); a[1] = yy; a[2] = (R[5] + R[7]) / (4 * yy); }
    else { a[0] = (R[2] + R[6]) / (4 * zz); a[1] = (R[5] + R[7]) / (4 * zz); a[2] = zz; }
    const double s = 1 / vnorm(a);
    for (int i = 0; i < 3; i++) out[i] = (a[i] * s) * th;
    return;
  }
  const double k = th / (2 * std::sin(th));
  out[0] = (R[7] - R[5]) * k;
  out[1] = (R[2] - R[6]) * k;
  out[2] = (R[3] - R[1]) * k;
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

// J_r⁻¹ / J_l⁻¹ of SO(3), second order (as ba.ts jInv).
void jInv(const double* p, bool left, double* J) {
  const double a = p[0], b = p[1], c = p[2];
  const double S[9] = {0, -c, b, c, 0, -a, -b, a, 0};
  double S2[9];
  mmul(S, S, S2);
  const double h = left ? -0.5 : 0.5;
  for (int k = 0; k < 9; k++) J[k] = ((k % 4 == 0) ? 1.0 : 0.0) + h * S[k] + S2[k] / 12;
}

inline double huberW(double e, double k) { return e <= k ? 1 : k / e; }

struct Reproj {
  double ex, ey, xc[3];
};

// pose = R (9) then t (3)
inline bool reproj(const double* K, const double* T, const double* X, double ox, double oy, Reproj& r) {
  double m[3];
  mvec(T, X, m);
  r.xc[0] = m[0] + T[9];
  r.xc[1] = m[1] + T[10];
  r.xc[2] = m[2] + T[11];
  if (r.xc[2] < 1e-3) return false;
  r.ex = K[0] * (r.xc[0] / r.xc[2]) + K[2] - ox;
  r.ey = K[1] * (r.xc[1] / r.xc[2]) + K[3] - oy;
  return true;
}

void rotResidual(const double* Ri, const double* Rj, const double* rel, double* e) {
  double A[9], B[9], Rt[9];
  mmul(rel, Ri, A);
  mT(Rj, Rt);
  mmul(A, Rt, B);
  logSO3(B, e);
}

bool inv3(const double* m, double* o) {
  const double a = m[0], b = m[1], c = m[2], d = m[3], e = m[4], f = m[5], g = m[6], h = m[7], i = m[8];
  const double A = e * i - f * h;
  const double B = -(d * i - f * g);
  const double C = d * h - e * g;
  const double det = a * A + b * B + c * C;
  if (!(std::fabs(det) > 1e-18)) return false;
  const double s = 1 / det;
  o[0] = A * s; o[1] = -(b * i - c * h) * s; o[2] = (b * f - c * e) * s;
  o[3] = B * s; o[4] = (a * i - c * g) * s; o[5] = -(a * f - c * d) * s;
  o[6] = C * s; o[7] = -(a * h - b * g) * s; o[8] = (a * e - b * d) * s;
  return true;
}

// Cholesky solve (as geometry.ts solveSPD). L, y scratch n*n and n; x out.
bool solveSPD(const double* A, const double* b, int n, double* L, double* y, double* x) {
  std::memset(L, 0, sizeof(double) * n * n);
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

struct Problem {
  const double* K;
  int nP, nX, nO, nQ;
  const uint8_t* poseFixed;
  const uint8_t* pointFixed;
  const int32_t* oi;
  const double* oxy;
  const int32_t* qi;
  const double* qrel;
  double huber, invS2;
  int nL;
  const int32_t* li;
  const double* lnd;
};

// Plane prior residual n·X + d (metres).
inline double planeE(const double* nd, const double* X) { return nd[0] * X[0] + nd[1] * X[1] + nd[2] * X[2] + nd[3]; }

double cost(const Problem& p, const double* P, const double* X) {
  double c = 0;
  Reproj r;
  for (int k = 0; k < p.nO; k++) {
    if (!reproj(p.K, P + 12 * p.oi[2 * k], X + 3 * p.oi[2 * k + 1], p.oxy[2 * k], p.oxy[2 * k + 1], r)) continue;
    const double e = std::hypot(r.ex, r.ey);
    c += e <= p.huber ? 0.5 * e * e * p.invS2 : p.huber * (e - 0.5 * p.huber) * p.invS2;
  }
  for (int q = 0; q < p.nQ; q++) {
    double e[3];
    rotResidual(P + 12 * p.qi[2 * q], P + 12 * p.qi[2 * q + 1], p.qrel + 10 * q, e);
    const double s = p.qrel[10 * q + 9];
    c += (0.5 * (e[0] * e[0] + e[1] * e[1] + e[2] * e[2])) / (s * s);
  }
  for (int q = 0; q < p.nL; q++) {
    if (p.pointFixed[p.li[q]]) continue;
    const double* nd = p.lnd + 5 * q;
    const double e = planeE(nd, X + 3 * p.li[q]);
    c += (0.5 * e * e) / (nd[4] * nd[4]);
  }
  return c;
}

// Bump allocator over one malloc'd block.
struct Arena {
  char* base;
  size_t used, cap;
  template <class T>
  T* take(size_t n) {
    used = (used + 7) & ~size_t(7);
    T* out = reinterpret_cast<T*>(base + used);
    used += n * sizeof(T);
    return out;
  }
};

}  // namespace

extern "C" ar_status ar_ba_solve(const double* K, uint32_t n_poses, double* poses_io, const uint8_t* pose_fixed,
                                 uint32_t n_points, double* points_io, const uint8_t* point_fixed,
                                 uint32_t n_obs, const int32_t* obs_idx, const double* obs_xy,
                                 uint32_t n_priors, const int32_t* prior_idx, const double* prior_rel,
                                 double sigma_px, double huber_px, uint32_t iterations, double* stats) {
  return ar_ba_solve_planes(K, n_poses, poses_io, pose_fixed, n_points, points_io, point_fixed, n_obs, obs_idx, obs_xy,
                            n_priors, prior_idx, prior_rel, 0, nullptr, nullptr, sigma_px, huber_px, iterations, stats);
}

size_t ar_map_internal::ba_scratch_bytes(uint32_t n_poses, uint32_t n_points, uint32_t n_obs, uint32_t n_free) {
  const size_t nP = n_poses, nX = n_points, nO = n_obs;
  const size_t Dn = size_t(6) * n_free;
  return 8 * (12 * nP * 3 + 3 * nX * 3 + 4 * Dn * Dn + 6 * Dn + 9 * nX * 2 + 3 * nX + 18 * nO + 18 * nP + 64) +
         4 * (nP + 2 * nX + 2 * nO + 2 * nX + 64) + nX + 256;
}

ar_status ar_map_internal::ba_solve_planes(const double* K, uint32_t n_poses, double* poses_io, const uint8_t* pose_fixed,
                                        uint32_t n_points, double* points_io, const uint8_t* point_fixed,
                                        uint32_t n_obs, const int32_t* obs_idx, const double* obs_xy,
                                        uint32_t n_priors, const int32_t* prior_idx, const double* prior_rel,
                                        uint32_t n_planes, const int32_t* plane_idx, const double* plane_nd,
                                        double sigma_px, double huber_px, uint32_t iterations, double* stats,
                                        void* scratch, size_t cap, size_t* need) {
  if (!K || !stats || (n_poses && (!poses_io || !pose_fixed)) || (n_points && (!points_io || !point_fixed)) ||
      (n_obs && (!obs_idx || !obs_xy)) || (n_priors && (!prior_idx || !prior_rel)) ||
      (n_planes && (!plane_idx || !plane_nd)))
    return AR_INVALID;
  if (n_poses > 4096 || n_points > (1u << 20) || n_obs > (1u << 22) || n_priors > 4096 || n_planes > (1u << 20))
    return AR_INVALID;
  for (uint32_t q = 0; q < n_planes; q++) {
    if (plane_idx[q] < 0 || uint32_t(plane_idx[q]) >= n_points) return AR_INVALID;
    const double* nd = plane_nd + 5 * q;
    for (int k = 0; k < 5; k++)
      if (!std::isfinite(nd[k])) return AR_INVALID;
    if (!(nd[4] > 0)) return AR_INVALID;
  }
  if (!(sigma_px > 0) || !(huber_px > 0) || !std::isfinite(sigma_px) || !std::isfinite(huber_px)) return AR_INVALID;
  for (uint32_t k = 0; k < n_obs; k++)
    if (obs_idx[2 * k] < 0 || uint32_t(obs_idx[2 * k]) >= n_poses || obs_idx[2 * k + 1] < 0 ||
        uint32_t(obs_idx[2 * k + 1]) >= n_points)
      return AR_INVALID;
  for (uint32_t q = 0; q < n_priors; q++)
    if (prior_idx[2 * q] < 0 || uint32_t(prior_idx[2 * q]) >= n_poses || prior_idx[2 * q + 1] < 0 ||
        uint32_t(prior_idx[2 * q + 1]) >= n_poses)
      return AR_INVALID;

  const int nP = int(n_poses), nX = int(n_points), nO = int(n_obs);
  int nf = 0;
  int freeCount = 0;
  for (int i = 0; i < nP; i++)
    if (!pose_fixed[i]) freeCount++;
  const size_t bytes = ar_map_internal::ba_scratch_bytes(n_poses, n_points, n_obs, uint32_t(freeCount));
  if (need) *need = bytes;
  if (!scratch || cap < bytes) return AR_RANGE;
  Arena ar{static_cast<char*>(scratch), 0, bytes};

  double* poses = ar.take<double>(12 * nP);
  double* points = ar.take<double>(3 * nX);
  double* newPoses = ar.take<double>(12 * nP);
  double* newPoints = ar.take<double>(3 * nX);
  std::memcpy(poses, poses_io, sizeof(double) * 12 * nP);
  std::memcpy(points, points_io, sizeof(double) * 3 * nX);
  int* pIdx = ar.take<int>(nP);
  for (int i = 0; i < nP; i++) pIdx[i] = pose_fixed[i] ? -1 : nf++;
  const int Dd = 6 * nf;
  // Observations grouped by point, in input order (as byPoint in ba.ts).
  int* bpStart = ar.take<int>(nX + 1);
  int* bpList = ar.take<int>(nO);
  std::memset(bpStart, 0, sizeof(int) * (nX + 1));
  for (int k = 0; k < nO; k++) bpStart[obs_idx[2 * k + 1] + 1]++;
  for (int j = 0; j < nX; j++) bpStart[j + 1] += bpStart[j];
  {
    int* fill = ar.take<int>(nX);
    std::memcpy(fill, bpStart, sizeof(int) * nX);
    for (int k = 0; k < nO; k++) bpList[fill[obs_idx[2 * k + 1]]++] = k;
  }
  double* H = ar.take<double>(size_t(Dd) * Dd);
  double* S = ar.take<double>(size_t(Dd) * Dd);
  double* L = ar.take<double>(size_t(Dd) * Dd);
  double* g = ar.take<double>(Dd);
  double* b = ar.take<double>(Dd);
  double* ys = ar.take<double>(Dd);
  double* dp = ar.take<double>(Dd);
  double* V = ar.take<double>(9 * size_t(nX));
  double* w = ar.take<double>(3 * size_t(nX));
  double* Vinv = ar.take<double>(9 * size_t(nX));
  uint8_t* hasVinv = ar.take<uint8_t>(nX);
  // W blocks: per point a run (in first-seen order of its free poses) inside one pool.
  int* wStart = ar.take<int>(nX + 1);
  int* wPose = ar.take<int>(nO);
  double* wBlk = ar.take<double>(18 * size_t(nO));
  double* Y = ar.take<double>(18 * size_t(nP));

  Problem p{K, nP, nX, nO, int(n_priors), pose_fixed, point_fixed, obs_idx, obs_xy, prior_idx, prior_rel,
            huber_px, 1 / (sigma_px * sigma_px), int(n_planes), plane_idx, plane_nd};

  const double cost0 = cost(p, poses, points);
  double cur = cost0;
  double lambda = 1e-4;
  int it = 0;
  const int maxIt = int(iterations);
  for (; it < maxIt && nf > 0; it++) {
    std::memset(H, 0, sizeof(double) * Dd * Dd);
    std::memset(g, 0, sizeof(double) * Dd);
    int wN = 0;
    for (int j = 0; j < nX; j++) {
      const bool freePt = !point_fixed[j];
      double* Vj = V + 9 * j;
      double* wj = w + 3 * j;
      std::memset(Vj, 0, sizeof(double) * 9);
      std::memset(wj, 0, sizeof(double) * 3);
      wStart[j] = wN;
      for (int t = bpStart[j]; t < bpStart[j + 1]; t++) {
        const int k = bpList[t];
        const int pi = obs_idx[2 * k];
        const double* T = poses + 12 * pi;
        Reproj r;
        if (!reproj(K, T, points + 3 * j, obs_xy[2 * k], obs_xy[2 * k + 1], r)) continue;
        const double e = std::hypot(r.ex, r.ey);
        const double wt = huberW(e, huber_px) * p.invS2;
        const double iz = 1 / r.xc[2];
        const double du[3] = {K[0] * iz, 0, -K[0] * r.xc[0] * iz * iz};
        const double dv[3] = {0, K[1] * iz, -K[1] * r.xc[1] * iz * iz};
        const int fi = pIdx[pi];
        double Ju[6], Jv[6];
        if (fi >= 0) {
          const double* x = r.xc;
          Ju[0] = du[1] * -x[2] + du[2] * x[1]; Ju[1] = du[0] * x[2] + du[2] * -x[0]; Ju[2] = du[0] * -x[1] + du[1] * x[0];
          Ju[3] = du[0]; Ju[4] = du[1]; Ju[5] = du[2];
          Jv[0] = dv[1] * -x[2] + dv[2] * x[1]; Jv[1] = dv[0] * x[2] + dv[2] * -x[0]; Jv[2] = dv[0] * -x[1] + dv[1] * x[0];
          Jv[3] = dv[0]; Jv[4] = dv[1]; Jv[5] = dv[2];
          const int o6 = 6 * fi;
          for (int a = 0; a < 6; a++) {
            g[o6 + a] = g[o6 + a] + wt * (Ju[a] * r.ex + Jv[a] * r.ey);
            for (int c = 0; c < 6; c++) H[(o6 + a) * Dd + o6 + c] = H[(o6 + a) * Dd + o6 + c] + wt * (Ju[a] * Ju[c] + Jv[a] * Jv[c]);
          }
        }
        if (freePt) {
          const double* R = T;
          double Pu[3], Pv[3];
          for (int c = 0; c < 3; c++) {
            Pu[c] = du[0] * R[c] + du[1] * R[3 + c] + du[2] * R[6 + c];
            Pv[c] = dv[0] * R[c] + dv[1] * R[3 + c] + dv[2] * R[6 + c];
          }
          for (int a = 0; a < 3; a++) {
            wj[a] = wj[a] + wt * (Pu[a] * r.ex + Pv[a] * r.ey);
            for (int c = 0; c < 3; c++) Vj[a * 3 + c] = Vj[a * 3 + c] + wt * (Pu[a] * Pu[c] + Pv[a] * Pv[c]);
          }
          if (fi >= 0) {
            double* blk = nullptr;
            for (int u = wStart[j]; u < wN; u++)
              if (wPose[u] == fi) { blk = wBlk + 18 * size_t(u); break; }
            if (!blk) {
              wPose[wN] = fi;
              blk = wBlk + 18 * size_t(wN++);
              std::memset(blk, 0, sizeof(double) * 18);
            }
            for (int a = 0; a < 6; a++)
              for (int c = 0; c < 3; c++) blk[a * 3 + c] = blk[a * 3 + c] + wt * (Ju[a] * Pu[c] + Jv[a] * Pv[c]);
          }
        }
      }
    }
    wStart[nX] = wN;
    // Plane priors on free points (after the observations, in input order, as in ba.ts).
    for (uint32_t q = 0; q < n_planes; q++) {
      const int j = plane_idx[q];
      if (point_fixed[j]) continue;
      const double* nd = plane_nd + 5 * q;
      const double e = planeE(nd, points + 3 * j);
      const double s2 = 1 / (nd[4] * nd[4]);
      double* Vj = V + 9 * j;
      double* wj = w + 3 * j;
      for (int a = 0; a < 3; a++) {
        wj[a] = wj[a] + s2 * nd[a] * e;
        for (int c = 0; c < 3; c++) Vj[a * 3 + c] = Vj[a * 3 + c] + s2 * nd[a] * nd[c];
      }
    }
    // Gyroscope priors.
    for (int q = 0; q < p.nQ; q++) {
      const int qi = prior_idx[2 * q], qj = prior_idx[2 * q + 1];
      const double* rel = prior_rel + 10 * q;
      double e[3];
      rotResidual(poses + 12 * qi, poses + 12 * qj, rel, e);
      double Jl[9], Ji[9], Jj[9];
      jInv(e, true, Jl);
      mmul(Jl, rel, Ji);
      jInv(e, false, Jj);
      for (double& x : Jj) x = -x;
      const double sg = rel[9];
      const double s = 1 / (sg * sg);
      int nb = 0;
      int bf[2];
      const double* bm[2];
      if (pIdx[qi] >= 0) { bf[nb] = pIdx[qi]; bm[nb++] = Ji; }
      if (pIdx[qj] >= 0) { bf[nb] = pIdx[qj]; bm[nb++] = Jj; }
      for (int u = 0; u < nb; u++) {
        const int fa = bf[u];
        const double* A = bm[u];
        for (int a = 0; a < 3; a++) {
          double ga = 0;
          for (int c = 0; c < 3; c++) ga += A[c * 3 + a] * e[c];
          g[6 * fa + a] = g[6 * fa + a] + s * ga;
        }
        for (int v = 0; v < nb; v++) {
          const int fb = bf[v];
          const double* B = bm[v];
          for (int a = 0; a < 3; a++)
            for (int c = 0; c < 3; c++) {
              double h = 0;
              for (int z = 0; z < 3; z++) h += A[z * 3 + a] * B[z * 3 + c];
              H[(6 * fa + a) * Dd + 6 * fb + c] = H[(6 * fa + a) * Dd + 6 * fb + c] + s * h;
            }
        }
      }
    }
    // Damped Schur complement.
    std::memcpy(S, H, sizeof(double) * Dd * Dd);
    for (int i = 0; i < Dd; i++) S[i * Dd + i] = S[i * Dd + i] * (1 + lambda) + 1e-9;
    for (int i = 0; i < Dd; i++) b[i] = -g[i];
    for (int j = 0; j < nX; j++) {
      hasVinv[j] = 0;
      if (point_fixed[j]) continue;
      double Vd[9];
      std::memcpy(Vd, V + 9 * j, sizeof Vd);
      for (int a = 0; a < 3; a++) Vd[a * 4] = Vd[a * 4] * (1 + lambda) + 1e-9;
      double* vi = Vinv + 9 * j;
      if (!inv3(Vd, vi)) continue;
      hasVinv[j] = 1;
      const int n = wStart[j + 1] - wStart[j];
      for (int u = 0; u < n; u++) {
        const double* Wa = wBlk + 18 * size_t(wStart[j] + u);
        double* Ya = Y + 18 * u;
        for (int r = 0; r < 6; r++)
          for (int c = 0; c < 3; c++) Ya[r * 3 + c] = Wa[r * 3] * vi[c] + Wa[r * 3 + 1] * vi[3 + c] + Wa[r * 3 + 2] * vi[6 + c];
      }
      const double* wj = w + 3 * j;
      for (int u = 0; u < n; u++) {
        const int fa = wPose[wStart[j] + u];
        const double* Ya = Y + 18 * u;
        for (int r = 0; r < 6; r++) b[6 * fa + r] = b[6 * fa + r] + (Ya[r * 3] * wj[0] + Ya[r * 3 + 1] * wj[1] + Ya[r * 3 + 2] * wj[2]);
        for (int v = 0; v < n; v++) {
          const int fb = wPose[wStart[j] + v];
          const double* Wbb = wBlk + 18 * size_t(wStart[j] + v);
          for (int r = 0; r < 6; r++)
            for (int c = 0; c < 6; c++) {
              const double x = Ya[r * 3] * Wbb[c * 3] + Ya[r * 3 + 1] * Wbb[c * 3 + 1] + Ya[r * 3 + 2] * Wbb[c * 3 + 2];
              S[(6 * fa + r) * Dd + 6 * fb + c] = S[(6 * fa + r) * Dd + 6 * fb + c] - x;
            }
        }
      }
    }
    if (!solveSPD(S, b, Dd, L, ys, dp)) {
      lambda *= 10;
      continue;
    }
    for (int i = 0; i < nP; i++) {
      double* T = poses + 12 * i;
      double* N = newPoses + 12 * i;
      const int fi = pIdx[i];
      if (fi < 0) {
        std::memcpy(N, T, sizeof(double) * 12);
        continue;
      }
      const double* d = dp + 6 * fi;
      double dR[9], RR[9], tt[3];
      expSO3(d, dR);
      mmul(dR, T, RR);
      orthonormalize(RR, N);
      mvec(dR, T + 9, tt);
      N[9] = tt[0] + d[3];
      N[10] = tt[1] + d[4];
      N[11] = tt[2] + d[5];
    }
    for (int j = 0; j < nX; j++) {
      const double* X = points + 3 * j;
      double* NX = newPoints + 3 * j;
      if (!hasVinv[j]) {
        NX[0] = X[0]; NX[1] = X[1]; NX[2] = X[2];
        continue;
      }
      const double* vi = Vinv + 9 * j;
      double rhs[3] = {-w[3 * j], -w[3 * j + 1], -w[3 * j + 2]};
      for (int u = wStart[j]; u < wStart[j + 1]; u++) {
        const int fa = wPose[u];
        const double* Wa = wBlk + 18 * size_t(u);
        for (int c = 0; c < 3; c++)
          for (int r = 0; r < 6; r++) rhs[c] = rhs[c] - Wa[r * 3 + c] * dp[6 * fa + r];
      }
      NX[0] = X[0] + (vi[0] * rhs[0] + vi[1] * rhs[1] + vi[2] * rhs[2]);
      NX[1] = X[1] + (vi[3] * rhs[0] + vi[4] * rhs[1] + vi[5] * rhs[2]);
      NX[2] = X[2] + (vi[6] * rhs[0] + vi[7] * rhs[1] + vi[8] * rhs[2]);
    }
    const double c = cost(p, newPoses, newPoints);
    if (c < cur) {
      std::memcpy(poses, newPoses, sizeof(double) * 12 * nP);
      std::memcpy(points, newPoints, sizeof(double) * 3 * nX);
      const double rel = (cur - c) / std::fmax(cur, 1e-12);
      cur = c;
      lambda = std::fmax(1e-7, lambda / 10);
      if (rel < 1e-6) {
        it++;
        break;
      }
    } else
      lambda *= 10;
  }
  int outliers = 0;
  for (int k = 0; k < nO; k++) {
    Reproj r;
    if (!reproj(K, poses + 12 * obs_idx[2 * k], points + 3 * obs_idx[2 * k + 1], obs_xy[2 * k], obs_xy[2 * k + 1], r) ||
        std::hypot(r.ex, r.ey) > 3 * huber_px)
      outliers++;
  }
  std::memcpy(poses_io, poses, sizeof(double) * 12 * nP);
  std::memcpy(points_io, points, sizeof(double) * 3 * nX);
  stats[0] = cost0;
  stats[1] = cur;
  stats[2] = it;
  stats[3] = outliers;
  return AR_OK;
}

extern "C" ar_status ar_ba_solve_planes(const double* K, uint32_t n_poses, double* poses_io, const uint8_t* pose_fixed,
                                        uint32_t n_points, double* points_io, const uint8_t* point_fixed,
                                        uint32_t n_obs, const int32_t* obs_idx, const double* obs_xy,
                                        uint32_t n_priors, const int32_t* prior_idx, const double* prior_rel,
                                        uint32_t n_planes, const int32_t* plane_idx, const double* plane_nd,
                                        double sigma_px, double huber_px, uint32_t iterations, double* stats) {
  // First call validates and sizes the work memory (nothing written), the second solves in it.
  size_t need = 0;
  ar_status s = ar_map_internal::ba_solve_planes(K, n_poses, poses_io, pose_fixed, n_points, points_io, point_fixed, n_obs,
                                                 obs_idx, obs_xy, n_priors, prior_idx, prior_rel, n_planes, plane_idx,
                                                 plane_nd, sigma_px, huber_px, iterations, stats, nullptr, 0, &need);
  if (s != AR_RANGE) return s;
  void* mem = std::malloc(need);
  if (!mem) return AR_RANGE;
  s = ar_map_internal::ba_solve_planes(K, n_poses, poses_io, pose_fixed, n_points, points_io, point_fixed, n_obs, obs_idx,
                                       obs_xy, n_priors, prior_idx, prior_rel, n_planes, plane_idx, plane_nd, sigma_px,
                                       huber_px, iterations, stats, mem, need, nullptr);
  std::free(mem);
  return s;
}
