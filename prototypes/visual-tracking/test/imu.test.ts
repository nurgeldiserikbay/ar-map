/**
 * IMU axes, gyroscope integration, camera ↔ IMU time offset and the inertial
 * filter, on SYNTHETIC streams from ground-truth trajectories (sim/imu.ts).
 */
import { describe, expect, it } from 'vitest';
import { gauss, rng } from '../../../bench/src/synthetic.ts';
import { cameraCenter, expSO3, mdet, mmul, mT, mvec, rotAngle, vnorm, vsub, type Rt, type Vec3 } from '../src/geometry.ts';
import { GravityEstimator, ImuBuffer, TimeOffsetEstimator, cameraFromDevice, rotateCamByGyro } from '../src/imu.ts';
import { InertialFilter } from '../src/vio.ts';
import { simulateImu, simulatedBiases } from '../sim/imu.ts';
import { scenario } from '../sim/scenarios.ts';
import { GaitTrajectory } from '../sim/trajectory.ts';

const traj = scenario('walk-1m').traj;
const deg = (r: number) => (r * 180) / Math.PI;

describe('device axes', () => {
  it('portrait: camera x = device x, camera y = −device y, camera z = −device z', () => {
    expect(cameraFromDevice(0)).toEqual([1, -0, 0, -0, -1, 0, 0, 0, -1]);
    for (const a of [0, 90, 180, 270]) expect(mdet(cameraFromDevice(a))).toBeCloseTo(1, 12);
  });
  it('landscape (top of the phone to the left): image right = device −y', () => {
    const R = cameraFromDevice(90);
    expect(mvec(R, [0, -1, 0])).toEqual([1, 0, 0].map((x) => expect.closeTo(x, 9)));
    // device +x (now pointing up) is image −y
    expect(mvec(R, [1, 0, 0])).toEqual([0, -1, 0].map((x) => expect.closeTo(x, 9)));
  });
});

describe('gyroscope integration', () => {
  it('reproduces the true camera rotation (no noise, no bias, no offset)', () => {
    const buf = new ImuBuffer(1e9);
    for (const s of simulateImu(traj, { gyroNoise: 0, accelNoise: 0, gyroBias: 0, accelBias: 0, offsetMs: 0, jitterMs: 0, rateHz: 200 })) buf.push(s);
    const Rcd = cameraFromDevice(0);
    for (const [a, b] of [
      [4, 4.5],
      [6, 7],
      [9, 9.3],
    ] as const) {
      const dR = buf.integrateGyro(a * 1000, b * 1000)!;
      const pred = rotateCamByGyro(traj.at(a).R, dR, Rcd);
      expect(deg(rotAngle(mmul(pred, mT(traj.at(b).R))))).toBeLessThan(0.3);
    }
  });
});

describe('camera ↔ IMU time offset', () => {
  it('finds a 30 ms offset and the gyroscope bias from visual rotations', () => {
    const buf = new ImuBuffer(1e9);
    for (const s of simulateImu(traj)) buf.push(s);
    const est = new TimeOffsetEstimator();
    const Rcd = cameraFromDevice(0);
    let prev: { t: number; R: number[] } | null = null;
    let e = null;
    for (let t = 0; t < 14; t += 0.05) {
      // Visual rotation with 0.1° noise.
      const R = traj.at(t).R;
      if (prev) est.addVisual(prev.t, prev.R, t * 1000, R, Rcd);
      prev = { t: t * 1000, R };
      e = est.update(buf, t * 1000);
    }
    expect(e).not.toBeNull();
    expect(e!.confident).toBe(true);
    expect(Math.abs(e!.offsetMs - 30)).toBeLessThan(5);
    // The reported 1σ is honest: small, and the true offset within 3σ.
    expect(e!.sigmaMs).toBeLessThan(12);
    expect(Math.abs(e!.offsetMs - 30)).toBeLessThan(3 * e!.sigmaMs + 1);
    const { bg } = simulatedBiases();
    expect(vnorm(vsub(e!.bias, bg))).toBeLessThan(0.004);
  });

  it('finds a 300 ms offset (outside the first ±120 ms search) with the wide search', () => {
    const buf = new ImuBuffer(1e9);
    for (const s of simulateImu(traj, { offsetMs: 300 })) buf.push(s);
    const est = new TimeOffsetEstimator();
    const Rcd = cameraFromDevice(0);
    let prev: { t: number; R: number[] } | null = null;
    let e = null;
    for (let t = 0; t < 14; t += 0.05) {
      const R = traj.at(t).R;
      if (prev) est.addVisual(prev.t, prev.R, t * 1000, R, Rcd);
      prev = { t: t * 1000, R };
      e = est.update(buf, t * 1000);
    }
    expect(e?.confident).toBe(true);
    expect(Math.abs(e!.offsetMs - 300)).toBeLessThan(5);
  });

  /** First confident estimate on a slow walk with visual rotations that wander like a tracked pose. */
  const slowWalk = (offsetMs: number, seed: number, opts: Partial<TimeOffsetEstimator['opts']> = {}) => {
    const walk = new GaitTrajectory(scenario('twin-walls').traj.waypoints);
    const imu = simulateImu(walk, { offsetMs, seed });
    const buf = new ImuBuffer(1e9);
    const est = new TimeOffsetEstimator({ ...new TimeOffsetEstimator().opts, ...opts });
    const Rcd = cameraFromDevice(0);
    const r = rng(seed);
    const sigma = (0.15 * Math.PI) / 180;
    let err: Vec3 = [0, 0, 0];
    let k = 0;
    for (let t = 0; t <= walk.duration; t += 1 / 15) {
      while (k < imu.length && imu[k]!.tMs <= t * 1000 + offsetMs + 20) buf.push(imu[k++]!);
      err = err.map((x) => 0.9 * x + 0.44 * sigma * gauss(r)) as Vec3;
      est.addFrame(t * 1000, mmul(expSO3(err), walk.at(t).R), Rcd);
      const e = est.update(buf, t * 1000);
      if (e?.confident) return { t, e };
    }
    return null;
  };

  it('a slow walk syncs early: a wider 1σ is enough when it costs little rotation', () => {
    for (const seed of [2, 3, 4, 5]) {
      const hit = slowWalk(30, seed);
      expect(hit, `seed ${seed}`).not.toBeNull();
      expect(hit!.t).toBeLessThan(6);
      expect(Math.abs(hit!.e.offsetMs - 30)).toBeLessThan(10);
      // With the 12 ms limit alone the tracker walks on without the gyroscope.
      expect(slowWalk(30, seed, { slowSigmaMs: 0 })?.t ?? Infinity).toBeGreaterThan(9);
    }
  });

  it('an offset outside every search range is never accepted', () => {
    for (const offsetMs of [700, 2000]) for (const seed of [1, 2, 3]) expect(slowWalk(offsetMs, seed)).toBeNull();
  });
});

describe('inertial filter (ESKF)', () => {
  it('carries the pose through a 1 s visual outage', () => {
    const imu = simulateImu(traj);
    const Rcd = cameraFromDevice(0);
    const f = new InertialFilter(Rcd);
    const grav = new GravityEstimator();
    const offset = 30;
    let k = 0;
    const T = (t: number): Rt => traj.at(t);
    let worst = 0;
    for (let i = 0; i <= 14 * 20; i++) {
      const t = i / 20;
      const tMs = t * 1000;
      // IMU samples delivered so far (stamped later by the offset; the filter gets camera-clock times).
      while (k < imu.length && imu[k]!.tMs <= tMs) {
        const s = imu[k++]!;
        const tc = s.tMs - offset;
        if (!f.gravity) grav.add(s.accel, mmul(mT(T(tc / 1000).R), Rcd), s.gyro);
        f.addImu({ ...s, tMs: tc });
      }
      if (!f.gravity && grav.gravity) f.gravity = grav.gravity;
      const outage = t >= 9 && t < 10;
      if (outage) {
        const p = f.predict(tMs);
        expect(p).not.toBeNull();
        worst = Math.max(worst, vnorm(vsub(cameraCenter(p!.T), cameraCenter(T(t)))));
      } else f.addVisual({ tMs, T: T(t), sigmaP: 0.005, sigmaTh: 0.004 });
    }
    expect(f.initialized).toBe(true);
    expect(worst).toBeLessThan(0.06);
  });
});

describe('gyroscope bias vs visual drift', () => {
  /**
   * Visual poses from the map alone that rotate slowly away from the truth
   * (0.6°/s, like VO drift) look like a gyroscope bias. Anchored updates may
   * learn the bias; unanchored ones must leave it alone, so the gyroscope stays
   * an independent check.
   */
  const run = (anchored: boolean) => {
    const imu = simulateImu(traj);
    const Rcd = cameraFromDevice(0);
    const f = new InertialFilter(Rcd);
    const { bg } = simulatedBiases();
    f.initialGyroBias = [...bg] as [number, number, number];
    f.initialGyroBiasSigma = 0.002;
    const grav = new GravityEstimator();
    const offset = 30;
    let k = 0;
    const drift = (0.6 * Math.PI) / 180; // rad/s about the vertical
    for (let i = 0; i <= 14 * 20; i++) {
      const t = i / 20;
      const tMs = t * 1000;
      const truth = traj.at(t);
      while (k < imu.length && imu[k]!.tMs <= tMs) {
        const s = imu[k++]!;
        const tc = s.tMs - offset;
        if (!f.gravity) grav.add(s.accel, mmul(mT(traj.at(tc / 1000).R), Rcd), s.gyro);
        f.addImu({ ...s, tMs: tc });
      }
      if (!f.gravity && grav.gravity) f.gravity = grav.gravity;
      // Drifting visual pose: world frame slowly rotated about Y after t = 4 s.
      const a = Math.max(0, t - 4) * drift;
      const Ry = [Math.cos(a), 0, Math.sin(a), 0, 1, 0, -Math.sin(a), 0, Math.cos(a)];
      const T: Rt = { R: mmul(truth.R, mT(Ry)), t: truth.t };
      f.addVisual({ tMs, T, sigmaP: 0.01, sigmaTh: (0.5 * Math.PI) / 180, anchored: t < 4 ? true : anchored });
    }
    return vnorm(vsub(f.biases!.bg, bg));
  };

  it('unanchored (map-only) updates do not pull the bias toward the drift', () => {
    const consider = run(false);
    const learned = run(true);
    expect(consider).toBeLessThan(0.002);
    // Control: treating the drifting poses as absolute does corrupt the bias.
    expect(learned).toBeGreaterThan(consider * 2);
  });
});
