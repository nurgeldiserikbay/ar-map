import { describe, expect, it } from 'vitest';
import { ArMapSdkError, MarkerSpatialSession, type SpatialSession, type FrameSample, type PoseEstimate, type TrackingState } from '../src/index.ts';

const YAW90 = { t: [1, 0, -2] as [number, number, number], q: [0, Math.SQRT1_2, 0, Math.SQRT1_2] as [number, number, number, number] };
const ok = (t: number, world: FrameSample['world'] = 'tracking', pose = YAW90): FrameSample => ({ captureMonotonicMs: t, world, fix: { kind: 'ok', sessionFromRoom: pose, consistency: 'consistent' } });
const none = (t: number, world: FrameSample['world'] = 'tracking'): FrameSample => ({ captureMonotonicMs: t, world, fix: { kind: 'none' } });

function harness(worldTracking: boolean, freezeMs = 300) {
  const queue: Array<() => void> = [];
  const s = new MarkerSpatialSession({ mapId: 'room-1', mapRevision: 'r3', worldTracking, freezeMs, sessionId: 's1', schedule: (fn) => queue.push(fn) });
  const poses: PoseEstimate[] = [];
  const states: TrackingState[] = [];
  s.subscribePose((p) => poses.push(p));
  s.subscribeState((x) => states.push(x));
  const flush = () => {
    while (queue.length) queue.shift()!();
  };
  return { s, poses, states, flush, queue };
}

describe('capabilities', () => {
  it('reports STANDARD with world tracking and LIGHT marker-relative without', () => {
    const a = new MarkerSpatialSession({ mapId: 'm', mapRevision: '1', worldTracking: true });
    expect(a.capabilities().mode).toBe('STANDARD');
    expect(a.capabilities().flags.metric6dof.status).toBe('available');
    const b = new MarkerSpatialSession({ mapId: 'm', mapRevision: '1', worldTracking: false });
    const c = b.capabilities();
    expect([c.mode, c.submode]).toEqual(['LIGHT', 'marker-relative']);
    expect(c.flags.metric6dof.status).toBe('unavailable');
    expect(c.flags.depth.status).toBe('unavailable');
    expect(Object.keys(c.flags)).toHaveLength(11);
  });
  it('validates options', () => {
    expect(() => new MarkerSpatialSession({ mapId: '', mapRevision: '1', worldTracking: true })).toThrow(ArMapSdkError);
    expect(() => new MarkerSpatialSession({ mapId: 'm', mapRevision: '1', worldTracking: true, freezeMs: -1 })).toThrow(ArMapSdkError);
  });
});

describe('estimates', () => {
  it('carries frame refs, epoch, uncalibrated flags', () => {
    const h = harness(true);
    h.s.push(ok(10));
    h.flush();
    const p = h.poses[0]!;
    expect(p.pose.parent).toEqual({ kind: 'session', id: 's1', revision: '1', convention: 'ar-map/local-rh-y-up/v1' });
    expect(p.pose.child).toEqual({ kind: 'map', id: 'room-1', revision: 'r3', convention: 'ar-map/local-rh-y-up/v1' });
    expect(p).toMatchObject({ calibrated: false, covariance6: null, tracking: 'tracking', consistency: 'consistent', sessionEpoch: 's1#1', captureMonotonicMs: 10 });
    expect(p.observedDofs).toHaveLength(6);
    expect(h.states).toEqual(['tracking']);
  });
  it('latest wins: several frames before delivery give one event with the newest pose', () => {
    const h = harness(true);
    h.s.push(ok(1));
    h.s.push(ok(2, 'tracking', { t: [9, 0, 0], q: [0, 0, 0, 1] }));
    h.s.push(ok(3, 'tracking', { t: [5, 0, 0], q: [0, 0, 0, 1] }));
    expect(h.queue).toHaveLength(1);
    h.flush();
    expect(h.poses).toHaveLength(1);
    expect(h.poses[0]!.pose.t).toEqual([5, 0, 0]);
  });
  it('ignores stale, out-of-order and invalid samples', () => {
    const h = harness(true);
    expect(h.s.push(ok(5))).toBe(true);
    expect(h.s.push(ok(5))).toBe(false);
    expect(h.s.push(ok(4))).toBe(false);
    expect(h.s.push(ok(6, 'tracking', { t: [0, 0, 0], q: [0, 0, 0, 3] }))).toBe(false);
    expect(h.s.push({ ...ok(7), captureMonotonicMs: NaN })).toBe(false);
  });
});

describe('STANDARD', () => {
  it('holds the room while the world tracks, drops it on world loss, new epoch after', () => {
    const h = harness(true);
    h.s.push(ok(1));
    h.flush();
    h.s.push(none(2));
    h.flush();
    expect(h.poses.at(-1)!.tracking).toBe('tracking');
    h.s.push(none(3, 'limited'));
    h.flush();
    expect(h.poses.at(-1)!.tracking).toBe('limited');
    h.s.push(none(4, 'lost'));
    h.flush();
    expect(h.states.at(-1)).toBe('lost');
    const n = h.poses.length;
    h.s.push(none(5));
    h.flush();
    expect(h.poses.length).toBe(n); // no pose until a new fix
    h.s.push(ok(6));
    h.flush();
    expect(h.poses.at(-1)!.sessionEpoch).toBe('s1#2');
    expect(h.poses.at(-1)!.pose.parent.revision).toBe('2');
  });
  it('a pose queued before a loss is never delivered', () => {
    const h = harness(true);
    h.s.push(ok(1));
    h.s.push(none(2, 'lost'));
    h.flush();
    expect(h.poses).toHaveLength(0);
    expect(h.states).toEqual(['lost']);
  });
  it('conflict marks the held pose limited/conflict; nothing before the first fix', () => {
    const h = harness(true);
    h.s.push({ captureMonotonicMs: 1, world: 'tracking', fix: { kind: 'conflict' } });
    h.flush();
    expect(h.poses).toHaveLength(0);
    h.s.push(ok(2));
    h.s.push({ captureMonotonicMs: 3, world: 'tracking', fix: { kind: 'conflict' } });
    h.flush();
    expect(h.poses.at(-1)).toMatchObject({ tracking: 'limited', consistency: 'conflict' });
  });
});

describe('LIGHT (marker-relative)', () => {
  it('holds the last pose for freezeMs as limited, then lost; never extrapolates', () => {
    const h = harness(false, 300);
    h.s.push(ok(1000, 'none'));
    h.flush();
    h.s.push(none(1200, 'none'));
    h.flush();
    expect(h.poses.at(-1)).toMatchObject({ tracking: 'limited', captureMonotonicMs: 1000 });
    h.s.push(none(1301, 'none'));
    h.flush();
    expect(h.states.at(-1)).toBe('lost');
    const n = h.poses.length;
    h.s.push(none(1400, 'none'));
    h.flush();
    expect(h.poses.length).toBe(n);
    h.s.push(ok(1500, 'none'));
    h.flush();
    expect(h.poses.at(-1)!.sessionEpoch).toBe('s1#2');
  });
  it('tick() expires a held pose without camera frames', () => {
    const h = harness(false, 300);
    h.s.push(ok(0, 'none'));
    h.flush();
    h.s.tick(200);
    h.flush();
    expect(h.states.at(-1)).toBe('tracking');
    h.s.tick(301);
    h.flush();
    expect(h.states.at(-1)).toBe('lost');
  });
});

describe('contract', () => {
  it('MarkerSpatialSession is a SpatialSession', () => {
    const s: SpatialSession = new MarkerSpatialSession({ mapId: 'm', mapRevision: '1', worldTracking: true });
    expect(typeof s.localize).toBe('function');
  });
});

describe('lifecycle', () => {
  it('stop is idempotent, emits stopped once, no callbacks after', async () => {
    const h = harness(true);
    h.s.push(ok(1));
    await h.s.stop();
    await h.s.stop();
    h.flush();
    expect(h.states).toEqual(['stopped']);
    expect(h.poses).toHaveLength(0);
    expect(h.s.push(ok(2))).toBe(false);
    expect(h.s.subscribePose(() => {})).toBeTypeOf('function');
  });
  it('localize resolves with the next tracking estimate, cancels on abort and stop', async () => {
    const s = new MarkerSpatialSession({ mapId: 'm', mapRevision: '1', worldTracking: true });
    const p = s.localize({ mapId: 'm' });
    s.push(ok(1));
    await expect(p).resolves.toMatchObject({ tracking: 'tracking' });
    await expect(s.localize({ mapId: 'other' })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    const ac = new AbortController();
    const q = s.localize({}, ac.signal);
    ac.abort();
    await expect(q).rejects.toMatchObject({ code: 'CANCELLED' });
    const r = s.localize();
    await s.stop();
    await expect(r).rejects.toMatchObject({ code: 'CANCELLED' });
    await expect(s.localize()).rejects.toMatchObject({ code: 'CANCELLED' });
  });
  it('server-backed calls are typed UNSUPPORTED', async () => {
    const s = new MarkerSpatialSession({ mapId: 'm', mapRevision: '1', worldTracking: true });
    const pose = { parent: { kind: 'map' as const, id: 'm', revision: '1', convention: 'x' }, child: { kind: 'anchor' as const, id: 'a', revision: '1', convention: 'x' }, t: [0, 0, 0] as [number, number, number], q: [0, 0, 0, 1] as [number, number, number, number] };
    const calls = [
      s.createAnchor({ parent: pose.parent, t: pose.t, q: pose.q, idempotencyKey: 'k', scope: 'project' }),
      s.resolveAnchor('a'),
      s.nearbyAnchors({ scope: 'project', radiusM: 10 }),
      s.checkScene({}),
    ];
    for (const c of calls) await expect(c).rejects.toMatchObject({ code: 'UNSUPPORTED', retryable: false });
  });
});
