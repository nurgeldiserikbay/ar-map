import { describe, expect, it } from 'vitest';
import { MultiMarkerTracker } from '../src/tracker.ts';
import { norm, sub } from '../src/math.ts';
import { K640, cornersPx, lookAt, markerOnPlane } from './helpers.ts';
import { rng } from '../../../bench/src/synthetic.ts';

describe('MultiMarkerTracker', () => {
  it('converges a floor and a wall marker independently and ignores unknown ids', () => {
    const r = rng(3);
    const floor = markerOnPlane([0.2, 0, -0.9], [0, 1, 0], 0.3);
    const wall = markerOnPlane([-0.3, 1.2, -1.3], [0, 0, 1]);
    const t = new MultiMarkerTracker(10);
    const spec = (id: number) => (id === 1 ? { sizeM: 0.17, surface: 'floor' as const } : id === 2 ? { sizeM: 0.17, surface: 'wall' as const } : null);
    for (let i = 0; i < 30; i++) {
      const view = lookAt([0.05 * Math.sin(i), 1.35, 0.05 * Math.cos(i)], [0, 0.6, -1.1]);
      const dets = [
        { id: 1, corners: cornersPx(K640, view, floor, 0.17, 0.5, r), hammingDistance: 0 },
        { id: 2, corners: cornersPx(K640, view, wall, 0.17, 0.5, r), hammingDistance: 0 },
        { id: 9, corners: cornersPx(K640, view, wall, 0.17, 0.5, r), hammingDistance: 0 },
      ];
      t.push(dets, view, K640, spec, i * 100);
    }
    const c = t.converged(3000, 1000);
    expect(c.map((x) => x.obs.markerId).sort()).toEqual([1, 2]);
    const f = c.find((x) => x.obs.markerId === 1)!;
    const w = c.find((x) => x.obs.markerId === 2)!;
    expect(norm(sub(f.obs.sessionFromMarker.t, floor.t))).toBeLessThan(0.015);
    expect(norm(sub(w.obs.sessionFromMarker.t, wall.t))).toBeLessThan(0.02);
    t.reset(1);
    expect(t.converged(3000, 1000).map((x) => x.obs.markerId)).toEqual([2]);
  });
});
