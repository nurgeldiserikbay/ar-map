/**
 * Markerless start (issue #318), SYNTHETIC: scale from the accelerometer (accel-scale.ts)
 * and the tracker's floor start (TrackerConfig.markerless). Full numbers: npm run floorbench.
 */
import { describe, expect, it } from 'vitest';
import { AccelScale } from '../src/accel-scale.ts';
import { ImuBuffer, cameraFromDevice } from '../src/imu.ts';
import { cameraCenter, vscale, type Mat3 } from '../src/geometry.ts';
import { simulateImu } from '../sim/imu.ts';
import { Trajectory } from '../sim/trajectory.ts';
import { floorScenarios } from '../sim/floor-scenarios.ts';
import { runScenario } from '../sim/runner.ts';
import type { Scenario } from '../sim/scenarios.ts';

const sweep = new Trajectory([
  { t: 0, eye: [0, 1.3, 1.8], target: [0, 0, 0.3], roll: 0 },
  { t: 0.8, eye: [-0.3, 1.3, 1.8], target: [-0.3, 0, 0.3], roll: 0 },
  { t: 1.6, eye: [0.3, 1.3, 1.8], target: [0.3, 0, 0.3], roll: 0 },
  { t: 2.4, eye: [-0.3, 1.3, 1.8], target: [-0.3, 0, 0.3], roll: 0 },
  { t: 3.2, eye: [0.3, 1.3, 1.8], target: [0.3, 0, 0.3], roll: 0 },
  { t: 4.0, eye: [0, 1.3, 1.8], target: [0, 0, 0.3], roll: 0 },
]);

function feed(scaleTruth: number, offsetMs: number): { a: AccelScale; buf: ImuBuffer } {
  const buf = new ImuBuffer(20000);
  for (const x of simulateImu(sweep, { offsetMs, seed: 3 })) buf.push(x);
  const a = new AccelScale();
  for (let t = 0; t <= 4000; t += 50) {
    const T = sweep.at(t / 1000);
    // The visual map is the world shrunk by scaleTruth (metres per map unit).
    a.addFrame(t, { R: T.R, t: vscale(T.t, 1 / scaleTruth) });
  }
  return { a, buf };
}

describe('AccelScale', () => {
  it('measures the scale of a visual trajectory from the accelerometer during a sideways sweep', () => {
    const { a, buf } = feed(1.2, 30);
    const e = a.estimate(buf, 30, cameraFromDevice(0) as Mat3)!;
    expect(e).not.toBeNull();
    expect(Math.abs(e.scale / 1.2 - 1)).toBeLessThan(0.03);
    expect(e.sigma).toBeLessThan(0.05);
    expect(e.windows).toBeGreaterThanOrEqual(3);
  });

  it('finds the IMU time offset from the accelerometer alone (no rotation needed)', () => {
    const { a, buf } = feed(0.9, 60);
    const off = a.findOffset(buf, cameraFromDevice(0) as Mat3);
    expect(off).not.toBeNull();
    expect(Math.abs(off! - 60)).toBeLessThanOrEqual(15);
  });

  it('says nothing without motion', () => {
    const still = new Trajectory([
      { t: 0, eye: [0, 1.3, 1.8], target: [0, 0, 0.3], roll: 0 },
      { t: 4, eye: [0, 1.3, 1.8], target: [0, 0, 0.3], roll: 0 },
    ]);
    const buf = new ImuBuffer(20000);
    for (const x of simulateImu(still, { seed: 3 })) buf.push(x);
    const a = new AccelScale();
    for (let t = 0; t <= 4000; t += 50) a.addFrame(t, still.at(t / 1000));
    expect(a.estimate(buf, 30, cameraFromDevice(0) as Mat3)).toBeNull();
  });
});

const fsc = (name: string): Scenario => {
  const f = floorScenarios().find((x) => x.name === name)!;
  return { name: f.name, description: f.description, scene: f.scene, traj: f.traj, tracker: { markerless: true, ...f.tracker }, expect: { initializes: f.ready } };
};

describe('tracker: start without the marker', () => {
  it('starts from the floor, measures the scale while the phone sweeps, and is ready within 5 s', () => {
    const run = runScenario(fsc('floor-1.3m'), { fps: 15, maxSeconds: 6, imu: { seed: 1, rateHz: 25, offsetMs: 70 } });
    const first = run.frames.findIndex((f) => f.out.events.includes('floor-start'));
    expect(first).toBeGreaterThanOrEqual(0);
    expect(run.frames[first]!.out.start).toMatchObject({ mode: 'floor', phase: 'measuring', scaleSource: 'assumed' });
    const r = run.frames.find((f) => f.out.start.phase === 'ready');
    expect(r).toBeDefined();
    expect(r!.tMs).toBeLessThan(5000);
    expect(r!.out.start.scaleSource).toBe('imu');
    expect(r!.out.start.scaleSigma!).toBeLessThan(0.03);
    // Metric now: the camera height above the map floor matches the true 1.3 m (assumed was 1.25).
    expect(Math.abs(cameraCenter(r!.out.camFromMap!)[1] / 1.3 - 1)).toBeLessThan(0.05);
    // Before ready the hint asks for the sweep; after, none.
    expect(run.frames.slice(first, run.frames.indexOf(r!)).every((f) => f.out.start.hint === 'move-sideways' || f.out.start.hint === 'keep-moving')).toBe(true);
    expect(run.frames.at(-1)!.out.start.hint).toBeNull();
  }, 60_000);

  it('a marker lying on the floor, seen before ready, gives the scale at once', () => {
    const run = runScenario(fsc('floor-marker-scale'), { fps: 15, maxSeconds: 3, imu: { seed: 1 } });
    const r = run.frames.find((f) => f.out.start.phase === 'ready');
    expect(r).toBeDefined();
    expect(r!.out.start.scaleSource).toBe('marker');
    expect(r!.tMs).toBeLessThan(1500);
    expect(Math.abs(cameraCenter(r!.out.camFromMap!)[1] / 1.3 - 1)).toBeLessThan(0.03);
  }, 60_000);

  it('a plain floor is honestly not ready (no plane made up), with the low-texture hint', () => {
    const run = runScenario(fsc('floor-plain'), { fps: 10, maxSeconds: 4, imu: { seed: 1 } });
    expect(run.frames.every((f) => f.out.start.phase === 'searching' && !f.out.camFromMap)).toBe(true);
    expect(run.frames.at(-1)!.out.start.hint).toBe('low-texture');
  }, 60_000);

  it('without the IMU it does not start and says why', () => {
    const run = runScenario(fsc('floor-1.3m'), { fps: 10, maxSeconds: 2 });
    expect(run.frames.every((f) => f.out.state === 'initializing')).toBe(true);
    expect(run.frames.at(-1)!.out.start.hint).toBe('no-motion-sensors');
  }, 60_000);

  it('the marker start is unchanged: ready at once with the marker scale', () => {
    const s = fsc('floor-marker-scale');
    const run = runScenario({ ...s, tracker: { markerId: 7, markerSizeM: 0.3 } }, { fps: 10, maxSeconds: 1.5 });
    const p = run.frames.find((f) => f.out.camFromMap)!;
    expect(p.out.start).toMatchObject({ mode: 'marker', phase: 'ready', scaleSource: 'marker', scaleSigma: 0 });
  }, 60_000);
});
