import { describe, expect, it } from 'vitest';
import { angleDiff, norm, qRotate, sub, yawOf, type Vec3 } from '../src/math.ts';
import { cornerRays, fitSurface, gravityFrameOfMarker } from '../src/surface.ts';
import { K640, cornersPx, lookAt, markerOnPlane, percentile } from './helpers.ts';
import { rng } from '../../../bench/src/synthetic.ts';

const SIZE = 0.17;
const deg = (r: number) => (r * 180) / Math.PI;
const tiltBetween = (a: Vec3, b: Vec3) => deg(Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))));

interface Case {
  name: string;
  surface: 'floor' | 'wall' | 'free';
  normal: Vec3;
  pos: Vec3;
  cam: Vec3;
}

const CASES: Case[] = [
  { name: 'floor', surface: 'floor', normal: [0, 1, 0], pos: [0.3, 0, -1.0], cam: [0, 1.3, 0] },
  { name: 'wall facing +Z', surface: 'wall', normal: [0, 0, 1], pos: [0.2, 1.4, -1.2], cam: [0, 1.4, 0] },
  { name: 'wall at 35° yaw, seen obliquely', surface: 'wall', normal: [Math.sin(0.6), 0, Math.cos(0.6)], pos: [-0.3, 1.2, -1.0], cam: [0.3, 1.5, 0] },
  { name: 'desk slope 30°', surface: 'free', normal: [0, Math.cos(0.52), Math.sin(0.52)], pos: [0, 0.8, -0.6], cam: [0, 1.4, 0] },
];

describe('fitSurface — exact corners', () => {
  for (const c of CASES) {
    it(`recovers a marker on a ${c.name}`, () => {
      const view = lookAt(c.cam, c.pos);
      const truth = markerOnPlane(c.pos, c.normal, 0.4);
      const px = cornersPx(K640, view, truth, SIZE);
      const fit = fitSurface(c.surface, view.t, cornerRays(view, K640, px), SIZE);
      expect(norm(sub(fit.frameFromMarker.t, c.pos))).toBeLessThan(1e-3);
      expect(tiltBetween(qRotate(fit.frameFromMarker.q, [0, 0, 1]), c.normal)).toBeLessThan(0.2);
      const xTrue = qRotate(truth.q, [1, 0, 0]);
      const xFit = qRotate(fit.frameFromMarker.q, [1, 0, 0]);
      expect(norm(sub(xTrue, xFit))).toBeLessThan(5e-3);
      expect(fit.residualM).toBeLessThan(1e-4);
    });
  }

  it('rejects a tilted marker when told it is on the floor', () => {
    const view = lookAt([0, 1.3, 0], [0, 0.3, -0.8]);
    const truth = markerOnPlane([0, 0.3, -0.8], [0, Math.cos(0.8), Math.sin(0.8)]);
    const px = cornersPx(K640, view, truth, SIZE);
    expect(() => fitSurface('floor', view.t, cornerRays(view, K640, px), SIZE)).toThrow(/square/);
  });

  it('gravityFrameOfMarker is level and follows the marker heading', () => {
    const truth = markerOnPlane([1, 1.5, -2], [Math.sin(0.6), 0, Math.cos(0.6)]);
    const g = gravityFrameOfMarker(truth);
    expect(qRotate(g.q, [0, 1, 0])[1]).toBeCloseTo(1, 9);
    const x = qRotate(truth.q, [1, 0, 0]);
    expect(Math.abs(angleDiff(yawOf(g.q), Math.atan2(-x[2], x[0])))).toBeLessThan(1e-9);
  });
});

/**
 * Conditioning with 0.5 px corner noise, 640×480 f=500, 17 cm marker at ~1.2 m.
 * These are the numbers quoted in the docs; the assertions keep them honest.
 */
describe('fitSurface — noise conditioning (0.5 px)', () => {
  const N = 300;
  for (const c of CASES) {
    it(`${c.name}: position and tilt spread`, () => {
      const r = rng(42);
      const view = lookAt(c.cam, c.pos);
      const truth = markerOnPlane(c.pos, c.normal, 0.4);
      const pos: number[] = [];
      const tilt: number[] = [];
      let failed = 0;
      for (let i = 0; i < N; i++) {
        const px = cornersPx(K640, view, truth, SIZE, 0.5, r);
        try {
          const fit = fitSurface(c.surface, view.t, cornerRays(view, K640, px), SIZE);
          pos.push(norm(sub(fit.frameFromMarker.t, c.pos)));
          tilt.push(tiltBetween(qRotate(fit.frameFromMarker.q, [0, 0, 1]), c.normal));
        } catch {
          failed++;
        }
      }
      const p95pos = percentile(pos, 95);
      const p95tilt = percentile(tilt, 95);
      // eslint-disable-next-line no-console
      console.log(`[surface] ${c.name}: pos p95 ${(p95pos * 100).toFixed(2)} cm, tilt p95 ${p95tilt.toFixed(1)}°, rejected ${failed}/${N}`);
      if (c.surface === 'floor') {
        expect(p95pos).toBeLessThan(0.035); // measured 2.5 cm: single-frame depth-from-scale at ~1.6 m
        expect(p95tilt).toBeLessThan(1e-3);
      } else {
        // Measured 2026-12-11: wall 1.2–1.6 cm / 4–8°, 30° slope 0.8 cm / 3.4°.
        expect(p95pos).toBeLessThan(0.025);
        expect(p95tilt).toBeLessThan(12);
      }
      expect(failed).toBeLessThan(N * 0.05);
    });
  }
});
