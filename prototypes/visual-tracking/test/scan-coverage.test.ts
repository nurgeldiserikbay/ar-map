import { describe, expect, it } from 'vitest';
import { scanCoverage, scanHint, yawDeg } from '../src/scan-coverage.ts';
import { lookAtCV } from '../sim/trajectory.ts';
import type { Vec3 } from '../src/geometry.ts';

// Points on the four walls of a 6 × 7 m room (x ±3, z −4..3), 0.25 m grid.
const walls: Vec3[] = [];
for (let y = 0.125; y < 2.5; y += 0.25)
  for (let s = -3; s <= 3; s += 0.25) {
    walls.push([s, y, -4], [s, y, 3]);
    walls.push([-3, y, s - 0.5], [3, y, s - 0.5]);
  }

const H = 1.35;

describe('scan coverage', () => {
  it('yaw: 0 along −Z, +90 along +X', () => {
    expect(yawDeg([0, 0, -1])).toBeCloseTo(0);
    expect(yawDeg([1, 0, 0])).toBeCloseTo(90);
    expect(Math.abs(yawDeg([0, 0, 1]))).toBeCloseTo(180);
  });

  it('a scan of one wall from close covers one sector, near only, and asks to step back there', () => {
    const kfs = [-0.5, 0, 0.5].map((x) => lookAtCV([x, H, -2.8], [x, 1, -4]));
    const c = scanCoverage(kfs, walls);
    const s0 = c.sectors[0]!;
    expect(s0.views).toBe(3);
    expect(s0.near).toBe(true);
    expect(s0.far).toBe(false);
    expect(c.sectors.slice(1).every((s) => s.views === 0)).toBe(true);
    expect(c.score).toBeCloseTo((0.5 + 0.25) / 8);
    expect(scanHint(c, kfs[1]!).kind).toBe('step-back');
  });

  it('turns towards the nearest missing direction (right = towards +X when looking along −Z)', () => {
    const kfs = [-0.5, 0, 0.5].flatMap((x) => [lookAtCV([x, H, -2.8], [x, 1, -4]), lookAtCV([x, H, 2.5], [x, 1, -4])]);
    const c = scanCoverage(kfs, walls);
    expect(c.sectors[0]).toMatchObject({ near: true, far: true });
    // Looking a bit right of −Z: the nearest missing sector is to the right (+45°).
    const h = scanHint(c, lookAtCV([0, H, 0], [0.5, 1, -4]));
    expect(h.kind).toBe('turn-right');
    expect(h.sector).toBe(1);
    expect(h.turnDeg).toBeGreaterThan(0);
    const l = scanHint(c, lookAtCV([0, H, 0], [-0.5, 1, -4]));
    expect(l.kind).toBe('turn-left');
    expect(l.sector).toBe(7);
  });

  it('is done when every direction has near and far views; floor-only views do not count', () => {
    const kfs = [];
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const d: Vec3 = [Math.sin(a), 0, -Math.cos(a)];
      for (const back of [1.0, 2.8]) {
        // Stand `back` metres in front of the wall in direction d (inside the room), look at it.
        const hit = (() => {
          let t = 0;
          for (; t < 10; t += 0.01) {
            const p = [d[0] * t, 0, -0.5 + d[2] * t];
            if (Math.abs(p[0]!) >= 3 || p[2]! <= -4 || p[2]! >= 3) break;
          }
          return t;
        })();
        const tt = Math.max(0, hit - back);
        const eye: Vec3 = [d[0] * tt, H, -0.5 + d[2] * tt];
        kfs.push(lookAtCV(eye, [eye[0] + d[0], H - 0.1, eye[2] + d[2]]));
        kfs.push(lookAtCV([eye[0] + 0.1, H, eye[2]], [eye[0] + d[0] + 0.1, H - 0.1, eye[2] + d[2]]));
      }
    }
    const c = scanCoverage(kfs, walls);
    expect(c.score).toBeCloseTo(1);
    expect(scanHint(c, kfs[0]!).kind).toBe('done');
    const floor = scanCoverage([lookAtCV([0, H, 0], [0, 0, -0.1])], walls);
    expect(floor.sectors.every((s) => s.views === 0)).toBe(true);
  });

  it('no points in view → nothing counts (an empty map is not coverage)', () => {
    const c = scanCoverage([lookAtCV([0, H, 0], [0, 1, -4])], []);
    expect(c.score).toBe(0);
    expect(scanHint(c, lookAtCV([0, H, 0], [0, 1, -4])).kind).toBe('keep-looking');
  });
});
