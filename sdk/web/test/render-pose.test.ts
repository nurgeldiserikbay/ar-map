import { describe, expect, it } from 'vitest';
import { RenderPoseFilter, quatExp, quatLog, slerp } from '../src/render-pose.ts';
import type { Quat, RigidPose } from '../src/math.ts';

const yaw = (rad: number): Quat => [0, Math.sin(rad / 2), 0, Math.cos(rad / 2)];
const yawOf = (q: Quat) => 2 * Math.atan2(q[1], q[3]);
/** Camera moving at 0.5 m/s along x, turning at 60°/s about y. */
const truth = (tMs: number): RigidPose => ({ t: [0.0005 * tMs, 1.4, 0], q: yaw(((60 * Math.PI) / 180) * (tMs / 1000)) });

describe('quaternion helpers', () => {
  it('exp(log(q)) = q and slerp ends', () => {
    const q = yaw(1.2);
    const r = quatExp(quatLog(q));
    q.forEach((x, i) => expect(r[i]).toBeCloseTo(x, 12));
    expect(yawOf(slerp(yaw(0.2), yaw(0.6), 0.5))).toBeCloseTo(0.4, 12);
    expect(yawOf(slerp(yaw(0.2), yaw(0.6), 0))).toBeCloseTo(0.2, 12);
  });
});

describe('RenderPoseFilter', () => {
  it('predict: constant motion is drawn where it is at render time, not where it was', () => {
    const f = new RenderPoseFilter({ velocityAlpha: 1 });
    for (let t = 0; t <= 400; t += 66) f.push(t, truth(t), t + 40);
    const r = 396 + 40; // newest sample 396 ms, handed over at 436 ms, rendered at 436 ms
    const p = f.at(r)!;
    expect(p.t[0]).toBeCloseTo(truth(r).t[0], 9);
    expect(yawOf(p.q)).toBeCloseTo(yawOf(truth(r).q), 9);
  });

  it('hold lags behind by the latency and steps; interpolate is a period late', () => {
    const hold = new RenderPoseFilter({ mode: 'hold' });
    const interp = new RenderPoseFilter({ mode: 'interpolate' });
    for (let t = 0; t <= 400; t += 66) {
      hold.push(t, truth(t));
      interp.push(t, truth(t));
    }
    expect(hold.at(430)!.t[0]).toBeCloseTo(truth(396).t[0], 12);
    expect(interp.at(396)!.t[0]).toBeCloseTo(truth(330).t[0], 9);
    expect(interp.at(429)!.t[0]).toBeCloseTo(truth(363).t[0], 9);
  });

  it('never predicts further than maxHorizonMs past the newest sample', () => {
    const f = new RenderPoseFilter({ velocityAlpha: 1, maxHorizonMs: 50 });
    f.push(0, truth(0));
    f.push(100, truth(100));
    expect(f.at(5000)!.t[0]).toBeCloseTo(truth(150).t[0], 9);
  });

  it('a correction glides in instead of jumping, and the drawn pose settles on the tracker', () => {
    const f = new RenderPoseFilter({ correctionMs: 90 });
    const still = (x: number): RigidPose => ({ t: [x, 0, 0], q: [0, 0, 0, 1] });
    f.push(0, still(0));
    f.push(66, still(0));
    expect(f.at(100)!.t[0]).toBeCloseTo(0, 12);
    f.push(132, still(0.02), 140); // the tracker corrects by 2 cm
    expect(f.at(140)!.t[0]).toBeCloseTo(0, 6); // still where it was drawn: no jump
    let prev = 0;
    let maxStep = 0;
    for (let r = 141; r < 1000; r++) {
      if (r % 66 === 8) f.push(r - 8, still(0.02), r); // the tracker keeps seeing it there
      const x = f.at(r)!.t[0];
      maxStep = Math.max(maxStep, Math.abs(x - prev));
      prev = x;
    }
    expect(maxStep).toBeLessThan(0.002); // < 2 mm per render frame
    expect(prev).toBeCloseTo(0.02, 4);
  });

  it('a relocalisation jump is applied at once', () => {
    const f = new RenderPoseFilter({ velocityAlpha: 1 });
    f.push(0, { t: [0, 0, 0], q: [0, 0, 0, 1] });
    f.at(10);
    f.push(66, { t: [0.5, 0, 0], q: [0, 0, 0, 1] }, 70);
    expect(f.at(70)!.t[0]).toBeGreaterThan(0.49);
  });

  it('loss resets: nothing is drawn, and no velocity survives into the next start', () => {
    const f = new RenderPoseFilter({ velocityAlpha: 1 });
    f.push(0, truth(0));
    f.push(66, truth(66));
    f.push(132, null);
    expect(f.at(140)).toBeNull();
    f.push(500, truth(500));
    expect(f.at(540)!.t[0]).toBeCloseTo(truth(500).t[0], 12);
  });

  it('a long gap between samples restarts the velocity estimate', () => {
    const f = new RenderPoseFilter({ velocityAlpha: 1, gapMs: 250 });
    f.push(0, truth(0));
    f.push(1000, truth(1000));
    expect(f.at(1040)!.t[0]).toBeCloseTo(truth(1000).t[0], 12);
  });

  it('ignores duplicate and out-of-order samples', () => {
    const f = new RenderPoseFilter({ mode: 'hold' });
    f.push(100, truth(100));
    f.push(100, truth(900));
    f.push(50, truth(900));
    expect(f.at(120)!.t[0]).toBeCloseTo(truth(100).t[0], 12);
  });
});

describe('RenderPoseFilter with a gyroscope', () => {
  const RATE = (90 * Math.PI) / 180; // rad/s
  /** Turning at 90°/s about y until 400 ms, then standing still. */
  const yawAt = (tMs: number) => RATE * (Math.min(tMs, 400) / 1000);
  const omegaAt = (tMs: number): [number, number, number] => [0, tMs < 400 ? RATE : 0, 0];

  it('a sudden stop: the gyroscope stops the predicted turn, the sample velocity overshoots', () => {
    const plain = new RenderPoseFilter({ velocityAlpha: 1 });
    const gyro = new RenderPoseFilter({ velocityAlpha: 1 });
    for (let t = 0; t <= 600; t += 5) gyro.pushGyro(t, omegaAt(t));
    for (let t = 0; t <= 396; t += 66) {
      plain.push(t, { t: [0, 0, 0], q: yaw(yawAt(t)) });
      gyro.push(t, { t: [0, 0, 0], q: yaw(yawAt(t)) });
    }
    const r = 396 + 50;
    const deg = (x: number) => (x * 180) / Math.PI;
    expect(Math.abs(deg(yawOf(gyro.at(r)!.q) - yawAt(r)))).toBeLessThan(0.1);
    expect(Math.abs(deg(yawOf(plain.at(r)!.q) - yawAt(r)))).toBeGreaterThan(3);
  });

  it('stale gyroscope readings are not used', () => {
    const f = new RenderPoseFilter({ velocityAlpha: 1 });
    f.pushGyro(0, [0, 5, 0]); // only one old, wrong reading
    for (let t = 0; t <= 396; t += 66) f.push(t, truth(t));
    expect(yawOf(f.at(430)!.q)).toBeCloseTo(yawOf(truth(430).q), 9);
  });
});
