/**
 * Local bundle adjustment over a small window of keyframes, with optional
 * gyroscope constraints on the relative rotation of consecutive keyframes.
 *
 * Unknowns: cam_from_map poses (6 DoF, left perturbation T ← exp(δ)·T, δ =
 * [ω, v]) and map points (3 DoF). Fixed poses and fixed points only
 * constrain the others (gauge and metric scale come from them: the oldest
 * keyframes of the window and the points made with the marker in view).
 *
 * Cost: Σ ρ(‖π(T_i X_j) − u_ij‖² / σ_px²) + Σ ‖log(ΔR_ij · R_i · R_jᵀ)‖² / σ_ij²
 * where ΔR_ij = R_j R_iᵀ is the camera rotation from i to j measured by the
 * gyroscope (ρ = Huber). Gauss–Newton with Levenberg damping; the points are
 * eliminated per point (3×3 blocks, Schur complement), the reduced pose
 * system is dense (6·n_free ≤ ~60 unknowns).
 *
 * Small and DOM-free: the same code is the reference for a C++/WASM port, if
 * profiling on the phones shows that the window is too slow in JS.
 */
import { expSO3, logSO3, mmul, mT, mvec, orthonormalize, solveSPD, vadd, type Mat3, type Rt, type Vec3 } from './geometry.ts';
import type { Intrinsics } from './camera.ts';

export interface BaObservation {
  pose: number;
  point: number;
  x: number;
  y: number;
}

export interface BaRotationPrior {
  /** Poses i → j; rel = R_j · R_iᵀ (cam_from_map rotations), 1σ in rad. */
  i: number;
  j: number;
  rel: Mat3;
  sigma: number;
}

export interface BaPlanePrior {
  /** Point index; residual n·X + d (metres), 1σ in metres. Only free points are affected. */
  point: number;
  n: Vec3;
  d: number;
  sigma: number;
}

export interface BaProblem {
  K: Intrinsics;
  poses: Rt[];
  poseFixed: boolean[];
  points: Vec3[];
  pointFixed: boolean[];
  obs: BaObservation[];
  rotPriors: BaRotationPrior[];
  /** Soft plane constraints on points (e.g. floor points at y = 0, which holds the metric scale). */
  planePriors?: BaPlanePrior[];
  /** 1σ of a corner position, px; Huber threshold in px. */
  sigmaPx: number;
  huberPx: number;
  iterations?: number;
}

export interface BaResult {
  poses: Rt[];
  points: Vec3[];
  /** Cost before / after (normalised). */
  cost0: number;
  cost: number;
  iterations: number;
  /** Observations with a final error above 3·huber (outliers). */
  outliers: number;
}

const ID3: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** Inverse Jacobians of SO(3): J_r⁻¹(φ) ≈ I + ½[φ]× + (1/12)[φ]×², J_l⁻¹(φ) ≈ I − ½[φ]× + (1/12)[φ]×². */
function jInv(p: Vec3, left: boolean): Mat3 {
  const [a, b, c] = p;
  const S: Mat3 = [0, -c, b, c, 0, -a, -b, a, 0];
  const S2 = mmul(S, S);
  const h = left ? -0.5 : 0.5;
  return ID3.map((v, k) => v + h * S[k]! + S2[k]! / 12) as Mat3;
}

function huberW(e: number, k: number): number {
  return e <= k ? 1 : k / e;
}

export function localBundleAdjust(p: BaProblem): BaResult {
  const { K } = p;
  const nP = p.poses.length;
  const poses = p.poses.map((T) => ({ R: [...T.R] as Mat3, t: [...T.t] as Vec3 }));
  const points = p.points.map((X) => [...X] as Vec3);
  // Index of free poses / points.
  const pIdx = p.poseFixed.map(() => -1);
  let nf = 0;
  for (let i = 0; i < nP; i++) if (!p.poseFixed[i]) pIdx[i] = nf++;
  const D = 6 * nf;
  const invS2 = 1 / (p.sigmaPx * p.sigmaPx);
  const byPoint: number[][] = points.map(() => []);
  p.obs.forEach((o, k) => byPoint[o.point]!.push(k));
  const planes = (p.planePriors ?? []).filter((q) => !p.pointFixed[q.point]);
  const byPointPlane: BaPlanePrior[][] = points.map(() => []);
  for (const q of planes) byPointPlane[q.point]!.push(q);
  const planeE = (q: BaPlanePrior, X: Vec3) => q.n[0] * X[0] + q.n[1] * X[1] + q.n[2] * X[2] + q.d;

  const cost = (P: Rt[], X: Vec3[]): number => {
    let c = 0;
    for (const o of p.obs) {
      const r = reproj(K, P[o.pose]!, X[o.point]!, o);
      if (!r) continue;
      const e = Math.hypot(r.ex, r.ey);
      c += e <= p.huberPx ? 0.5 * e * e * invS2 : p.huberPx * (e - 0.5 * p.huberPx) * invS2;
    }
    for (const q of p.rotPriors) {
      const e = rotResidual(P[q.i]!.R, P[q.j]!.R, q.rel);
      c += (0.5 * (e[0] * e[0] + e[1] * e[1] + e[2] * e[2])) / (q.sigma * q.sigma);
    }
    for (const q of planes) {
      const e = planeE(q, X[q.point]!);
      c += (0.5 * e * e) / (q.sigma * q.sigma);
    }
    return c;
  };

  const cost0 = cost(poses, points);
  let cur = cost0;
  let lambda = 1e-4;
  let it = 0;
  const maxIt = p.iterations ?? 6;
  for (; it < maxIt && nf > 0; it++) {
    // Normal equations: pose block H (D×D), gradient g; per point V (3×3), w (3), W (D×3 sparse by pose).
    const H = new Float64Array(D * D);
    const g = new Float64Array(D);
    const V: Float64Array[] = [];
    const w: Float64Array[] = [];
    const Wb: Map<number, Float64Array>[] = []; // point → (free pose idx → 6×3 block)
    for (let j = 0; j < points.length; j++) {
      const free = !p.pointFixed[j];
      const Vj = new Float64Array(9);
      const wj = new Float64Array(3);
      const Wj = new Map<number, Float64Array>();
      for (const k of byPoint[j]!) {
        const o = p.obs[k]!;
        const T = poses[o.pose]!;
        const r = reproj(K, T, points[j]!, o);
        if (!r) continue;
        const e = Math.hypot(r.ex, r.ey);
        const wt = huberW(e, p.huberPx) * invS2;
        // d(u,v)/d(x_c)
        const iz = 1 / r.xc[2];
        const du: Vec3 = [K.fx * iz, 0, -K.fx * r.xc[0] * iz * iz];
        const dv: Vec3 = [0, K.fy * iz, -K.fy * r.xc[1] * iz * iz];
        const fi = pIdx[o.pose]!;
        // Pose part: d(x_c)/d[ω, v] = [−[x_c]×, I].
        let Ju: number[] | null = null;
        let Jv: number[] | null = null;
        if (fi >= 0) {
          const x = r.xc;
          Ju = [du[1] * -x[2] + du[2] * x[1], du[0] * x[2] + du[2] * -x[0], du[0] * -x[1] + du[1] * x[0], du[0], du[1], du[2]];
          Jv = [dv[1] * -x[2] + dv[2] * x[1], dv[0] * x[2] + dv[2] * -x[0], dv[0] * -x[1] + dv[1] * x[0], dv[0], dv[1], dv[2]];
          const o6 = 6 * fi;
          for (let a = 0; a < 6; a++) {
            g[o6 + a] = g[o6 + a]! + wt * (Ju[a]! * r.ex + Jv[a]! * r.ey);
            for (let b = 0; b < 6; b++) H[(o6 + a) * D + o6 + b] = H[(o6 + a) * D + o6 + b]! + wt * (Ju[a]! * Ju[b]! + Jv[a]! * Jv[b]!);
          }
        }
        if (free) {
          // Point part: d(x_c)/dX = R.
          const R = T.R;
          const Pu = [0, 1, 2].map((c) => du[0] * R[c]! + du[1] * R[3 + c]! + du[2] * R[6 + c]!);
          const Pv = [0, 1, 2].map((c) => dv[0] * R[c]! + dv[1] * R[3 + c]! + dv[2] * R[6 + c]!);
          for (let a = 0; a < 3; a++) {
            wj[a] = wj[a]! + wt * (Pu[a]! * r.ex + Pv[a]! * r.ey);
            for (let b = 0; b < 3; b++) Vj[a * 3 + b] = Vj[a * 3 + b]! + wt * (Pu[a]! * Pu[b]! + Pv[a]! * Pv[b]!);
          }
          if (fi >= 0) {
            let blk = Wj.get(fi);
            if (!blk) Wj.set(fi, (blk = new Float64Array(18)));
            for (let a = 0; a < 6; a++) for (let b = 0; b < 3; b++) blk[a * 3 + b] = blk[a * 3 + b]! + wt * (Ju![a]! * Pu[b]! + Jv![a]! * Pv[b]!);
          }
        }
      }
      if (free)
        for (const q of byPointPlane[j]!) {
          const e = planeE(q, points[j]!);
          const s2 = 1 / (q.sigma * q.sigma);
          for (let a = 0; a < 3; a++) {
            wj[a] = wj[a]! + s2 * q.n[a]! * e;
            for (let b = 0; b < 3; b++) Vj[a * 3 + b] = Vj[a * 3 + b]! + s2 * q.n[a]! * q.n[b]!;
          }
        }
      V.push(Vj);
      w.push(wj);
      Wb.push(Wj);
    }
    // Gyroscope priors: e = log(rel · R_i · R_jᵀ). With R ← exp(δ)R:
    // rel·exp(δ_i) = exp(rel·δ_i)·rel → de/dδ_i = J_l⁻¹(e)·rel;  M·exp(−δ_j) → de/dδ_j = −J_r⁻¹(e).
    for (const q of p.rotPriors) {
      const e = rotResidual(poses[q.i]!.R, poses[q.j]!.R, q.rel);
      const Ji = mmul(jInv(e, true), q.rel);
      const Jj = jInv(e, false).map((x) => -x) as Mat3;
      const s = 1 / (q.sigma * q.sigma);
      const blocks: [number, Mat3][] = [];
      if (pIdx[q.i]! >= 0) blocks.push([pIdx[q.i]!, Ji]);
      if (pIdx[q.j]! >= 0) blocks.push([pIdx[q.j]!, Jj]);
      for (const [fa, A] of blocks) {
        for (let a = 0; a < 3; a++) {
          let ga = 0;
          for (let c = 0; c < 3; c++) ga += A[c * 3 + a]! * e[c]!;
          g[6 * fa + a] = g[6 * fa + a]! + s * ga;
        }
        for (const [fb, B] of blocks)
          for (let a = 0; a < 3; a++)
            for (let b = 0; b < 3; b++) {
              let h = 0;
              for (let c = 0; c < 3; c++) h += A[c * 3 + a]! * B[c * 3 + b]!;
              H[(6 * fa + a) * D + 6 * fb + b] = H[(6 * fa + a) * D + 6 * fb + b]! + s * h;
            }
      }
    }
    // Damped Schur complement: S = H − Σ W V⁻¹ Wᵀ, b = −g + Σ W V⁻¹ w.
    const S = Float64Array.from(H);
    for (let i = 0; i < D; i++) S[i * D + i] = S[i * D + i]! * (1 + lambda) + 1e-9;
    const b = Float64Array.from(g, (x) => -x);
    const Vinv: (Float64Array | null)[] = [];
    for (let j = 0; j < points.length; j++) {
      if (p.pointFixed[j] || !Wb[j]) {
        Vinv.push(null);
        continue;
      }
      const Vd = Float64Array.from(V[j]!);
      for (let a = 0; a < 3; a++) Vd[a * 4] = Vd[a * 4]! * (1 + lambda) + 1e-9;
      const vi = inv3(Vd);
      Vinv.push(vi);
      if (!vi) continue;
      const ents = [...Wb[j]!.entries()];
      // Y_a = W_a V⁻¹ (6×3)
      const Ys = ents.map(([fa, Wa]) => [fa, mul63_33(Wa, vi)] as const);
      for (const [fa, Ya] of Ys) {
        // b_a += Y_a w
        for (let r = 0; r < 6; r++) b[6 * fa + r] = b[6 * fa + r]! + (Ya[r * 3]! * w[j]![0]! + Ya[r * 3 + 1]! * w[j]![1]! + Ya[r * 3 + 2]! * w[j]![2]!);
        for (const [fb, Wbb] of ents)
          for (let r = 0; r < 6; r++)
            for (let c = 0; c < 6; c++) {
              const v = Ya[r * 3]! * Wbb[c * 3]! + Ya[r * 3 + 1]! * Wbb[c * 3 + 1]! + Ya[r * 3 + 2]! * Wbb[c * 3 + 2]!;
              S[(6 * fa + r) * D + 6 * fb + c] = S[(6 * fa + r) * D + 6 * fb + c]! - v;
            }
      }
    }
    const dp = solveSPD(S, Array.from(b), D);
    if (!dp) {
      lambda *= 10;
      continue;
    }
    // Back-substitute points: dX = V⁻¹ (−w − Σ Wᵀ dp).
    const newPoses = poses.map((T, i) => {
      const fi = pIdx[i]!;
      if (fi < 0) return T;
      const d = dp.slice(6 * fi, 6 * fi + 6);
      const dR = expSO3([d[0]!, d[1]!, d[2]!]);
      return { R: orthonormalize(mmul(dR, T.R)), t: vadd(mvec(dR, T.t), [d[3]!, d[4]!, d[5]!]) };
    });
    const newPoints = points.map((X, j) => {
      const vi = Vinv[j];
      if (!vi) return X;
      const rhs = [-w[j]![0]!, -w[j]![1]!, -w[j]![2]!];
      for (const [fa, Wa] of Wb[j]!) for (let c = 0; c < 3; c++) for (let r = 0; r < 6; r++) rhs[c] = rhs[c]! - Wa[r * 3 + c]! * dp[6 * fa + r]!;
      const dX: Vec3 = [
        vi[0]! * rhs[0]! + vi[1]! * rhs[1]! + vi[2]! * rhs[2]!,
        vi[3]! * rhs[0]! + vi[4]! * rhs[1]! + vi[5]! * rhs[2]!,
        vi[6]! * rhs[0]! + vi[7]! * rhs[1]! + vi[8]! * rhs[2]!,
      ];
      return vadd(X, dX);
    });
    const c = cost(newPoses, newPoints);
    if (c < cur) {
      for (let i = 0; i < nP; i++) poses[i] = newPoses[i]!;
      for (let j = 0; j < points.length; j++) points[j] = newPoints[j]!;
      const rel = (cur - c) / Math.max(cur, 1e-12);
      cur = c;
      lambda = Math.max(1e-7, lambda / 10);
      if (rel < 1e-6) {
        it++;
        break;
      }
    } else lambda *= 10;
  }
  let outliers = 0;
  for (const o of p.obs) {
    const r = reproj(K, poses[o.pose]!, points[o.point]!, o);
    if (!r || Math.hypot(r.ex, r.ey) > 3 * p.huberPx) outliers++;
  }
  return { poses, points, cost0, cost: cur, iterations: it, outliers };
}

function reproj(K: Intrinsics, T: Rt, X: Vec3, o: { x: number; y: number }): { ex: number; ey: number; xc: Vec3 } | null {
  const xc = vadd(mvec(T.R, X), T.t);
  if (xc[2] < 1e-3) return null;
  return { ex: K.fx * (xc[0] / xc[2]) + K.cx - o.x, ey: K.fy * (xc[1] / xc[2]) + K.cy - o.y, xc };
}

function rotResidual(Ri: Mat3, Rj: Mat3, rel: Mat3): Vec3 {
  return logSO3(mmul(mmul(rel, Ri), mT(Rj)));
}

function inv3(m: Float64Array): Float64Array | null {
  const [a, b, c, d, e, f, g, h, i] = m as unknown as number[];
  const A = e! * i! - f! * h!;
  const B = -(d! * i! - f! * g!);
  const C = d! * h! - e! * g!;
  const det = a! * A + b! * B + c! * C;
  if (!(Math.abs(det) > 1e-18)) return null;
  const s = 1 / det;
  return Float64Array.from([
    A * s, -(b! * i! - c! * h!) * s, (b! * f! - c! * e!) * s,
    B * s, (a! * i! - c! * g!) * s, -(a! * f! - c! * d!) * s,
    C * s, -(a! * h! - b! * g!) * s, (a! * e! - b! * d!) * s,
  ]);
}

/** (6×3) · (3×3). */
function mul63_33(A: Float64Array, B: Float64Array): Float64Array {
  const out = new Float64Array(18);
  for (let r = 0; r < 6; r++)
    for (let c = 0; c < 3; c++) out[r * 3 + c] = A[r * 3]! * B[c]! + A[r * 3 + 1]! * B[3 + c]! + A[r * 3 + 2]! * B[6 + c]!;
  return out;
}
