/**
 * Camera pose from 3D–2D correspondences.
 *  - p3p(): Grunert's minimal solver (Haralick et al. 1994), up to 4 solutions.
 *    Works for planar scenes (a floor), unlike linear DLT.
 *  - ransacPnP(): P3P in RANSAC with a 4th-point check, for relocalization
 *    when there is no motion prior.
 *  - refinePose(): Gauss–Newton with Huber weights from an initial guess, with
 *    a conditioning measure so ill-posed solutions can be rejected.
 */
import { bearing, type Intrinsics, type Px } from './camera.ts';
import {
  absoluteOrientation,
  expSO3,
  mmul,
  mvec,
  orthonormalize,
  rtApply,
  rtDistance,
  solveSPD,
  symEigen,
  vadd,
  vdot,
  vnorm,
  vscale,
  vsub,
  type Rt,
  type Vec3,
} from './geometry.ts';

export interface Corr {
  X: Vec3;
  p: Px;
  /** Relative weight (default 1). */
  w?: number;
}

// ---------------------------------------------------------------- polynomial roots

/** Real roots of a polynomial given by coefficients, highest degree first (degree ≤ 4 is the use here). */
export function realRoots(coeffs: readonly number[]): number[] {
  let c = [...coeffs];
  while (c.length > 1 && Math.abs(c[0]!) < 1e-14 * Math.max(...c.map(Math.abs))) c = c.slice(1);
  const n = c.length - 1;
  if (n < 1) return [];
  if (n === 1) return [-c[1]! / c[0]!];
  const a = c.map((x) => x / c[0]!);
  // Durand–Kerner with complex arithmetic.
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const ang = (2 * Math.PI * i) / n + 0.4;
    const r = 1 + Math.max(...a.slice(1).map(Math.abs));
    re[i] = r * 0.5 * Math.cos(ang);
    im[i] = r * 0.5 * Math.sin(ang);
  }
  for (let it = 0; it < 200; it++) {
    let delta = 0;
    for (let i = 0; i < n; i++) {
      // p(z)
      let pr = 1;
      let pi = 0;
      for (let k = 1; k <= n; k++) {
        const nr = pr * re[i]! - pi * im[i]! + a[k]!;
        pi = pr * im[i]! + pi * re[i]!;
        pr = nr;
      }
      // Π (z_i − z_j)
      let dr = 1;
      let di = 0;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const xr = re[i]! - re[j]!;
        const xi = im[i]! - im[j]!;
        const nr = dr * xr - di * xi;
        di = dr * xi + di * xr;
        dr = nr;
      }
      const den = dr * dr + di * di || 1e-300;
      const qr = (pr * dr + pi * di) / den;
      const qi = (pi * dr - pr * di) / den;
      re[i] = re[i]! - qr;
      im[i] = im[i]! - qi;
      delta = Math.max(delta, Math.abs(qr) + Math.abs(qi));
    }
    if (delta < 1e-14) break;
  }
  const out: number[] = [];
  const evalP = (x: number) => a.reduce((s, k) => s * x + k, 0);
  const evalD = (x: number) => a.slice(0, n).reduce((s, k, i) => s * x + k * (n - i), 0);
  for (let i = 0; i < n; i++) {
    if (Math.abs(im[i]!) > 1e-6 * (1 + Math.abs(re[i]!))) continue;
    let x = re[i]!;
    for (let k = 0; k < 5; k++) {
      const d = evalD(x);
      if (Math.abs(d) < 1e-300) break;
      x -= evalP(x) / d;
    }
    out.push(x);
  }
  return out;
}

// ---------------------------------------------------------------- P3P

/**
 * Grunert's P3P. `f` are unit bearings in the CV camera frame, `P` world points.
 * Returns all real cam_from_world solutions (0–4).
 */
export function p3p(f: readonly [Vec3, Vec3, Vec3], P: readonly [Vec3, Vec3, Vec3]): Rt[] {
  const a2 = vnorm(vsub(P[1], P[2])) ** 2;
  const b2 = vnorm(vsub(P[0], P[2])) ** 2;
  const c2 = vnorm(vsub(P[0], P[1])) ** 2;
  if (a2 < 1e-12 || b2 < 1e-12 || c2 < 1e-12) return [];
  const ca = vdot(f[1], f[2]);
  const cb = vdot(f[0], f[2]);
  const cg = vdot(f[0], f[1]);
  const amc = (a2 - c2) / b2;
  const apc = (a2 + c2) / b2;
  const A4 = (amc - 1) ** 2 - ((4 * c2) / b2) * ca * ca;
  const A3 = 4 * (amc * (1 - amc) * cb - (1 - apc) * ca * cg + 2 * (c2 / b2) * ca * ca * cb);
  const A2 = 2 * (amc * amc - 1 + 2 * amc * amc * cb * cb + 2 * ((b2 - c2) / b2) * ca * ca - 4 * apc * ca * cb * cg + 2 * ((b2 - a2) / b2) * cg * cg);
  const A1 = 4 * (-amc * (1 + amc) * cb + 2 * (a2 / b2) * cg * cg * cb - (1 - apc) * ca * cg);
  const A0 = (1 + amc) ** 2 - ((4 * a2) / b2) * cg * cg;
  const sols: Rt[] = [];
  for (const v of realRoots([A4, A3, A2, A1, A0])) {
    if (!(v > 0)) continue;
    const den = 2 * (cg - v * ca);
    if (Math.abs(den) < 1e-12) continue;
    const u = ((-1 + amc) * v * v - 2 * amc * cb * v + 1 + amc) / den;
    if (!(u > 0)) continue;
    const s1sq = b2 / (1 + v * v - 2 * v * cb);
    if (!(s1sq > 0)) continue;
    const s1 = Math.sqrt(s1sq);
    const Q: Vec3[] = [vscale(f[0], s1), vscale(f[1], u * s1), vscale(f[2], v * s1)];
    // Consistency with all three distances (filters spurious roots).
    const e = Math.abs(vnorm(vsub(Q[1]!, Q[2]!)) ** 2 - a2) + Math.abs(vnorm(vsub(Q[0]!, Q[2]!)) ** 2 - b2) + Math.abs(vnorm(vsub(Q[0]!, Q[1]!)) ** 2 - c2);
    if (e > 1e-6 * (a2 + b2 + c2)) continue;
    sols.push(absoluteOrientation([P[0], P[1], P[2]], Q));
  }
  return sols;
}

// ---------------------------------------------------------------- refinement

export interface RefineOptions {
  iterations?: number;
  /** Huber threshold, pixels. */
  huberPx?: number;
  /** Final inlier threshold, pixels. */
  inlierPx?: number;
}

export interface RefineResult {
  T: Rt;
  inliers: boolean[];
  nInliers: number;
  /** RMS reprojection error of the inliers, pixels. */
  rmsPx: number;
  /** Gauss–Newton information matrix J^T W J (6×6 row-major, [ω, v] in the camera frame). */
  H: Float64Array;
  /**
   * Smallest eigenvalue of the information matrix normalised per inlier, with
   * the rotation block in rad and translation in m scaled by the median depth:
   * a scale-free conditioning measure (0 = unobservable direction).
   */
  conditioning: number;
  /**
   * Predicted 1-σ error of the worst-determined pose direction for 1 px image
   * noise, relative (rad, or fraction of the median depth). Multiply by the
   * assumed pixel noise. Uncalibrated: a first-order estimate, not a covariance.
   */
  relStd1px: number;
}

const residual = (K: Intrinsics, T: Rt, c: Corr): [number, number, Vec3] | null => {
  const x = rtApply(T, c.X);
  if (x[2] < 1e-3) return null;
  return [(K.fx * x[0]) / x[2] + K.cx - c.p.x, (K.fy * x[1]) / x[2] + K.cy - c.p.y, x];
};

/** Robust Gauss–Newton pose refinement (left perturbation x_c ← Exp(ω)·x_c + v). */
export function refinePose(K: Intrinsics, corrs: readonly Corr[], init: Rt, o: RefineOptions = {}): RefineResult {
  const iters = o.iterations ?? 10;
  const huber = o.huberPx ?? 2;
  const inlierPx = o.inlierPx ?? 3;
  let T: Rt = { R: [...init.R], t: [...init.t] as Vec3 };
  const H = new Float64Array(36);
  const g = new Float64Array(6);
  const accumulate = (Tc: Rt, gate: number) => {
    H.fill(0);
    g.fill(0);
    let cost = 0;
    for (const c of corrs) {
      const r = residual(K, Tc, c);
      if (!r) continue;
      const [ex, ey, x] = r;
      const e = Math.hypot(ex, ey);
      if (e > gate) continue;
      const w = (c.w ?? 1) * (e <= huber ? 1 : huber / e);
      cost += (c.w ?? 1) * (e <= huber ? 0.5 * e * e : huber * (e - 0.5 * huber));
      const iz = 1 / x[2];
      const fxz = K.fx * iz;
      const fyz = K.fy * iz;
      // d(u,v)/d(x_c)
      const du = [fxz, 0, -fxz * x[0] * iz];
      const dv = [0, fyz, -fyz * x[1] * iz];
      // d(x_c)/d[ω, v] = [−[x_c]×, I], with −[x]× = [[0, x2, −x1], [−x2, 0, x0], [x1, −x0, 0]]
      const Ju = [
        du[1]! * -x[2] + du[2]! * x[1],
        du[0]! * x[2] + du[2]! * -x[0],
        du[0]! * -x[1] + du[1]! * x[0],
        du[0]!, du[1]!, du[2]!,
      ];
      const Jv = [
        dv[1]! * -x[2] + dv[2]! * x[1],
        dv[0]! * x[2] + dv[2]! * -x[0],
        dv[0]! * -x[1] + dv[1]! * x[0],
        dv[0]!, dv[1]!, dv[2]!,
      ];
      for (let i = 0; i < 6; i++) {
        g[i] = g[i]! + w * (Ju[i]! * ex + Jv[i]! * ey);
        for (let j = i; j < 6; j++) H[i * 6 + j] = H[i * 6 + j]! + w * (Ju[i]! * Ju[j]! + Jv[i]! * Jv[j]!);
      }
    }
    for (let i = 0; i < 6; i++) for (let j = 0; j < i; j++) H[i * 6 + j] = H[j * 6 + i]!;
    return cost;
  };
  let gate = Infinity;
  for (let it = 0; it < iters; it++) {
    // After a few iterations drop gross outliers entirely (they would still pull through Huber).
    if (it === 3) gate = Math.max(4 * inlierPx, 8);
    accumulate(T, gate);
    const Hd = Float64Array.from(H);
    for (let i = 0; i < 6; i++) Hd[i * 7] = Hd[i * 7]! * (1 + 1e-6) + 1e-9;
    const d = solveSPD(Hd, g.map((x) => -x), 6);
    if (!d) break;
    const dR = expSO3([d[0]!, d[1]!, d[2]!]);
    T = { R: orthonormalize(mmul(dR, T.R)), t: vadd(mvec(dR, T.t), [d[3]!, d[4]!, d[5]!]) };
    if (Math.hypot(d[0]!, d[1]!, d[2]!) < 1e-7 && Math.hypot(d[3]!, d[4]!, d[5]!) < 1e-7) break;
  }
  // Final classification and information at the inliers only.
  const inliers = corrs.map((c) => {
    const r = residual(K, T, c);
    return !!r && Math.hypot(r[0], r[1]) <= inlierPx;
  });
  let se = 0;
  let n = 0;
  const depths: number[] = [];
  corrs.forEach((c, i) => {
    if (!inliers[i]) return;
    const r = residual(K, T, c)!;
    se += r[0] * r[0] + r[1] * r[1];
    depths.push(r[2][2]);
    n++;
  });
  accumulate(T, inlierPx);
  let conditioning = 0;
  let relStd1px = Infinity;
  if (n >= 3) {
    depths.sort((a, b) => a - b);
    const zm = depths[depths.length >> 1]!;
    // Scale: rotation in rad, translation in units of the median depth, per correspondence, in focal units.
    const S = [1, 1, 1, zm, zm, zm];
    const Hn = new Float64Array(36);
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) Hn[i * 6 + j] = (H[i * 6 + j]! / (S[i]! * S[j]!)) * (1 / n / (K.fx * K.fx));
    conditioning = Math.max(0, symEigen(Hn, 6).values[0]!);
    relStd1px = conditioning > 0 ? 1 / (K.fx * Math.sqrt(conditioning * n)) : Infinity;
  }
  return { T, inliers, nInliers: n, rmsPx: n ? Math.sqrt(se / n) : Infinity, H: Float64Array.from(H), conditioning, relStd1px };
}

// ---------------------------------------------------------------- RANSAC

export interface RansacOptions {
  thresholdPx?: number;
  maxIterations?: number;
  confidence?: number;
  minInliers?: number;
  rng?: () => number;
}

/** Prior-free robust pose: P3P + RANSAC, then refinePose on the inliers. */
export function ransacPnP(K: Intrinsics, corrs: readonly Corr[], o: RansacOptions = {}): RefineResult | null {
  const n = corrs.length;
  const thr = o.thresholdPx ?? 3;
  const minInl = o.minInliers ?? 10;
  if (n < Math.max(4, minInl)) return null;
  const rnd = o.rng ?? Math.random;
  const f = corrs.map((c) => bearing(K, c.p));
  let best: Rt | null = null;
  let bestCount = 0;
  let maxIt = o.maxIterations ?? 300;
  const conf = o.confidence ?? 0.995;
  const thr2 = thr * thr;
  const countInliers = (T: Rt) => {
    let k = 0;
    for (const c of corrs) {
      const x = rtApply(T, c.X);
      if (x[2] < 1e-3) continue;
      const ex = (K.fx * x[0]) / x[2] + K.cx - c.p.x;
      const ey = (K.fy * x[1]) / x[2] + K.cy - c.p.y;
      if (ex * ex + ey * ey <= thr2) k++;
    }
    return k;
  };
  for (let it = 0; it < maxIt; it++) {
    const i0 = Math.floor(rnd() * n);
    let i1 = Math.floor(rnd() * n);
    let i2 = Math.floor(rnd() * n);
    if (i1 === i0 || i2 === i0 || i2 === i1) continue;
    const sols = p3p([f[i0]!, f[i1]!, f[i2]!], [corrs[i0]!.X, corrs[i1]!.X, corrs[i2]!.X]);
    for (const T of sols) {
      const k = countInliers(T);
      if (k > bestCount) {
        bestCount = k;
        best = T;
        const w = k / n;
        const p = 1 - w * w * w;
        if (p <= 1e-12) maxIt = 0;
        else maxIt = Math.min(maxIt, Math.ceil(Math.log(1 - conf) / Math.log(p)));
      }
    }
    i1 = i2 = 0;
  }
  if (!best || bestCount < minInl) return null;
  const r = refinePose(K, corrs, best, { inlierPx: thr, huberPx: thr / 2 });
  return r.nInliers >= minInl ? r : null;
}

/**
 * Another, clearly different pose that explains the same points: a small flat patch seen from afar has a
 * mirror solution with nearly the same reprojection, which the covariance at one of them cannot show.
 * Best of `iterations` P3P samples that is ≥ 8 % of the distance or ≥ 0.1 rad away from `T` and holds
 * `share` of the points within `thresholdPx`; null when there is none.
 */
export function alternativePose(K: Intrinsics, corrs: readonly Corr[], T: Rt, rnd: () => number, o: { iterations?: number; share?: number; thresholdPx?: number } = {}): Rt | null {
  const n = corrs.length;
  if (n < 4) return null;
  const f = corrs.map((c) => bearing(K, c.p));
  const thr2 = (o.thresholdPx ?? 4) ** 2;
  const range = meanRange(corrs, T);
  let best: Rt | null = null;
  let bestCount = 0;
  for (let it = 0; it < (o.iterations ?? 150); it++) {
    const i = Math.floor(rnd() * n);
    const j = Math.floor(rnd() * n);
    const k = Math.floor(rnd() * n);
    if (i === j || j === k || i === k) continue;
    for (const S of p3p([f[i]!, f[j]!, f[k]!], [corrs[i]!.X, corrs[j]!.X, corrs[k]!.X])) {
      const d = rtDistance(S, T);
      if (d.dt < 0.08 * range && d.dr < 0.1) continue;
      let count = 0;
      for (const c of corrs) {
        const x = rtApply(S, c.X);
        if (x[2] < 1e-3) continue;
        const ex = (K.fx * x[0]) / x[2] + K.cx - c.p.x;
        const ey = (K.fy * x[1]) / x[2] + K.cy - c.p.y;
        if (ex * ex + ey * ey <= thr2) count++;
      }
      if (count > bestCount) {
        bestCount = count;
        best = S;
      }
    }
  }
  return bestCount >= (o.share ?? 0.6) * n ? best : null;
}

/** Mean distance of the points from the camera of `T` (cam_from_world). */
export function meanRange(corrs: readonly Corr[], T: Rt): number {
  let s = 0;
  for (const c of corrs) s += vnorm(rtApply(T, c.X));
  return s / corrs.length;
}
