import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { poseToEngine, quatToEngine, vecToEngine, qRotate, type Quat, type Vec3 } from '../src/index.ts';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
type P = { t: Vec3; q: Quat };
const V: {
  poseToEngine: { id: string; rh: P; engine: P }[];
  pointThroughPose: { id: string; rh: P; pointRh: Vec3; sessionEngine: Vec3 }[];
} = JSON.parse(readFileSync(here('../../vectors/engine-frames-v1.json'), 'utf8'));
const F = JSON.parse(readFileSync(here('../../../tests/contracts/frame-vectors.json'), 'utf8'));
const close = (a: readonly number[], b: readonly number[], tol = 1e-9) => a.forEach((x, i) => expect(Math.abs(x - b[i]!)).toBeLessThanOrEqual(tol));
const sameRot = (a: Quat, b: Quat) => expect(Math.abs(Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]) - 1)).toBeLessThan(1e-12);
const apply = (p: P, v: Vec3): Vec3 => qRotate(p.q, v).map((x, k) => x + p.t[k]!) as Vec3;

describe('tests/contracts/frame-vectors.json (Unity rows = engine)', () => {
  it('local-to-unity', () => {
    const v = F.vectors.find((x: { id: string }) => x.id === 'local-to-unity');
    close(vecToEngine(v.input), v.expected);
  });
  it('yaw90-to-unity', () => {
    const v = F.vectors.find((x: { id: string }) => x.id === 'yaw90-to-unity');
    sameRot(quatToEngine(v.q), v.expected);
  });
});

describe('sdk/vectors/engine-frames-v1.json', () => {
  it.each(V.poseToEngine)('$id', (v) => {
    const e = poseToEngine(v.rh);
    close(e.t, v.engine.t);
    sameRot(e.q, v.engine.q);
  });
  it.each(V.pointThroughPose)('$id', (v) => {
    close(vecToEngine(apply(v.rh, v.pointRh)), v.sessionEngine);
    close(apply(poseToEngine(v.rh), vecToEngine(v.pointRh)), v.sessionEngine);
  });
});

describe('guards and properties', () => {
  it('refuses non-rigid poses', () => {
    expect(() => poseToEngine({ t: [0, 0, 0], q: [0, 0, 0, 2] })).toThrow(RangeError);
    expect(() => poseToEngine({ t: [NaN, 0, 0], q: [0, 0, 0, 1] })).toThrow(RangeError);
  });
  it('rh handedness is the identity', () => {
    const p: P = { t: [1, 2, 3], q: [0, Math.SQRT1_2, 0, Math.SQRT1_2] };
    expect(poseToEngine(p, 'rh')).toEqual(p);
  });
  it('S R S on random poses: engine pose of S p equals S of the RH result', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    for (let i = 0; i < 500; i++) {
      const raw: Quat = [rnd(), rnd(), rnd(), rnd()];
      const n = Math.hypot(...raw);
      const q = raw.map((x) => x / n) as Quat;
      const pose: P = { t: [rnd() * 10, rnd() * 10, rnd() * 10], q };
      const pt: Vec3 = [rnd(), rnd(), rnd()];
      close(apply(poseToEngine(pose), vecToEngine(pt)), vecToEngine(apply(pose, pt)), 1e-12);
    }
  });
});
