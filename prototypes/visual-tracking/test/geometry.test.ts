import { describe, expect, it } from 'vitest';
import { rng, gauss } from '../../../bench/src/synthetic.ts';
import {
  absoluteOrientation, camFromWorldOfGL, expSO3, logSO3, mapFromCameraGL, mmul, mT, rotAngle, rtApply, rtCompose,
  rtDistance, rtExtrapolate, rtInverse, solveSPD, symEigen, vnorm, vsub, type Rt, type Vec3,
} from '../src/geometry.ts';
import { p3p, ransacPnP, realRoots, refinePose, type Corr } from '../src/pnp.ts';
import { bearing, project } from '../src/camera.ts';
import { lookAtCV } from '../sim/trajectory.ts';

const K = { fx: 250, fy: 250, cx: 160, cy: 120, width: 320, height: 240 };
const randRot = (r: () => number, scale = Math.PI) => expSO3([gauss(r) * scale / 2, gauss(r) * scale / 2, gauss(r) * scale / 2]);

describe('SO(3) and rigid transforms', () => {
  it('exp/log round trip incl. near 0 and near π', () => {
    const r = rng(1);
    for (const s of [1e-9, 1e-4, 0.5, 2, 3.1, 3.14159]) {
      const axis: Vec3 = [gauss(r), gauss(r), gauss(r)];
      const w = axis.map((x) => (x / vnorm(axis)) * s) as Vec3;
      const R = expSO3(w);
      expect(Math.abs(mmul(R, mT(R))[0]! - 1)).toBeLessThan(1e-12);
      expect(rotAngle(mmul(expSO3(logSO3(R)), mT(R)))).toBeLessThan(s > 3.1 ? 2e-5 : 1e-7);
    }
  });
  it('compose/inverse, GL pose round trip', () => {
    const r = rng(2);
    const T: Rt = { R: randRot(r), t: [1, -2, 3] };
    const I = rtCompose(T, rtInverse(T));
    expect(rotAngle(I.R)).toBeLessThan(1e-12);
    expect(vnorm(I.t)).toBeLessThan(1e-12);
    const back = camFromWorldOfGL(mapFromCameraGL(T));
    expect(rtDistance(back, T).dt).toBeLessThan(1e-12);
    expect(rtDistance(back, T).dr).toBeLessThan(1e-7);
  });
  it('GL camera looks along −Z of the camera', () => {
    const T = lookAtCV([0, 1, 2], [0, 1, 0]);
    const p = mapFromCameraGL(T);
    // Graphics camera −Z axis = forward = world −Z here.
    const [x, y, z, w] = p.q;
    const fwd = [-(2 * (x * z + y * w)), -(2 * (y * z - x * w)), -(1 - 2 * (x * x + y * y))];
    expect(fwd[2]).toBeCloseTo(-1, 9);
  });
  it('constant-velocity extrapolation is exact for constant twist', () => {
    const step: Rt = { R: expSO3([0.01, 0.02, -0.01]), t: [0.01, 0, 0.02] };
    const T0: Rt = { R: expSO3([0.3, 0, 0]), t: [0, 0, 1] };
    const T1 = rtCompose(step, T0);
    const T2 = rtCompose(step, T1);
    const P = rtExtrapolate(T0, T1, 1);
    expect(rtDistance(P, T2).dt).toBeLessThan(1e-12);
    expect(rtDistance(P, T2).dr).toBeLessThan(1e-9);
  });
  it('SPD solve and symmetric eigen', () => {
    const A = [4, 1, 0, 1, 3, 1, 0, 1, 2];
    const x = solveSPD(A, [1, 2, 3], 3)!;
    expect(A[0]! * x[0]! + A[1]! * x[1]! + A[2]! * x[2]!).toBeCloseTo(1, 12);
    const e = symEigen(A, 3);
    const v = e.vectors[0]!;
    const Av = [0, 1, 2].map((i) => A[i * 3]! * v[0]! + A[i * 3 + 1]! * v[1]! + A[i * 3 + 2]! * v[2]!);
    Av.forEach((a, i) => expect(a).toBeCloseTo(e.values[0]! * v[i]!, 10));
    expect(solveSPD([1, 2, 2, 1], [1, 1], 2)).toBeNull();
  });
  it('absolute orientation recovers a rigid transform', () => {
    const r = rng(3);
    const T: Rt = { R: randRot(r), t: [0.3, -1, 2] };
    const a: Vec3[] = Array.from({ length: 5 }, () => [gauss(r), gauss(r), gauss(r)]);
    const est = absoluteOrientation(a, a.map((p) => rtApply(T, p)));
    expect(rtDistance(est, T).dr).toBeLessThan(1e-9);
    expect(vnorm(vsub(est.t, T.t))).toBeLessThan(1e-9);
  });
});

describe('P3P / PnP', () => {
  it('quartic real roots', () => {
    // (x−1)(x+2)(x−3)(x²+1) → degree 5 not used; check (x−1)(x+2)(x−3)(x−0.5)
    const roots = realRoots([1, -2.5, -4, 8.5, -3]).sort((a, b) => a - b);
    expect(roots.map((x) => +x.toFixed(9))).toEqual([-2, 0.5, 1, 3]);
    expect(realRoots([1, 0, 1])).toEqual([]);
  });
  it('p3p finds the true pose among its solutions (random and planar points)', () => {
    const r = rng(4);
    let found = 0;
    const trials = 200;
    for (let k = 0; k < trials; k++) {
      const T = lookAtCV([gauss(r), 1.4 + 0.2 * gauss(r), 2 + gauss(r) * 0.3], [gauss(r) * 0.3, 0, gauss(r) * 0.3]);
      const planar = k % 2 === 0;
      const P: Vec3[] = [];
      while (P.length < 3) {
        const X: Vec3 = [gauss(r), planar ? 0 : gauss(r) * 0.5, gauss(r)];
        if (project(K, T, X)) P.push(X);
      }
      const f = P.map((X) => bearing(K, project(K, T, X)!)) as [Vec3, Vec3, Vec3];
      const sols = p3p(f, P as [Vec3, Vec3, Vec3]);
      if (sols.some((S) => rtDistance(S, T).dt < 1e-6 && rtDistance(S, T).dr < 1e-6)) found++;
    }
    expect(found / trials).toBeGreaterThan(0.97);
  });
  it('RANSAC + refinement with 40 % outliers and 0.5 px noise', () => {
    const r = rng(5);
    const T = lookAtCV([0.4, 1.3, 1.8], [0, 0, 0]);
    const corrs: Corr[] = [];
    while (corrs.length < 120) {
      const X: Vec3 = [gauss(r) * 1.5, Math.abs(gauss(r)) * (corrs.length % 3 ? 0 : 1), gauss(r) * 1.5];
      const p = project(K, T, X);
      if (!p || p.x < 0 || p.y < 0 || p.x > 320 || p.y > 240) continue;
      const out = corrs.length % 5 < 2;
      corrs.push({ X, p: out ? { x: r() * 320, y: r() * 240 } : { x: p.x + gauss(r) * 0.5, y: p.y + gauss(r) * 0.5 } });
    }
    const res = ransacPnP(K, corrs, { rng: rng(6) })!;
    expect(res).not.toBeNull();
    expect(rtDistance(res.T, T).dt).toBeLessThan(0.02);
    expect((rtDistance(res.T, T).dr * 180) / Math.PI).toBeLessThan(0.3);
    expect(res.nInliers).toBeGreaterThan(65);
    expect(res.conditioning).toBeGreaterThan(0);
  });
  it('refinePose converges from a perturbed guess; conditioning collapses for a single point cluster', () => {
    const r = rng(7);
    const T = lookAtCV([0, 1.4, 1.5], [0, 0, 0]);
    const spread: Corr[] = [];
    const cluster: Corr[] = [];
    while (spread.length < 60) {
      const X: Vec3 = [gauss(r), 0, gauss(r)];
      const p = project(K, T, X);
      if (p) spread.push({ X, p });
    }
    while (cluster.length < 60) {
      const X: Vec3 = [gauss(r) * 0.01, 0, gauss(r) * 0.01];
      cluster.push({ X, p: project(K, T, X)! });
    }
    const guess: Rt = { R: mmul(expSO3([0.03, -0.02, 0.04]), T.R), t: [T.t[0] + 0.05, T.t[1] - 0.04, T.t[2] + 0.06] };
    const a = refinePose(K, spread, guess);
    expect(rtDistance(a.T, T).dt).toBeLessThan(1e-6);
    const b = refinePose(K, cluster, guess);
    expect(b.conditioning).toBeLessThan(a.conditioning * 1e-3);
  });
});
