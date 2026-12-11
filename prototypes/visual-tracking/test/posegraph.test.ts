/** Chain pose-graph correction (src/posegraph.ts). */
import { describe, expect, it } from 'vitest';
import { cameraCenter, expSO3, mmul, mT, rotAngle, rtApply, rtCompose, rtInverse, vnorm, vsub, type Rt } from '../src/geometry.ts';
import { correctChain } from '../src/posegraph.ts';
import { scenario } from '../sim/scenarios.ts';

const traj = scenario('walk-3m').traj;

/** Drift that grows along the chain: a slow yaw and a translation bias, as VO accumulates it. */
function drifted(gt: Rt[], yawPerNode: number, biasPerNode: number): Rt[] {
  let D: Rt = { R: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] };
  return gt.map((T, k) => {
    if (k > 0) {
      const step: Rt = { R: expSO3([0, yawPerNode, 0]), t: [biasPerNode, 0, -biasPerNode / 2] };
      D = rtCompose(step, D);
    }
    // Drifted camera = true camera seen through the accumulated world error D: T' = T ∘ D⁻¹.
    return rtCompose(T, rtInverse(D));
  });
}

describe('chain pose graph', () => {
  const gt = Array.from({ length: 40 }, (_, k) => traj.at(4 + k * 0.7));
  const dr = drifted(gt, 0.002, 0.004);
  const err = (a: Rt, b: Rt) => vnorm(vsub(cameraCenter(a), cameraCenter(b)));

  it('keeps the first node, lands the last on the target', () => {
    const r = correctChain(dr, gt[gt.length - 1]!);
    expect(err(r.poses[0]!, dr[0]!)).toBeLessThan(1e-9);
    expect(err(r.poses[r.poses.length - 1]!, gt[gt.length - 1]!)).toBeLessThan(1e-9);
  });

  it('brings the middle of the chain much closer to the truth', () => {
    const before = Math.max(...dr.map((T, k) => err(T, gt[k]!)));
    const r = correctChain(dr, gt[gt.length - 1]!);
    const after = Math.max(...r.poses.map((T, k) => err(T, gt[k]!)));
    expect(before).toBeGreaterThan(0.1);
    expect(after).toBeLessThan(before / 4);
    const rot = Math.max(...r.poses.map((T, k) => rotAngle(mmul(T.R, mT(gt[k]!.R)))));
    expect((rot * 180) / Math.PI).toBeLessThan(1);
  });

  it('moves points with their node: a point fixed in a camera stays fixed in it', () => {
    const r = correctChain(dr, gt[gt.length - 1]!);
    const k = 17;
    const X: [number, number, number] = [0.3, 0.8, -2.1];
    const inCam = rtApply(dr[k]!, X);
    const Xn = rtApply(r.corrections[k]!, X);
    expect(vnorm(vsub(rtApply(r.poses[k]!, Xn), inCam))).toBeLessThan(1e-9);
  });
});
