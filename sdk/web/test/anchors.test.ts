/**
 * Anchor wiring of the web session (sdk-server-v1 §2) against a fake
 * transport of the reference client's shape. The real client and server are
 * exercised end to end in tests/integration.
 */
import { describe, expect, it } from 'vitest';
import { anchorPoseFromSession, composePose, MarkerSpatialSession, type AnchorRecord, type AnchorTransport, type MapContext, type PoseEstimate } from '../src/index.ts';

const ctx: MapContext = { spaceId: 's', mapId: 'm', frameId: 'f', mapRevision: 'r2', generation: 2 };
const record = (id: string, t: [number, number, number], over: Partial<AnchorRecord> = {}): AnchorRecord => ({
  id,
  pose: { parent: { kind: 'map', id: 'f', revision: 'r2', convention: 'ar-map/local-rh-y-up/v1' }, child: { kind: 'anchor', id, revision: 'r1', convention: 'ar-map/local-rh-y-up/v1' }, t, q: [0, 0, 0, 1] },
  createdRevision: 'r1',
  mapRevision: 'r2',
  generation: 2,
  covariance6: null,
  ...over,
});

function fake(over: Partial<AnchorTransport> = {}): AnchorTransport & { created: unknown[] } {
  const created: unknown[] = [];
  return {
    created,
    create: async (input) => {
      created.push(input);
      return { anchorId: 'a1', replayed: false };
    },
    resolve: async (id) => record(id, [1, 2, 3]),
    ...over,
  };
}

describe('anchors through the session', () => {
  it('creates with T_map_from_anchor, reads back and reports sharedAnchors', async () => {
    const tr = fake();
    const s = new MarkerSpatialSession({ context: ctx, anchors: tr, worldTracking: true });
    expect(s.capabilities().flags.sharedAnchors.status).toBe('available');
    const a = await s.createAnchor({ t: [1, 2, 3], q: [0, 0, 0, 1], idempotencyKey: 'k1' });
    expect(tr.created).toEqual([{ idempotencyKey: 'k1', t: [1, 2, 3], q: [0, 0, 0, 1] }]);
    expect(a.id).toBe('a1');
    expect(a.pose.parent).toMatchObject({ kind: 'map', id: 'f', revision: 'r2' });
  });

  it('the map FrameRef of estimates is frameId, not mapId', async () => {
    const queue: Array<() => void> = [];
    const s = new MarkerSpatialSession({ context: ctx, worldTracking: true, schedule: (f) => queue.push(f) });
    const got: PoseEstimate[] = [];
    s.subscribePose((p) => got.push(p));
    s.push({ captureMonotonicMs: 1, world: 'tracking', fix: { kind: 'ok', sessionFromRoom: { t: [0, 0, 0], q: [0, 0, 0, 1] }, consistency: 'unverified' } });
    while (queue.length) queue.shift()!();
    expect(got[0]!.pose.child).toMatchObject({ kind: 'map', id: 'f', revision: 'r2' });
  });

  it('rejects a record of another map state as REVISION_MISMATCH', async () => {
    for (const bad of [{ mapRevision: 'r3' }, { generation: 3 }, { pose: { ...record('a1', [0, 0, 0]).pose, parent: { kind: 'map' as const, id: 'other', revision: 'r2', convention: 'x' } } }]) {
      const s = new MarkerSpatialSession({ context: ctx, anchors: fake({ resolve: async (id) => record(id, [0, 0, 0], bad) }), worldTracking: true });
      await expect(s.resolveAnchor('a1')).rejects.toMatchObject({ code: 'REVISION_MISMATCH' });
    }
  });

  it('maps transport error codes, including NOT_FOUND, and keeps retryable', async () => {
    const err = (code: string, retryable = false) => Object.assign(new Error(code), { code, retryable });
    const s1 = new MarkerSpatialSession({ context: ctx, anchors: fake({ resolve: async () => Promise.reject(err('NOT_FOUND')) }), worldTracking: true });
    await expect(s1.resolveAnchor('a1')).rejects.toMatchObject({ code: 'NOT_FOUND', retryable: false });
    const s2 = new MarkerSpatialSession({ context: ctx, anchors: fake({ create: async () => Promise.reject(err('RATE_LIMITED', true)) }), worldTracking: true });
    await expect(s2.createAnchor({ t: [0, 0, 0], q: [0, 0, 0, 1], idempotencyKey: 'k' })).rejects.toMatchObject({ code: 'RATE_LIMITED', retryable: true });
    const s3 = new MarkerSpatialSession({ context: ctx, anchors: fake({ resolve: async () => Promise.reject(new TypeError('boom')) }), worldTracking: true });
    await expect(s3.resolveAnchor('a1')).rejects.toMatchObject({ code: 'INTERNAL' });
  });

  it('stop() aborts the request in flight and the call ends CANCELLED', async () => {
    let seen: AbortSignal | undefined;
    const tr = fake({
      resolve: (_id, signal) =>
        new Promise((_ok, no) => {
          seen = signal;
          signal?.addEventListener('abort', () => no(Object.assign(new Error('x'), { code: 'CANCELLED' })));
        }),
    });
    const s = new MarkerSpatialSession({ context: ctx, anchors: tr, worldTracking: true });
    const p = s.resolveAnchor('a1');
    await s.stop();
    expect(seen?.aborted).toBe(true);
    await expect(p).rejects.toMatchObject({ code: 'CANCELLED' });
    await expect(s.resolveAnchor('a1')).rejects.toMatchObject({ code: 'CANCELLED' });
  });

  it('validates context, input and the caller signal', async () => {
    expect(() => new MarkerSpatialSession({ context: { ...ctx, generation: -1 }, worldTracking: true })).toThrow();
    expect(() => new MarkerSpatialSession({ context: ctx, mapId: 'other', worldTracking: true })).toThrow();
    expect(() => new MarkerSpatialSession({ mapId: 'm', mapRevision: '1', anchors: fake(), worldTracking: true })).toThrow();
    const s = new MarkerSpatialSession({ context: ctx, anchors: fake(), worldTracking: true });
    await expect(s.createAnchor({ t: [0, 0, 0], q: [0, 0, 0, 2], idempotencyKey: 'k' })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await expect(s.createAnchor({ t: [0, 0, 0], q: [0, 0, 0, 1], idempotencyKey: 'bad key' })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    const ac = new AbortController();
    ac.abort();
    await expect(s.resolveAnchor('a1', ac.signal)).rejects.toMatchObject({ code: 'CANCELLED' });
    await expect(s.localize({ spaceId: 'other' })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });
});

describe('anchorPoseFromSession', () => {
  it('is T_map_from_session ∘ T_session_from_anchor', () => {
    const sessionFromMap = { t: [1, 0, -2] as [number, number, number], q: [0, Math.SQRT1_2, 0, Math.SQRT1_2] as [number, number, number, number] };
    const est = { pose: { parent: {} as never, child: {} as never, ...sessionFromMap }, tracking: 'tracking' } as unknown as PoseEstimate;
    const mapFromAnchor = { t: [0.3, 0.1, -0.5] as [number, number, number], q: [0, 0, 0, 1] as [number, number, number, number] };
    const back = anchorPoseFromSession(est, composePose(sessionFromMap, mapFromAnchor));
    back.t.forEach((v, i) => expect(v).toBeCloseTo(mapFromAnchor.t[i]!, 12));
    expect(Math.abs(back.q[3])).toBeCloseTo(1, 12);
    expect(() => anchorPoseFromSession({ ...est, tracking: 'lost' }, mapFromAnchor)).toThrow();
  });
});
