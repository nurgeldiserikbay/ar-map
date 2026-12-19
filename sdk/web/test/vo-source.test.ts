import { describe, expect, it } from 'vitest';
import { MarkerSpatialSession, voCameraPose, voFrameSample, voReady, type PoseEstimate, type TrackingState, type VoOutput } from '../src/index.ts';

const cam = { t: [0.2, 1.3, 1.1] as [number, number, number], q: [0, 0, 0, 1] as [number, number, number, number] };
const out = (tMs: number, state: VoOutput['state'], consistency: VoOutput['consistency'] = 'unverified'): VoOutput => ({ tMs, state, consistency, pose: state === 'tracking' || state === 'limited' ? cam : null });

describe('voFrameSample', () => {
  it('maps tracker states to world tracking with the room fixed in the VO frame', () => {
    expect(voFrameSample(out(1, 'tracking'))).toEqual({ captureMonotonicMs: 1, world: 'tracking', fix: { kind: 'ok', sessionFromRoom: { t: [0, 0, 0], q: [0, 0, 0, 1] }, consistency: 'unverified' } });
    expect(voFrameSample(out(2, 'limited', 'consistent')).fix).toMatchObject({ kind: 'ok', consistency: 'consistent' });
    expect(voFrameSample(out(3, 'tracking', 'conflict')).fix).toEqual({ kind: 'conflict' });
    expect(voFrameSample(out(4, 'initializing'))).toEqual({ captureMonotonicMs: 4, world: 'limited', fix: { kind: 'none' } });
    expect(voFrameSample(out(5, 'lost'))).toEqual({ captureMonotonicMs: 5, world: 'lost', fix: { kind: 'none' } });
    const room = { t: [1, 0, 0] as [number, number, number], q: [0, 1, 0, 0] as [number, number, number, number] };
    expect(voFrameSample(out(6, 'tracking'), { roomInVo: room }).fix).toMatchObject({ kind: 'ok', sessionFromRoom: room });
    expect(() => voFrameSample(out(7, 'tracking'), { roomInVo: { t: [0, 0, 0], q: [0, 0, 0, 2] } })).toThrow();
    expect(voCameraPose(out(8, 'lost'))).toBeNull();
    expect(voCameraPose(out(9, 'tracking'))).toEqual(cam);
  });

  it('markerless start: no fix and no ready until the scale is measured, the camera pose meanwhile', () => {
    const start = (phase: 'searching' | 'measuring' | 'ready') => ({ mode: 'floor' as const, phase, scaleSource: phase === 'ready' ? ('imu' as const) : ('assumed' as const), scaleSigma: phase === 'ready' ? 0.02 : null, hint: phase === 'ready' ? null : 'move-sideways' });
    const m = { ...out(1, 'tracking'), start: start('measuring') };
    expect(voFrameSample(m)).toEqual({ captureMonotonicMs: 1, world: 'limited', fix: { kind: 'none' } });
    expect(voCameraPose(m)).toEqual(cam);
    expect(voReady(m)).toBe(false);
    const r = { ...out(2, 'tracking'), start: start('ready') };
    expect(voFrameSample(r).fix).toMatchObject({ kind: 'ok' });
    expect(voFrameSample(r).world).toBe('tracking');
    expect(voReady(r)).toBe(true);
    expect(voFrameSample({ ...out(3, 'lost'), start: start('measuring') }).world).toBe('lost');
    // Outputs without start info (older trackers, marker start) behave as before.
    expect(voReady(out(4, 'tracking'))).toBe(true);
    expect(voReady(out(5, 'initializing'))).toBe(false);
  });

  it('drives a STANDARD session: holds through marker loss, drops on VO loss, new epoch after', () => {
    const q: Array<() => void> = [];
    const s = new MarkerSpatialSession({ mapId: 'room', mapRevision: '1', worldTracking: true, source: 'p0-07-vo', sessionId: 'vo', schedule: (f) => q.push(f) });
    const poses: PoseEstimate[] = [];
    const states: TrackingState[] = [];
    s.subscribePose((p) => poses.push(p));
    s.subscribeState((x) => states.push(x));
    const feed = (o: VoOutput) => {
      s.push(voFrameSample(o));
      while (q.length) q.shift()!();
    };
    feed(out(0, 'initializing'));
    expect(poses).toHaveLength(0);
    feed(out(50, 'tracking'));
    // 2 s later, marker long gone, VO still tracking: the pose is still there (LIGHT would have dropped it).
    feed(out(2050, 'tracking'));
    feed(out(2100, 'lost'));
    feed(out(2150, 'initializing'));
    feed(out(2200, 'tracking'));
    expect(poses.map((p) => [p.captureMonotonicMs, p.sessionEpoch, p.source])).toEqual([
      [50, 'vo#1', 'p0-07-vo'],
      [2050, 'vo#1', 'p0-07-vo'],
      [2200, 'vo#2', 'p0-07-vo'],
    ]);
    expect(states).toEqual(['tracking', 'lost', 'tracking']);
  });
});
