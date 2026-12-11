/**
 * Gap 1: P0-07 visual odometry → sdk/web MarkerSpatialSession (STANDARD,
 * sdk-server-v1 provider input) → engine axes. SYNTHETIC frames rendered by
 * prototypes/visual-tracking/sim and run through the real detector and
 * tracker. The check is what a player sees: where a map point lands relative
 * to the engine camera, against ground truth computed without the SDK.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { runScenario, type RunResult } from '../../prototypes/visual-tracking/sim/runner.ts';
import { scenario } from '../../prototypes/visual-tracking/sim/scenarios.ts';
import type { Vec3 } from '../../sdk/web/src/index.ts';
import { camFromWorldOfGL } from '../../prototypes/visual-tracking/src/geometry.ts';
import { norm, quantile, sub, truthInEngineCamera, viaEngine } from './engine.ts';
import { driveSession } from './run.ts';

// Points on the floor and a wall of the simulated room, in the map (marker) frame.
const POINTS: Vec3[] = [
  [0.5, 0, -0.6],
  [1.2, 0.4, -2.2],
  [-0.4, 0, 0.3],
];

function errors(run: RunResult, steps: ReturnType<typeof driveSession>['steps']) {
  const errs: number[] = [];
  const far: number[] = []; // frames long after the marker left the view
  for (const s of steps) {
    if (!s.est || !s.camera) continue;
    for (const p of POINTS) {
      const e = norm(sub(viaEngine(s.est, s.camera, p), truthInEngineCamera(s.rec.gt, p)));
      errs.push(e);
      if (s.rec.out.sinceMarker.ms > 2000) far.push(e);
    }
  }
  void run;
  return { errs, far };
}

describe('VO → SDK session → engine (walk-1m, marker leaves the view for ~10 s)', () => {
  let run: RunResult;
  let out: ReturnType<typeof driveSession>;
  beforeAll(() => {
    // 20 fps as in the P0-07 bench; 10 fps with a large drift is checked below.
    run = runScenario(scenario('walk-1m'), { fps: 20 });
    out = driveSession(run.frames, { mapId: 'room', mapRevision: 'local' });
  });

  it('reports STANDARD with metric 6DoF and uncalibrated estimates', () => {
    const c = out.session.capabilities();
    expect(c.mode).toBe('STANDARD');
    expect(c.flags.metric6dof.status).toBe('available');
    const est = out.steps.find((s) => s.est)!.est!;
    expect(est).toMatchObject({ calibrated: false, covariance6: null, source: 'p0-07-vo' });
    expect(est.pose.parent.kind).toBe('session');
    expect(est.pose.child).toMatchObject({ kind: 'map', id: 'room' });
  });

  it('keeps the room pose while the marker is out of view (VO frames, not LIGHT freeze)', () => {
    const away = out.steps.filter((s) => s.rec.out.sinceMarker.ms > 2000);
    expect(away.length).toBeGreaterThan(30);
    const posed = away.filter((s) => s.est);
    expect(posed.length / away.length).toBeGreaterThan(0.9);
  });

  it('the SDK path adds no error: same point as the tracker pose without the SDK', () => {
    let n = 0;
    for (const st of out.steps) {
      if (!st.est || !st.camera || !st.rec.out.pose) continue;
      // Independent path: the tracker's display pose straight to a CV camera, no SDK, no engine conversion.
      const direct = camFromWorldOfGL(st.rec.out.pose);
      for (const p of POINTS) {
        const d = norm(sub(viaEngine(st.est, st.camera, p), truthInEngineCamera(direct, p)));
        expect(d).toBeLessThan(1e-9);
        n++;
      }
    }
    expect(n).toBeGreaterThan(600);
  });

  it('map points land where ground truth puts them relative to the engine camera', () => {
    const { errs, far } = errors(run, out.steps);
    expect(errs.length).toBeGreaterThan(600);
    // Regression guards on SYNTHETIC data, not accuracy claims.
    expect(quantile(errs, 0.5)).toBeLessThan(0.03);
    expect(quantile(errs, 0.95)).toBeLessThan(0.05);
    expect(Math.max(...errs)).toBeLessThan(0.1);
    expect(quantile(far, 0.5)).toBeLessThan(0.04);
  });

  it('every estimate is in the VO frame: content root is identity (session frame = map frame)', () => {
    for (const s of out.steps) {
      if (!s.est) continue;
      expect(norm(s.est.pose.t)).toBe(0);
    }
  });
});

describe('VO loss and recovery (interruption: no frames for a while)', () => {
  it('drops the pose on loss and opens a new epoch on recovery; no stale pose in between', () => {
    const run = runScenario(scenario('interruption'), { fps: 10 });
    const { steps, states } = driveSession(run.frames, { mapId: 'room', mapRevision: 'local', sessionId: 'vo' });
    const epochs = [...new Set(steps.filter((s) => s.est).map((s) => s.est!.sessionEpoch))];
    const lostAt = steps.findIndex((s) => s.rec.out.state === 'lost');
    if (lostAt < 0) {
      // The tracker bridged the gap without losing: one epoch, and the pose stayed correct.
      expect(epochs).toEqual(['vo#1']);
    } else {
      expect(states).toContain('lost');
      expect(epochs.length).toBeGreaterThanOrEqual(2);
      // Between loss and the next tracker pose the session emits nothing.
      const next = steps.findIndex((s, i) => i > lostAt && s.rec.out.pose !== null && s.rec.out.state === 'tracking');
      for (let i = lostAt; i < (next < 0 ? steps.length : next); i++) expect(steps[i]!.est).toBeNull();
    }
    const after = steps.filter((s) => s.est && s.est.sessionEpoch === epochs[epochs.length - 1]);
    expect(after.length).toBeGreaterThan(5);
    const errs = after.flatMap((s) => POINTS.map((p) => norm(sub(viaEngine(s.est!, s.camera!, p), truthInEngineCamera(s.rec.gt, p)))));
    expect(quantile(errs, 0.5)).toBeLessThan(0.05);
  });
});

describe('marker conflict (moved-marker: the printed marker was moved while away)', () => {
  it('while the tracker reports a conflict the session never claims tracking', () => {
    const run = runScenario(scenario('moved-marker'), { fps: 10 });
    const { steps } = driveSession(run.frames, { mapId: 'room', mapRevision: 'local' });
    const disputed = steps.filter((s) => s.rec.out.consistency === 'conflict');
    expect(disputed.length).toBeGreaterThan(5);
    expect(disputed.some((s) => s.est)).toBe(true);
    for (const s of disputed) {
      if (!s.est) continue;
      expect(s.est.tracking).toBe('limited');
      expect(s.est.consistency).toBe('conflict');
    }
    for (const s of steps) if (s.est?.tracking === 'tracking') expect(s.rec.out.consistency).not.toBe('conflict');
  });
});

describe('large drift corrected on reacquisition (walk-1m at 10 fps, ~16 cm drift)', () => {
  it('after the marker returns the SDK estimates are tracking and the points land right again', () => {
    const run = runScenario(scenario('walk-1m'), { fps: 10 });
    const { steps } = driveSession(run.frames, { mapId: 'room', mapRevision: 'local' });
    const re = steps.findIndex((s) => s.rec.out.events.includes('marker-reacquired'));
    expect(re).toBeGreaterThan(0);
    const late = steps.slice(re).filter((s) => s.rec.tMs > steps[re]!.rec.tMs + 500 && s.est);
    expect(late.length).toBeGreaterThan(10);
    expect(late.every((s) => s.est!.tracking === 'tracking')).toBe(true);
    const errs = late.flatMap((s) => POINTS.map((p) => norm(sub(viaEngine(s.est!, s.camera!, p), truthInEngineCamera(s.rec.gt, p)))));
    expect(Math.max(...errs)).toBeLessThan(0.06);
  });
});

describe('NEGATIVE: wrong marker', () => {
  it('never emits a pose: the session stays initializing, nothing is placed', () => {
    const run = runScenario(scenario('wrong-marker'), { fps: 10, maxSeconds: 6 });
    const { steps, states } = driveSession(run.frames, { mapId: 'room', mapRevision: 'local' });
    expect(steps.every((s) => s.est === null)).toBe(true);
    expect(states).toEqual([]);
    expect(steps.at(-1)!.state).toBe('initializing');
  });
});
