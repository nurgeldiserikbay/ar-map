/**
 * Local bundle adjustment (src/ba.ts) on synthetic windows: known poses and
 * points, exact projections with noise, then perturbed starts.
 */
import { describe, expect, it } from 'vitest';
import { localBundleAdjust, type BaObservation, type BaPlanePrior, type BaProblem, type BaRotationPrior } from '../src/ba.ts';
import { cameraCenter, expSO3, mmul, mT, mvec, rotAngle, vadd, vnorm, vsub, type Mat3, type Rt, type Vec3 } from '../src/geometry.ts';
import type { Intrinsics } from '../src/camera.ts';

const K: Intrinsics = { fx: 280, fy: 280, cx: 160, cy: 120, width: 320, height: 240 };

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Camera walking along +X in front of a wall at z = 3 (camera looks along +Z), yawing slowly. */
function scene(n: number, seed = 1) {
  const r = rng(seed);
  const poses: Rt[] = [];
  for (let i = 0; i < n; i++) {
    const R = expSO3([0, 0.04 * i, 0]);
    const C: Vec3 = [0.2 * i, 0, 0];
    poses.push({ R, t: mvec(R, C).map((x) => -x) as Vec3 });
  }
  const points: Vec3[] = [];
  for (let j = 0; j < 220; j++) points.push([-1 + r() * (0.2 * n + 2), -1 + 2 * r(), 2.5 + r()]);
  const obs: BaObservation[] = [];
  poses.forEach((T, i) =>
    points.forEach((X, j) => {
      const x = vadd(mvec(T.R, X), T.t);
      if (x[2] < 0.1) return;
      const u = K.fx * (x[0] / x[2]) + K.cx;
      const v = K.fy * (x[1] / x[2]) + K.cy;
      if (u < 0 || v < 0 || u > K.width || v > K.height) return;
      obs.push({ pose: i, point: j, x: u + (r() - 0.5) * 0.6, y: v + (r() - 0.5) * 0.6 });
    }),
  );
  return { poses, points, obs, r };
}

/** Rotate a pose's camera by `w` (camera frame) about its own centre. */
function rotateAbout(T: Rt, w: Vec3): Rt {
  const C = cameraCenter(T);
  const R = mmul(expSO3(w), T.R);
  return { R, t: mvec(R, C).map((x) => -x) as Vec3 };
}

const posErr = (a: Rt, b: Rt) => vnorm(vsub(cameraCenter(a), cameraCenter(b)));
const rotErrDeg = (a: Rt, b: Rt) => (rotAngle(mmul(a.R, mT(b.R))) * 180) / Math.PI;

describe('local bundle adjustment', () => {
  it('pulls perturbed poses and points back (two oldest poses fixed)', () => {
    const { poses, points, obs, r } = scene(8);
    const start = poses.map((T, i) => (i < 2 ? T : rotateAbout({ R: T.R, t: vadd(T.t, [0.02 * i, -0.01 * i, 0.015 * i]) }, [0, 0.004 * i, 0.002 * i])));
    const pts = points.map((X) => vadd(X, [(r() - 0.5) * 0.04, (r() - 0.5) * 0.04, (r() - 0.5) * 0.04]));
    const p: BaProblem = { K, poses: start, poseFixed: start.map((_, i) => i < 2), points: pts, pointFixed: pts.map(() => false), obs, rotPriors: [], sigmaPx: 0.5, huberPx: 2 };
    const res = localBundleAdjust({ ...p, iterations: 10 });
    expect(res.cost).toBeLessThan(res.cost0 * 0.05);
    const worstBefore = Math.max(...start.map((T, i) => posErr(T, poses[i]!)));
    const worstAfter = Math.max(...res.poses.map((T, i) => posErr(T, poses[i]!)));
    expect(worstBefore).toBeGreaterThan(0.08);
    expect(worstAfter).toBeLessThan(0.01);
    expect(Math.max(...res.poses.map((T, i) => rotErrDeg(T, poses[i]!)))).toBeLessThan(0.2);
    expect(res.poses[0]).toEqual(start[0]);
  });

  it('gyroscope priors remove a rotation drift that the images alone accept', () => {
    // Drift mode: the late poses AND the points seen only by them rotated together — reprojection
    // cannot tell (it is how monocular VO drifts); only the gyroscope's relative rotations can.
    const n = 8;
    const { poses, points, obs } = scene(n, 3);
    const seenEarly = new Set(obs.filter((o) => o.pose < 3).map((o) => o.point));
    const pivot = cameraCenter(poses[2]!);
    const drift = expSO3([0, 0.05, 0.02]); // ≈ 3°
    const rotX = (X: Vec3) => vadd(mvec(drift, vsub(X, pivot)), pivot);
    const start = poses.map((T, i) => {
      if (i < 3) return T;
      // cam_from_map of a camera rotated with the map about the pivot: T' = T ∘ D⁻¹.
      const R = mmul(T.R, mT(drift));
      const C = rotX(cameraCenter(T));
      return { R, t: mvec(R, C).map((x) => -x) as Vec3 };
    });
    const pts = points.map((X, j) => (seenEarly.has(j) ? X : rotX(X)));
    // Exact null mode for the images: early poses see only early points, late poses only late ones.
    const obsD = obs.filter((o) => (o.pose < 3) === seenEarly.has(o.point));
    const priors: BaRotationPrior[] = [];
    for (let i = 0; i + 1 < n; i++) priors.push({ i, j: i + 1, rel: mmul(poses[i + 1]!.R, mT(poses[i]!.R)) as Mat3, sigma: 0.002 });
    const base = { K, poses: start, poseFixed: start.map((_, i) => i < 2), points: pts, pointFixed: pts.map(() => false), obs: obsD, sigmaPx: 0.5, huberPx: 2, iterations: 15 };
    const without = localBundleAdjust({ ...base, rotPriors: [] });
    const withGyro = localBundleAdjust({ ...base, rotPriors: priors });
    const errW = rotErrDeg(without.poses[n - 1]!, poses[n - 1]!);
    const errG = rotErrDeg(withGyro.poses[n - 1]!, poses[n - 1]!);
    expect(errW).toBeGreaterThan(1.5);
    expect(errG).toBeLessThan(errW * 0.4);
  });

  it('a floor-plane prior removes a scale drift that the images alone accept', () => {
    // Drift mode of monocular VO: the late poses and the points seen only by them scaled
    // together about a pivot — reprojection cannot tell; points known to lie on the floor can.
    const n = 8;
    const r = rng(5);
    const poses: Rt[] = [];
    for (let i = 0; i < n; i++) {
      const R = expSO3([0, 0.02 * i, 0]);
      const C: Vec3 = [0.3 * i, 0, 0];
      poses.push({ R, t: mvec(R, C).map((x) => -x) as Vec3 });
    }
    // Floor 1.4 m under the camera (CV axes: +y down), 3.4–6 m ahead, along the walk.
    const points: Vec3[] = [];
    for (let j = 0; j < 300; j++) points.push([-2 + r() * (0.3 * n + 4), 1.4, 3.4 + r() * 2.6]);
    const obs: BaObservation[] = [];
    poses.forEach((T, i) =>
      points.forEach((X, j) => {
        const x = vadd(mvec(T.R, X), T.t);
        if (x[2] < 0.5) return;
        const u = K.fx * (x[0] / x[2]) + K.cx;
        const v = K.fy * (x[1] / x[2]) + K.cy;
        if (u < 0 || v < 0 || u > K.width || v > K.height) return;
        obs.push({ pose: i, point: j, x: u + (r() - 0.5) * 0.4, y: v + (r() - 0.5) * 0.4 });
      }),
    );
    const seenEarly = new Set(obs.filter((o) => o.pose < 2).map((o) => o.point));
    const pivot = cameraCenter(poses[2]!);
    const sc = (X: Vec3) => vadd(vsub(X, pivot).map((v) => v * 0.9) as Vec3, pivot);
    const start = poses.map((T, i) => (i < 3 ? T : { R: T.R, t: mvec(T.R, sc(cameraCenter(T))).map((x) => -x) as Vec3 }));
    const pts = points.map((X, j) => (seenEarly.has(j) ? X : sc(X)));
    // Pose 2 (the pivot) also sees late points: scaling about its own centre leaves its
    // projections unchanged, and it ties the late block's position to the fixed poses.
    const obsD = obs.filter((o) => (seenEarly.has(o.point) ? o.pose < 3 : o.pose >= 2));
    const planes: BaPlanePrior[] = pts.map((_, j) => ({ point: j, n: [0, 1, 0], d: -1.4, sigma: 0.05 }));
    const base = { K, poses: start, poseFixed: start.map((_, i) => i < 2), points: pts, pointFixed: pts.map(() => false), obs: obsD, rotPriors: [], sigmaPx: 0.5, huberPx: 2, iterations: 15 };
    const without = localBundleAdjust(base);
    const withFloor = localBundleAdjust({ ...base, planePriors: planes });
    // Scale of the late walk (pose 2 → pose n−1) against the truth; the block's small sideways
    // offset is a separate, weakly observed mode of this short window.
    const scaleErr = (P: Rt[]) => Math.abs(vnorm(vsub(cameraCenter(P[n - 1]!), cameraCenter(P[2]!))) / vnorm(vsub(cameraCenter(poses[n - 1]!), cameraCenter(poses[2]!))) - 1);
    expect(scaleErr(start)).toBeGreaterThan(0.09);
    expect(scaleErr(without.poses)).toBeGreaterThan(0.03);
    // 10 % → ≈ 7 % without the prior (the noise alone), ≈ 3 % with it.
    expect(scaleErr(withFloor.poses)).toBeLessThan(0.04);
    expect(scaleErr(withFloor.poses)).toBeLessThan(0.5 * scaleErr(without.poses));
    expect(withFloor.points.filter((_, j) => !seenEarly.has(j)).every((X) => Math.abs(X[1] - 1.4) < 0.01)).toBe(true);
    // A prior on a fixed point changes nothing.
    const fixed = localBundleAdjust({ ...base, pointFixed: pts.map(() => true), planePriors: planes });
    const fixedNone = localBundleAdjust({ ...base, pointFixed: pts.map(() => true) });
    expect(fixed.poses).toEqual(fixedNone.poses);
  });

  it('does nothing when every pose is fixed and points are fixed', () => {
    const { poses, points, obs } = scene(4);
    const res = localBundleAdjust({ K, poses, poseFixed: poses.map(() => true), points, pointFixed: points.map(() => true), obs, rotPriors: [], sigmaPx: 0.5, huberPx: 2 });
    expect(res.poses).toEqual(poses);
    expect(res.iterations).toBe(0);
  });
});
