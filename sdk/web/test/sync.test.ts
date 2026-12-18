/**
 * Anchor edits and anchor sync through the web session, against fakes of the
 * reference clients' shape (contracts/sdk-anchor-client.mjs,
 * contracts/spatial-sync-client.mjs). The real clients and server run end to
 * end in tests/integration.
 */
import { describe, expect, it } from 'vitest';
import {
  ArMapSdkError,
  MarkerSpatialSession,
  type AnchorRecord,
  type AnchorSyncEvent,
  type AnchorSyncTransport,
  type AnchorTransport,
  type MapContext,
} from '../src/index.ts';

const ctx: MapContext = { spaceId: 's', mapId: 'm', frameId: 'f', mapRevision: 'r2', generation: 2 };
const record = (id: string, t: [number, number, number], anchorVersion = '1', over: Partial<AnchorRecord> = {}): AnchorRecord => ({
  id,
  anchorVersion,
  pose: { parent: { kind: 'map', id: 'f', revision: 'r2', convention: 'ar-map/local-rh-y-up/v1' }, child: { kind: 'anchor', id, revision: 'r1', convention: 'ar-map/local-rh-y-up/v1' }, t, q: [0, 0, 0, 1] },
  createdRevision: 'r1',
  mapRevision: 'r2',
  generation: 2,
  covariance6: null,
  ...over,
});
type Snap = { status: string; cursor: string | null; anchors: readonly AnchorRecord[] };
const ready = (...anchors: AnchorRecord[]): Snap => ({ status: 'ready', cursor: String(anchors.length), anchors });
const failure = (code: string, retryable = false) => Object.assign(new Error(code), { code, retryable });

/** Sync fake: each refresh() takes the next scripted outcome. */
function scriptedSync(outcomes: Array<Snap | Error | (() => Promise<Snap>)>): AnchorSyncTransport & { calls: number; closed: boolean } {
  let last: Snap = { status: 'idle', cursor: null, anchors: [] };
  const t = {
    calls: 0,
    closed: false,
    snapshot: () => last,
    refresh: async () => {
      const o = outcomes[t.calls++];
      if (!o) throw new Error('unexpected refresh');
      if (o instanceof Error) {
        last = { status: 'stale', cursor: null, anchors: [] };
        throw o;
      }
      last = typeof o === 'function' ? await o() : o;
      return last;
    },
    close: () => {
      t.closed = true;
      last = { status: 'closed', cursor: null, anchors: [] };
    },
  };
  return t;
}

/** Manual timers and scheduler so the loop is deterministic. */
function clock() {
  const timers: Array<{ fn: () => void; ms: number; id: number }> = [];
  const queue: Array<() => void> = [];
  let next = 0;
  return {
    timers,
    queue,
    delays: [] as number[],
    setTimer(fn: () => void, ms: number) {
      this.delays.push(ms);
      const id = ++next;
      timers.push({ fn, ms, id });
      return id;
    },
    clearTimer(id: unknown) {
      const i = timers.findIndex((x) => x.id === id);
      if (i >= 0) timers.splice(i, 1);
    },
    schedule: (fn: () => void) => queue.push(fn),
    /** Fire the earliest timer, let promises settle, deliver events. */
    async step() {
      const t = timers.shift();
      t?.fn();
      for (let i = 0; i < 10; i++) await Promise.resolve();
      while (queue.length) queue.shift()!();
    },
  };
}

function anchorsFake(): AnchorTransport & { log: unknown[] } {
  const log: unknown[] = [];
  let version = 1n;
  return {
    log,
    create: async () => ({ anchorId: 'a', replayed: false }),
    resolve: async (id) => record(id, [4, 5, 6], String(version)),
    update: async (input) => {
      log.push(['update', input]);
      version = BigInt(input.anchorVersion) + 1n;
      return { anchorId: input.anchorId, anchorVersion: String(version), deleted: false };
    },
    remove: async (input) => {
      log.push(['remove', input]);
      return { anchorId: input.anchorId, anchorVersion: String(BigInt(input.anchorVersion) + 1n), deleted: true };
    },
  };
}

describe('anchor edits', () => {
  it('update is compare-and-set and reads the anchor back', async () => {
    const tr = anchorsFake();
    const s = new MarkerSpatialSession({ context: ctx, anchors: tr, worldTracking: true });
    const a = await s.updateAnchor('a', { anchorVersion: '1', t: [4, 5, 6], q: [0, 0, 0, 1] });
    expect(tr.log).toEqual([['update', { anchorId: 'a', anchorVersion: '1', t: [4, 5, 6], q: [0, 0, 0, 1] }]]);
    expect(a).toMatchObject({ id: 'a', anchorVersion: '2' });
    expect(await s.deleteAnchor('a', '2')).toEqual({ anchorId: 'a', anchorVersion: '3' });
  });

  it('validates before any request and surfaces CONFLICT unchanged', async () => {
    const tr = anchorsFake();
    const s = new MarkerSpatialSession({ context: ctx, anchors: tr, worldTracking: true });
    for (const v of ['0', '01', '', 'x', '1\n', '9223372036854775808'])
      await expect(s.updateAnchor('a', { anchorVersion: v, t: [0, 0, 0], q: [0, 0, 0, 1] })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await expect(s.updateAnchor('a', { anchorVersion: '1', t: [0, 0, 0], q: [0, 0, 0, 2] })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await expect(s.deleteAnchor('a/b', '1')).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(tr.log).toEqual([]);
    const conflicting = new MarkerSpatialSession({ context: ctx, anchors: { ...anchorsFake(), remove: async () => Promise.reject(failure('CONFLICT')) }, worldTracking: true });
    await expect(conflicting.deleteAnchor('a', '1')).rejects.toMatchObject({ code: 'CONFLICT', retryable: false });
    await expect(conflicting.deleteAnchor('a', '1')).rejects.not.toHaveProperty('reason');
  });

  it('preserves signed int64 versions exactly for both edits', async () => {
    const tr = anchorsFake();
    const s = new MarkerSpatialSession({ context: ctx, anchors: tr, worldTracking: true });
    const a = await s.updateAnchor('a', { anchorVersion: '9007199254740993', t: [4, 5, 6], q: [0, 0, 0, 1] });
    expect(a.anchorVersion).toBe('9007199254740994');
    expect(await s.deleteAnchor('a', '9223372036854775806')).toEqual({ anchorId: 'a', anchorVersion: '9223372036854775807' });
    await expect(s.deleteAnchor('a', '9223372036854775808')).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects malformed or non-successor receipts before read-back or sync', async () => {
    for (const [submitted, returned] of [
      ['3', '2'], ['3', '3'], ['3', '5'],
      ['9007199254740993', '9007199254740995'],
      ['9223372036854775807', '9223372036854775808'],
      ['3', '4\n'], ['3', '04'],
    ] as const) {
      let reads = 0;
      const tr: AnchorTransport = {
        ...anchorsFake(),
        resolve: async (id) => { reads++; return record(id, [1, 2, 3], returned); },
        update: async () => ({ anchorId: 'a', anchorVersion: returned, deleted: false }),
        remove: async () => ({ anchorId: 'a', anchorVersion: returned, deleted: true }),
      };
      const s = new MarkerSpatialSession({ context: ctx, anchors: tr, worldTracking: true });
      await expect(s.updateAnchor('a', { anchorVersion: submitted, t: [1, 2, 3], q: [0, 0, 0, 1] })).rejects.toMatchObject({ code: 'INTERNAL' });
      await expect(s.deleteAnchor('a', submitted)).rejects.toMatchObject({ code: 'INTERNAL' });
      expect(reads).toBe(0);
    }
  });

  it('checks the submitted version even if the caller mutates the edit object', async () => {
    const edit = { anchorVersion: '1', t: [1, 2, 3] as [number, number, number], q: [0, 0, 0, 1] as [number, number, number, number] };
    const s = new MarkerSpatialSession({
      context: ctx, worldTracking: true,
      anchors: { ...anchorsFake(), update: async () => {
        edit.anchorVersion = '2';
        return { anchorId: 'a', anchorVersion: '3', deleted: false };
      } },
    });
    await expect(s.updateAnchor('a', edit)).rejects.toMatchObject({ code: 'INTERNAL' });
  });

  it('409 reason from the transport reaches the caller; unknown reasons are dropped', async () => {
    const withReason = (reason: unknown) =>
      new MarkerSpatialSession({ context: ctx, anchors: { ...anchorsFake(), update: async () => Promise.reject(Object.assign(failure('CONFLICT'), { reason })) }, worldTracking: true });
    const edit = { anchorVersion: '1', t: [0, 0, 0] as [number, number, number], q: [0, 0, 0, 1] as [number, number, number, number] };
    await expect(withReason('STALE_VERSION').updateAnchor('a', edit)).rejects.toMatchObject({ code: 'CONFLICT', reason: 'STALE_VERSION' });
    await expect(withReason('IDEMPOTENCY_CONFLICT').updateAnchor('a', edit)).rejects.toMatchObject({ code: 'CONFLICT', reason: 'IDEMPOTENCY_CONFLICT' });
    await expect(withReason('SOMETHING_NEW').updateAnchor('a', edit)).rejects.not.toHaveProperty('reason');
  });

  it('a transport without update/remove, or a foreign receipt, is not trusted', async () => {
    const plain = new MarkerSpatialSession({ context: ctx, anchors: { create: anchorsFake().create, resolve: anchorsFake().resolve }, worldTracking: true });
    await expect(plain.updateAnchor('a', { anchorVersion: '1', t: [0, 0, 0], q: [0, 0, 0, 1] })).rejects.toMatchObject({ code: 'UNSUPPORTED' });
    await expect(plain.deleteAnchor('a', '1')).rejects.toMatchObject({ code: 'UNSUPPORTED' });
    const foreign = new MarkerSpatialSession({ context: ctx, anchors: { ...anchorsFake(), remove: async () => ({ anchorId: 'b', anchorVersion: '2', deleted: true }) }, worldTracking: true });
    await expect(foreign.deleteAnchor('a', '1')).rejects.toMatchObject({ code: 'INTERNAL' });
  });
});

describe('anchor sync', () => {
  it('needs a context; reports sharedAnchors; UNSUPPORTED without a transport', async () => {
    expect(() => new MarkerSpatialSession({ mapId: 'm', mapRevision: 'r', sync: scriptedSync([]), worldTracking: true })).toThrow(ArMapSdkError);
    const s = new MarkerSpatialSession({ context: ctx, sync: scriptedSync([]), worldTracking: true });
    expect(s.capabilities().flags.sharedAnchors).toMatchObject({ status: 'available' });
    const none = new MarkerSpatialSession({ context: ctx, worldTracking: true });
    await expect(none.syncAnchors()).rejects.toMatchObject({ code: 'UNSUPPORTED' });
    expect(() => none.anchorSnapshot()).toThrow(/no sync transport/);
  });

  it('returns the committed view and shares a running refresh', async () => {
    let release!: (s: Snap) => void;
    const sync = scriptedSync([() => new Promise<Snap>((r) => (release = r))]);
    const s = new MarkerSpatialSession({ context: ctx, sync, worldTracking: true });
    const a = s.syncAnchors();
    const b = s.syncAnchors();
    release(ready(record('a', [1, 2, 3])));
    const [x, y] = await Promise.all([a, b]);
    expect(x).toBe(y);
    expect(sync.calls).toBe(1);
    expect(x.anchors.map((r) => r.id)).toEqual(['a']);
    expect(s.anchorSnapshot().status).toBe('ready');
  });

  it('hides anchors unless ready and rejects records of another map state', async () => {
    const s = new MarkerSpatialSession({ context: ctx, sync: scriptedSync([{ status: 'stale', cursor: '4', anchors: [record('a', [0, 0, 0])] }]), worldTracking: true });
    expect(await s.syncAnchors()).toEqual({ status: 'stale', cursor: null, anchors: [] });
    for (const bad of [{ mapRevision: 'r3' }, { generation: 3 }]) {
      const t = new MarkerSpatialSession({ context: ctx, sync: scriptedSync([ready(record('a', [0, 0, 0], '1', bad))]), worldTracking: true });
      await expect(t.syncAnchors()).rejects.toMatchObject({ code: 'REVISION_MISMATCH' });
    }
  });

  it('maps sync client codes: CAPACITY is final INTERNAL, generation change is REVISION_MISMATCH', async () => {
    const s = new MarkerSpatialSession({ context: ctx, sync: scriptedSync([failure('CAPACITY'), failure('REVISION_MISMATCH')]), worldTracking: true });
    await expect(s.syncAnchors()).rejects.toMatchObject({ code: 'INTERNAL', retryable: false });
    await expect(s.syncAnchors()).rejects.toMatchObject({ code: 'REVISION_MISMATCH' });
  });

  it('loop: polls with jitter, backs off on transient errors, 60 s after a rate limit', async () => {
    const c = clock();
    const sync = scriptedSync([ready(record('a', [1, 2, 3])), failure('NETWORK', true), failure('NETWORK', true), failure('RATE_LIMITED', true), ready()]);
    const s = new MarkerSpatialSession({ context: ctx, sync, worldTracking: true, schedule: c.schedule });
    const events: AnchorSyncEvent[] = [];
    s.startAnchorSync((e) => events.push(e), { intervalMs: 2000, jitter: 0.2, random: () => 1, setTimer: c.setTimer.bind(c), clearTimer: c.clearTimer.bind(c) });
    for (let i = 0; i < 5; i++) await c.step();
    expect(events.map((e) => (e.kind === 'snapshot' ? e.snapshot.anchors.length : `${e.error.code}${e.final ? '!' : ''}`))).toEqual([1, 'NETWORK', 'NETWORK', 'RATE_LIMITED', 0]);
    // first tick immediately; then interval·1.2, backoff 4000·1.2, 8000·1.2, 60000·1.2, interval again
    expect(c.delays).toEqual([0, 2400, 4800, 9600, 72000, 2400]);
  });

  it('loop: a final error ends it; stop() of the session ends it and closes the transport', async () => {
    const c = clock();
    const sync = scriptedSync([failure('UNAUTHORIZED')]);
    const s = new MarkerSpatialSession({ context: ctx, sync, worldTracking: true, schedule: c.schedule });
    const events: AnchorSyncEvent[] = [];
    s.startAnchorSync((e) => events.push(e), { setTimer: c.setTimer.bind(c), clearTimer: c.clearTimer.bind(c) });
    await c.step();
    expect(events).toEqual([{ kind: 'error', error: { code: 'UNAUTHORIZED', retryable: false }, final: true }]);
    expect(c.timers).toEqual([]);
    // a new loop may start after a final error
    const stopLoop = s.startAnchorSync(() => {}, { setTimer: c.setTimer.bind(c), clearTimer: c.clearTimer.bind(c) });
    expect(() => s.startAnchorSync(() => {})).toThrow(/already running/);
    stopLoop();
    await s.stop();
    expect(sync.closed).toBe(true);
    await expect(s.syncAnchors()).rejects.toMatchObject({ code: 'CANCELLED' });
  });

  it('loop: no event after stop even if a refresh was in flight', async () => {
    const c = clock();
    let release!: (s: Snap) => void;
    const sync = scriptedSync([() => new Promise<Snap>((r) => (release = r))]);
    const s = new MarkerSpatialSession({ context: ctx, sync, worldTracking: true, schedule: c.schedule });
    const events: AnchorSyncEvent[] = [];
    s.startAnchorSync((e) => events.push(e), { setTimer: c.setTimer.bind(c), clearTimer: c.clearTimer.bind(c) });
    await c.step();
    await s.stop();
    release(ready(record('a', [0, 0, 0])));
    for (let i = 0; i < 10; i++) await Promise.resolve();
    while (c.queue.length) c.queue.shift()!();
    expect(events).toEqual([]);
  });

  it('a local edit wakes the loop at once', async () => {
    const c = clock();
    const sync = scriptedSync([ready(record('a', [1, 2, 3])), ready(record('a', [4, 5, 6], '2'))]);
    const s = new MarkerSpatialSession({ context: ctx, anchors: anchorsFake(), sync, worldTracking: true, schedule: c.schedule });
    const events: AnchorSyncEvent[] = [];
    s.startAnchorSync((e) => events.push(e), { random: () => 0.5, setTimer: c.setTimer.bind(c), clearTimer: c.clearTimer.bind(c) });
    await c.step();
    expect(c.timers.map((t) => t.ms)).toEqual([3000]);
    await s.updateAnchor('a', { anchorVersion: '1', t: [4, 5, 6], q: [0, 0, 0, 1] });
    expect(c.timers.map((t) => t.ms)).toEqual([0]);
    await c.step();
    const last = events.at(-1);
    expect(last?.kind === 'snapshot' && last.snapshot.anchors[0]?.anchorVersion).toBe('2');
  });
});
