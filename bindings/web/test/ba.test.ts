/**
 * Local BA in the C++ core (core/src/ba.cpp) through WASM against the TypeScript
 * reference (prototypes/visual-tracking/src/ba.ts) on random windows: same
 * poses, points, cost, iteration count and outlier count up to rounding.
 * The bench (npm run bench -- --ba check in prototypes/visual-tracking) does
 * the same on every BA window of the synthetic scenarios.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { ArCoreError, loadArMapCore, type ArMapCore } from '../src/index.ts';
import { localBundleAdjust, type BaProblem } from '../../../prototypes/visual-tracking/src/ba.ts';
import { wasmBundleAdjust, type BaSolve } from '../../../prototypes/visual-tracking/src/ba-wasm.ts';
import { cameraCenter, expSO3, mmul, mT, mvec, rotAngle, vadd, vnorm, vsub, type Mat3, type Rt, type Vec3 } from '../../../prototypes/visual-tracking/src/geometry.ts';

const wasm = readFileSync(fileURLToPath(new URL('../gen/ar_map_core.wasm', import.meta.url)));
let core: ArMapCore;
let solve: BaSolve;
beforeAll(async () => {
  core = await loadArMapCore({ wasmBinary: wasm });
  solve = wasmBundleAdjust(core);
});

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

const K = { fx: 280, fy: 280, cx: 160, cy: 120, width: 320, height: 240 };

/** A random window like the tracker's: n poses walking and turning, points in front, noise, outliers, perturbed start, gyro priors. */
function randomProblem(seed: number): BaProblem {
  const r = rng(seed);
  const n = 4 + Math.floor(r() * 7);
  const truth: Rt[] = [];
  for (let i = 0; i < n; i++) {
    const R = expSO3([(r() - 0.5) * 0.1, 0.05 * i + (r() - 0.5) * 0.05, (r() - 0.5) * 0.05]);
    const C: Vec3 = [0.15 * i + (r() - 0.5) * 0.05, (r() - 0.5) * 0.05, (r() - 0.5) * 0.05];
    truth.push({ R, t: mvec(R, C).map((x) => -x) as Vec3 });
  }
  const nX = 80 + Math.floor(r() * 200);
  const pts: Vec3[] = [];
  for (let j = 0; j < nX; j++) pts.push([-1.5 + r() * (0.15 * n + 3), -1 + 2 * r(), 1.5 + 2 * r()]);
  const obs: BaProblem['obs'] = [];
  truth.forEach((T, i) =>
    pts.forEach((X, j) => {
      if (r() < 0.2) return;
      const x = vadd(mvec(T.R, X), T.t);
      if (x[2] < 0.1) return;
      const u = K.fx * (x[0] / x[2]) + K.cx;
      const v = K.fy * (x[1] / x[2]) + K.cy;
      if (u < 0 || v < 0 || u > K.width || v > K.height) return;
      const out = r() < 0.03 ? 15 : 0.6; // a few outliers for the Huber weights
      obs.push({ pose: i, point: j, x: u + (r() - 0.5) * out, y: v + (r() - 0.5) * out });
    }),
  );
  const nFixed = 1 + Math.floor(r() * 2);
  const poses = truth.map((T, i) => (i < nFixed ? T : { R: mmul(expSO3([(r() - 0.5) * 0.02, (r() - 0.5) * 0.02, (r() - 0.5) * 0.02]), T.R), t: vadd(T.t, [(r() - 0.5) * 0.05, (r() - 0.5) * 0.05, (r() - 0.5) * 0.05]) }));
  const points = pts.map((X) => vadd(X, [(r() - 0.5) * 0.05, (r() - 0.5) * 0.05, (r() - 0.5) * 0.05]));
  const rotPriors =
    r() < 0.6
      ? truth.slice(0, -1).map((T, i) => ({ i, j: i + 1, rel: mmul(mmul(expSO3([(r() - 0.5) * 0.004, (r() - 0.5) * 0.004, (r() - 0.5) * 0.004]), truth[i + 1]!.R), mT(T.R)) as Mat3, sigma: 0.002 + r() * 0.01 }))
      : [];
  const pointFixed = points.map(() => r() < 0.3);
  const sigmaPx = 0.5 + r();
  const huberPx = 1.5 + 2 * r();
  const iterations = 3 + Math.floor(r() * 8);
  // Plane priors (ar_ba_solve_planes) on some windows: a random plane through each chosen true point.
  const planePriors: BaProblem['planePriors'] = [];
  if (r() < 0.5)
    pts.forEach((X, j) => {
      if (r() > 0.3) return;
      const n0: Vec3 = [r() - 0.5, r() - 0.5 + 1, r() - 0.5];
      const l = Math.hypot(...n0);
      const n = n0.map((v) => v / l) as Vec3;
      planePriors.push({ point: j, n, d: -(n[0] * X[0] + n[1] * X[1] + n[2] * X[2]) + (r() - 0.5) * 0.02, sigma: 0.01 + r() * 0.1 });
    });
  return { K, poses, poseFixed: poses.map((_, i) => i < nFixed), points, pointFixed, obs, rotPriors, planePriors, sigmaPx, huberPx, iterations };
}

describe('local BA: C++/WASM vs TypeScript reference', () => {
  it('gives the same result on 200 random windows', () => {
    let poseM = 0;
    let rotDeg = 0;
    let pointM = 0;
    let costRel = 0;
    for (let s = 1; s <= 200; s++) {
      const p = randomProblem(s);
      const a = localBundleAdjust(p);
      const b = solve(p);
      expect(b.iterations, `seed ${s}`).toBe(a.iterations);
      expect(b.outliers, `seed ${s}`).toBe(a.outliers);
      costRel = Math.max(costRel, Math.abs(a.cost - b.cost) / Math.abs(a.cost), Math.abs(a.cost0 - b.cost0) / Math.abs(a.cost0));
      a.poses.forEach((T, i) => {
        poseM = Math.max(poseM, vnorm(vsub(cameraCenter(T), cameraCenter(b.poses[i]!))));
        // Max |ΔR| entry: rotAngle via acos is not accurate below ~1e-8 rad.
        rotDeg = Math.max(rotDeg, ...T.R.map((x, k) => Math.abs(x - b.poses[i]!.R[k]!)));
      });
      a.points.forEach((X, j) => (pointM = Math.max(pointM, vnorm(vsub(X, b.points[j]!)))));
    }
    expect(poseM).toBeLessThan(1e-9);
    expect(rotDeg).toBeLessThan(1e-9);
    expect(pointM).toBeLessThan(1e-9);
    expect(costRel).toBeLessThan(1e-9);
  }, 30_000); // 200 solves in WASM and TS: ~5 s on a busy CI runner

  it('actually converges (sanity of the random windows)', () => {
    const res = solve({ ...randomProblem(7), iterations: 10 });
    expect(res.cost).toBeLessThan(res.cost0);
    expect(rotAngle(res.poses[0]!.R)).toBeGreaterThanOrEqual(0);
  });

  it('does not grow WASM memory over many calls', () => {
    const p = randomProblem(3);
    const before = core.memoryBytes();
    for (let i = 0; i < 300; i++) solve(p);
    expect(core.memoryBytes()).toBe(before);
  });

  it('rejects malformed input with ArCoreError', () => {
    const p = randomProblem(5);
    expect(() => solve({ ...p, obs: [{ pose: 99, point: 0, x: 0, y: 0 }] })).toThrow(ArCoreError);
    expect(() => solve({ ...p, sigmaPx: 0 })).toThrow(ArCoreError);
    expect(() => solve({ ...p, planePriors: [{ point: 1e6, n: [0, 1, 0], d: 0, sigma: 0.05 }] })).toThrow(ArCoreError);
    expect(() => solve({ ...p, planePriors: [{ point: 0, n: [0, 1, 0], d: 0, sigma: 0 }] })).toThrow(ArCoreError);
  });
});
