import { describe, expect, it } from 'vitest';
import {
  FrameError,
  angleDiff,
  apply,
  compose,
  frameFromTwoFloorPoints,
  invert,
  predictedReRegistrationRms,
  qFromYaw,
  qMul,
  qNormalize,
  qRotate,
  yawOf,
  type Pose,
  type Vec3,
} from '../src/math.ts';
import { gauss, rng } from '../../../bench/src/synthetic.ts';

const close = (a: Vec3, b: Vec3, eps = 1e-9) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, -Math.log10(eps)));

describe('quaternion conventions [x,y,z,w], right-handed, +Y up', () => {
  it('yaw +90° maps +X to −Z (counter-clockwise seen from above)', () => {
    close(qRotate(qFromYaw(Math.PI / 2), [1, 0, 0]), [0, 0, -1]);
    close(qRotate(qFromYaw(Math.PI / 2), [0, 0, -1]), [-1, 0, 0]);
  });
  it('yawOf inverts qFromYaw', () => {
    for (const a of [-3, -1, 0, 0.5, 2, 3.1]) expect(yawOf(qFromYaw(a))).toBeCloseTo(a);
  });
  it('Hamilton product composes rotations right-to-left', () => {
    const a = qFromYaw(0.3);
    const b = qNormalize([0.2, 0.1, -0.4, 0.9]);
    const v: Vec3 = [0.3, -1, 2];
    close(qRotate(qMul(a, b), v), qRotate(a, qRotate(b, v)));
  });
  it('angleDiff wraps', () => {
    expect(angleDiff(Math.PI - 0.1, -Math.PI + 0.1)).toBeCloseTo(-0.2);
  });
});

describe('poses', () => {
  const p: Pose = { t: [1, 2, 3], q: qNormalize([0.1, 0.7, -0.2, 0.6]) };
  const r: Pose = { t: [-0.5, 0, 4], q: qFromYaw(1.2) };
  it('inverse composes to identity', () => {
    const id = compose(p, invert(p));
    close(id.t, [0, 0, 0]);
    close(apply(id, [4, 5, 6]), [4, 5, 6]);
  });
  it('compose matches sequential application', () => {
    const v: Vec3 = [0.3, 0.2, -0.7];
    close(apply(compose(p, r), v), apply(p, apply(r, v)));
  });
});

describe('frameFromTwoFloorPoints', () => {
  it('puts R1 at origin and R2 on +X', () => {
    const r1: Vec3 = [1, -1.4, 2];
    const r2: Vec3 = [1 + 2 * Math.cos(0.7), -1.4, 2 - 2 * Math.sin(0.7)];
    const f = frameFromTwoFloorPoints(r1, r2);
    const back = invert(f);
    close(apply(back, r1), [0, 0, 0]);
    close(apply(back, r2), [2, 0, 0]);
  });
  it('is independent of the session origin (the core relocalization property)', () => {
    // Same physical room seen from two sessions with different, arbitrary origins.
    const roomR1: Vec3 = [0, 0, 0];
    const roomR2: Vec3 = [2.5, 0, 0];
    const target: Vec3 = [1.2, 0, 1.7];
    const sessionA: Pose = { t: [0.3, -1.5, -0.2], q: qFromYaw(0.4) };
    const sessionB: Pose = { t: [-2, -1.3, 1], q: qFromYaw(-2.2) };
    const fA = frameFromTwoFloorPoints(apply(sessionA, roomR1), apply(sessionA, roomR2));
    const anchorRoom = apply(invert(fA), apply(sessionA, target));
    const fB = frameFromTwoFloorPoints(apply(sessionB, roomR1), apply(sessionB, roomR2));
    close(apply(fB, anchorRoom), apply(sessionB, target));
  });
  it('rejects short baselines and non-level marks', () => {
    expect(() => frameFromTwoFloorPoints([0, 0, 0], [0.3, 0, 0])).toThrow(FrameError);
    expect(() => frameFromTwoFloorPoints([0, 0, 0], [2, 0.3, 0])).toThrow(/height/);
  });
});

describe('predictedReRegistrationRms', () => {
  it('is 2σ² at the origin and grows with perpendicular distance', () => {
    expect(predictedReRegistrationRms(0.01, 2, 0, 0)).toBeCloseTo(0.01 * Math.SQRT2);
    expect(predictedReRegistrationRms(0.01, 2, 1, 3)).toBeGreaterThan(predictedReRegistrationRms(0.01, 2, 1, 0));
    expect(predictedReRegistrationRms(0.01, 4, 1, 3)).toBeLessThan(predictedReRegistrationRms(0.01, 2, 1, 3));
  });
  it.each([
    [1, 2.5],
    [3, -1],
    [-0.5, 0.2],
  ])('matches a Monte Carlo simulation of noisy mark aiming at (%d, %d)', (x, z) => {
    const r = rng(7);
    const sigma = 0.01;
    const L = 2;
    const target: Vec3 = [x, 0, z];
    const N = 20000;
    let sq = 0;
    for (let i = 0; i < N; i++) {
      const r1: Vec3 = [gauss(r) * sigma, 0, gauss(r) * sigma];
      const r2: Vec3 = [L + gauss(r) * sigma, 0, gauss(r) * sigma];
      const f = frameFromTwoFloorPoints(r1, r2);
      const e = apply(f, target);
      sq += (e[0] - target[0]) ** 2 + (e[2] - target[2]) ** 2;
    }
    const mc = Math.sqrt(sq / N);
    const pred = predictedReRegistrationRms(sigma, L, x, z);
    expect(Math.abs(mc - pred) / pred).toBeLessThan(0.03);
  });
});
