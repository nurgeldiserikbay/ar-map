import { describe, expect, it } from 'vitest';
import { FocalEstimator, focalEquations, hfovDeg, intrinsicsFromHfov, PRIOR_HFOV_DEG, priorIntrinsics } from '../src/intrinsics.ts';
import { cornersPx, lookAt, markerOnPlane } from './helpers.ts';
import { rng } from '../../../bench/src/synthetic.ts';
import type { Intrinsics } from '../src/pose.ts';

const W = 640;
const H = 480;
const fTrue = 540; // ≈ 61.3° HFOV, deliberately not the prior
const K: Intrinsics = { fx: fTrue, fy: fTrue, cx: W / 2, cy: H / 2, width: W, height: H };
const SIZE = 0.17;

/** Camera 0.6–1.0 m from a floor marker, viewing angle from vertical `tiltDeg`, arbitrary azimuth. */
function view(tiltDeg: number, az: number, dist: number) {
  const t = (tiltDeg * Math.PI) / 180;
  const at: [number, number, number] = [dist * Math.sin(t) * Math.sin(az), dist * Math.cos(t), dist * Math.sin(t) * Math.cos(az)];
  return lookAt(at, [0, 0, 0]);
}

describe('intrinsicsFromHfov', () => {
  it('round-trips the field of view', () => {
    expect(hfovDeg(intrinsicsFromHfov(1280, 720, 70))).toBeCloseTo(70, 9);
  });
});

describe('priorIntrinsics', () => {
  it('puts the prior FOV on the long side, so landscape and portrait of one camera share f', () => {
    const land = priorIntrinsics(426, 320);
    const port = priorIntrinsics(320, 426);
    expect(hfovDeg(land)).toBeCloseTo(PRIOR_HFOV_DEG, 6);
    expect(port.fx).toBeCloseTo(land.fx, 9);
    // Portrait: the horizontal (short) side sees a narrower angle, about 51° for a 4:3 sensor.
    expect(hfovDeg(port)).toBeGreaterThan(49);
    expect(hfovDeg(port)).toBeLessThan(53);
    expect(port.cx).toBe(160);
    expect(port.cy).toBe(213);
  });
});

describe('focalEquations', () => {
  it('are satisfied exactly by w = 1/f² for noiseless corners', () => {
    const marker = markerOnPlane([0, 0, 0], [0, 1, 0], 0.3);
    const px = cornersPx(K, view(40, 0.7, 0.8), marker, SIZE);
    const { A, b } = focalEquations(px, W, H);
    const w = 1 / (fTrue / W) ** 2;
    expect(A[0]! * w - b[0]!).toBeCloseTo(0, 6);
    expect(A[1]! * w - b[1]!).toBeCloseTo(0, 6);
  });
});

describe('FocalEstimator', () => {
  it('stays on the prior for fronto-parallel views (no information)', () => {
    const e = new FocalEstimator();
    const marker = markerOnPlane([0, 0, 0], [0, 1, 0]);
    for (let i = 0; i < 30; i++) e.add(cornersPx(K, view(0.5, i, 0.7), marker, SIZE), W, H);
    const est = e.estimate();
    expect(est.fromPrior).toBe(true);
    expect(hfovDeg(e.intrinsics(W, H))).toBeCloseTo(65, 6);
  });

  // Measured 2026-12-11 (50 trials each): 20 views p95 ≈ 5 %, 60 views p95 ≈ 3 %.
  for (const [views, limit] of [
    [20, 0.07],
    [60, 0.04],
  ] as const) {
    it(`recovers f from ${views} tilted views with 0.5 px noise (p95 < ${limit * 100} %)`, () => {
      const r = rng(7);
      const errs: number[] = [];
      for (let trial = 0; trial < 50; trial++) {
        const e = new FocalEstimator();
        for (let i = 0; i < views; i++) {
          const marker = markerOnPlane([0, 0, 0], [0, 1, 0], r() * 6);
          const v = view(25 + r() * 30, r() * 6.28, 0.6 + r() * 0.4);
          e.add(cornersPx(K, v, marker, SIZE, 0.5, r), W, H);
        }
        const est = e.estimate();
        expect(est.fromPrior).toBe(false);
        errs.push(Math.abs(est.fOverWidth * W - fTrue) / fTrue);
      }
      errs.sort((a, b) => a - b);
      const p95 = errs[Math.ceil(0.95 * errs.length) - 1]!;
      // eslint-disable-next-line no-console
      console.log(`[focal] ${views} views, 0.5 px: |Δf|/f p50 ${(errs[25]! * 100).toFixed(2)} %, p95 ${(p95 * 100).toFixed(2)} %`);
      expect(p95).toBeLessThan(limit);
    });
  }
});
