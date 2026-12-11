/**
 * Pose-graph correction of a keyframe chain (drift distribution after a
 * marker re-acquisition or a loop closure).
 *
 * Graph: keyframes k = 0..n linked by odometry edges (their relative poses as
 * the tracker estimated them). Node 0 is fixed (last pose known to be good:
 * made with the marker in view, or the keyframe the loop was matched to);
 * node n gets a strong prior — the reference pose found at re-acquisition
 * (marker or loop closure). Minimising Σ ‖log(Zᵢ⁻¹ Wᵢ⁻¹ Wᵢ₊₁)‖²_Σᵢ over the
 * chain with both ends fixed separates (small-angle, rotation first):
 *
 *  1. rotations: the end rotation error is spread over the edges in
 *     proportion to each edge's rotational variance (geodesic);
 *  2. translations, rotations held: a linear least-squares problem whose
 *     solution spreads the end position error over the edges in proportion
 *     to each edge's translational variance, after re-rotating every
 *     odometry step with the corrected rotation of its start node.
 *
 * Edge variance grows with the motion of the edge (drift grows with path and
 * rotation) plus a small constant per edge. This is the exact optimum of the
 * linearised chain problem; graphs with several loops at once would need
 * iterative Gauss–Newton (not needed while older keyframes are held fixed).
 */
import { cameraCenter, expSO3, logSO3, mmul, mT, mvec, orthonormalize, rotAngle, vadd, vnorm, vscale, vsub, type Mat3, type Rt, type Vec3 } from './geometry.ts';

export interface ChainResult {
  /** Corrected cam_from_map of every node (node 0 unchanged, node n = target). */
  poses: Rt[];
  /** Per node: map-frame rigid correction D with X_new = D(X_old) for points attached to the node. */
  corrections: Rt[];
}

/** Variance weights of an odometry edge: translational (m² units) and rotational (rad² units). */
function edgeWeights(a: Rt, b: Rt): { wt: number; wr: number } {
  const d = vnorm(vsub(cameraCenter(b), cameraCenter(a)));
  const r = rotAngle(mmul(b.R, mT(a.R)));
  // Drift of monocular VO grows with distance AND with turning (new structure); 1 rad ~ 0.5 m.
  const m = d + 0.5 * r + 0.01;
  return { wt: m, wr: m };
}

/**
 * Correct the chain `nodes` (cam_from_map, time order) so that node 0 stays
 * and the last node becomes `target`. With `freeEnd` only the target's
 * rotation is imposed (e.g. from the gyroscope): the odometry steps are
 * re-rotated and the end position follows from them (no translation gap).
 */
export function correctChain(nodes: readonly Rt[], target: Rt, o: { freeEnd?: boolean } = {}): ChainResult {
  const n = nodes.length - 1;
  if (n < 1) {
    const D = n === 0 ? correctionOf(nodes[0]!, target) : identity();
    return { poses: n === 0 ? [target] : [], corrections: n === 0 ? [D] : [] };
  }
  // World-from-camera rotations and centres.
  const Rw = nodes.map((T) => mT(T.R));
  const C = nodes.map((T) => cameraCenter(T));
  const w = nodes.slice(1).map((T, i) => edgeWeights(nodes[i]!, T));
  const Wr = w.reduce((a, x) => a + x.wr, 0);
  const Wt = w.reduce((a, x) => a + x.wt, 0);

  // 1. Rotations: end error in the world frame, E = R_target_w · R_n_wᵀ, spread geodesically.
  const RwT = mT(target.R);
  const e = logSO3(mmul(RwT, mT(Rw[n]!)));
  const RwNew: Mat3[] = [Rw[0]!];
  let acc = 0;
  for (let k = 1; k <= n; k++) {
    acc += w[k - 1]!.wr;
    RwNew.push(orthonormalize(mmul(expSO3(vscale(e, acc / Wr)), Rw[k]!)));
  }
  RwNew[n] = RwT;

  // 2. Translations: re-rotate each odometry step with its start node's corrected rotation, then spread the end gap.
  const steps: Vec3[] = [];
  for (let k = 0; k < n; k++) {
    const local = mvec(mT(Rw[k]!), vsub(C[k + 1]!, C[k]!)); // step in node k's camera frame
    steps.push(mvec(RwNew[k]!, local));
  }
  let end = C[0]!;
  for (const s of steps) end = vadd(end, s);
  const gap: Vec3 = o.freeEnd ? [0, 0, 0] : vsub(cameraCenter(target), end);
  const Cnew: Vec3[] = [C[0]!];
  acc = 0;
  for (let k = 1; k <= n; k++) {
    acc += w[k - 1]!.wt;
    Cnew.push(vadd(vadd(Cnew[k - 1]!, steps[k - 1]!), vscale(gap, w[k - 1]!.wt / Wt)));
  }

  const poses: Rt[] = RwNew.map((R, k) => {
    const Rcw = mT(R);
    return { R: Rcw, t: vscale(mvec(Rcw, Cnew[k]!), -1) };
  });
  if (!o.freeEnd) poses[n] = { R: [...target.R], t: [...target.t] as Vec3 };
  return { poses, corrections: poses.map((T, k) => correctionOf(nodes[k]!, T)) };
}

const identity = (): Rt => ({ R: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] });

/** D with X_new = D(X_old) such that a point fixed in the camera of `old` stays fixed in the camera of `cur`: D = cur⁻¹ ∘ old. */
export function correctionOf(old: Rt, cur: Rt): Rt {
  const Rinv = mT(cur.R);
  const R = mmul(Rinv, old.R);
  // cur⁻¹(old(X)) = Rcᵀ(Ro X + to − tc)
  const t = mvec(Rinv, vsub(old.t, cur.t));
  return { R, t };
}
