/**
 * P1-9: anchor edits and anchor sync through sdk/web MarkerSpatialSession with
 * the reference clients (contracts/sdk-anchor-client.mjs,
 * contracts/spatial-sync-client.mjs) against the real server over Postgres.
 *
 * Story: the owner places two anchors; a reader's session syncs and sees
 * both. The owner moves one and deletes the other; the reader's background
 * sync converges. A stale anchor version gets CONFLICT, a reader cannot edit,
 * and a new map revision ends the reader's sync with REVISION_MISMATCH.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAnchorClient } from '../../contracts/sdk-anchor-client.mjs';
import { createSpatialSyncClient } from '../../contracts/spatial-sync-client.mjs';
import { MarkerSpatialSession, type AnchorSyncEvent, type AnchorSyncTransport, type AnchorTransport, type MapContext } from '../../sdk/web/src/index.ts';
import { hasDb, http, publish, startBackend, type Actor, type Backend } from './server.ts';

const requireDb = process.env.ARMAP_REQUIRE_DB === '1';
if (requireDb && !hasDb) throw new Error('ARMAP_REQUIRE_DB=1 but PGHOST is not set');

function session(b: Backend, who: Actor, context: MapContext): MarkerSpatialSession {
  const getToken = async () => who.token;
  return new MarkerSpatialSession({
    context,
    worldTracking: true,
    anchors: createAnchorClient({ baseUrl: b.baseUrl, context, getToken }) as AnchorTransport,
    sync: createSpatialSyncClient({ baseUrl: b.baseUrl, context, getToken }) as AnchorSyncTransport,
  });
}

/** Resolves with the first event the predicate accepts. */
function waitFor(events: AnchorSyncEvent[], ok: (e: AnchorSyncEvent) => boolean, ms = 20000): Promise<AnchorSyncEvent> {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const poll = () => {
      const hit = events.find(ok);
      if (hit) return resolve(hit);
      if (Date.now() - start > ms) return reject(new Error(`timeout; events: ${JSON.stringify(events.map((e) => (e.kind === 'error' ? e.error : e.snapshot.anchors.map((a) => [a.id, a.anchorVersion]))))}`));
      setTimeout(poll, 50);
    };
    poll();
  });
}

describe.skipIf(!hasDb && !requireDb)('anchor edits + sync: SDK ↔ server (Postgres)', () => {
  let b: Backend;
  let ctx: MapContext;
  const ids: string[] = [];

  beforeAll(async () => {
    b = await startBackend();
    const sp = await http(b, b.owner, 'POST', 'v1/spaces', { scope: 'home' });
    const spaceId = sp.json.spaceId as string;
    const mp = await http(b, b.owner, 'POST', `v1/spaces/${spaceId}/maps`, {});
    const mapId = mp.json.mapId as string;
    const frameId = mp.json.frameId as string;
    expect((await http(b, b.owner, 'PUT', `v1/spaces/${spaceId}/members/reader`, { role: 'reader' })).status).toBe(200);
    expect((await http(b, b.owner, 'PUT', `v1/spaces/${spaceId}/members/mapper`, { role: 'contributor' })).status).toBe(200);
    const head = await publish(b, spaceId, mapId, frameId, { revision: null, generation: 0 }, 'sync-1');
    ctx = { spaceId, mapId, frameId, mapRevision: head.revision, generation: head.generation };
  });
  afterAll(async () => {
    await b?.close();
  });

  it('a reader syncs every anchor the owner placed', async () => {
    const owner = session(b, b.owner, ctx);
    for (const [k, t] of [['p1', [1, 0, 0]], ['p2', [0, 0, 2]]] as const) ids.push((await owner.createAnchor({ t: [...t], q: [0, 0, 0, 1], idempotencyKey: k })).id);
    await owner.stop();
    const reader = session(b, b.reader, ctx);
    const snap = await reader.syncAnchors();
    expect(snap.status).toBe('ready');
    expect(snap.anchors.map((a) => a.id).sort()).toEqual([...ids].sort());
    expect(snap.anchors.every((a) => a.anchorVersion === '1' && a.pose.parent.id === ctx.frameId)).toBe(true);
    await reader.stop();
  });

  it('owner edits converge in the reader background sync; stale version is CONFLICT; reader cannot edit', async () => {
    const reader = session(b, b.reader, ctx);
    const events: AnchorSyncEvent[] = [];
    reader.startAnchorSync((e) => events.push(e), { intervalMs: 1000 });
    await waitFor(events, (e) => e.kind === 'snapshot' && e.snapshot.anchors.length === 2);

    const owner = session(b, b.owner, ctx);
    const moved = await owner.updateAnchor(ids[0]!, { anchorVersion: '1', t: [1, 0, 1], q: [0, 0, 0, 1] });
    expect(moved).toMatchObject({ id: ids[0], anchorVersion: '2' });
    expect(moved.pose.t).toEqual([1, 0, 1]);
    await expect(owner.updateAnchor(ids[0]!, { anchorVersion: '1', t: [9, 0, 9], q: [0, 0, 0, 1] })).rejects.toMatchObject({ code: 'CONFLICT', reason: 'STALE_VERSION' });
    const del = await owner.deleteAnchor(ids[1]!, '1');
    expect(del).toEqual({ anchorId: ids[1], anchorVersion: '2' });
    // Same prior version on the same head: an idempotent replay of the delete.
    expect(await owner.deleteAnchor(ids[1]!, '1')).toEqual({ anchorId: ids[1], anchorVersion: '2' });
    await expect(owner.resolveAnchor(ids[1]!)).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const hit = await waitFor(events, (e) => e.kind === 'snapshot' && e.snapshot.anchors.length === 1 && e.snapshot.anchors[0]!.anchorVersion === '2');
    expect(hit.kind === 'snapshot' && hit.snapshot.anchors[0]!.pose.t).toEqual([1, 0, 1]);
    expect(events.some((e) => e.kind === 'error')).toBe(false);

    await expect(reader.updateAnchor(ids[0]!, { anchorVersion: '2', t: [0, 0, 0], q: [0, 0, 0, 1] })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await owner.stop();
    await reader.stop();
  });

  it('a non-member gets UNAUTHORIZED and no anchors', async () => {
    const stranger = session(b, b.stranger, ctx);
    await expect(stranger.syncAnchors()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(stranger.anchorSnapshot()).toEqual({ status: 'unauthorized', cursor: null, anchors: [] });
    await stranger.stop();
  });

  it('a new map revision ends the old context sync with REVISION_MISMATCH; a new context syncs again', async () => {
    const reader = session(b, b.reader, ctx);
    const events: AnchorSyncEvent[] = [];
    reader.startAnchorSync((e) => events.push(e), { intervalMs: 1000 });
    await waitFor(events, (e) => e.kind === 'snapshot');
    const head = await publish(b, ctx.spaceId, ctx.mapId, ctx.frameId, { revision: ctx.mapRevision, generation: ctx.generation }, 'sync-2');
    const end = await waitFor(events, (e) => e.kind === 'error');
    expect(end).toEqual({ kind: 'error', error: { code: 'REVISION_MISMATCH', retryable: false }, final: true });
    expect(reader.anchorSnapshot().anchors).toEqual([]);
    await reader.stop();
    const next: MapContext = { ...ctx, mapRevision: head.revision, generation: head.generation };
    const fresh = session(b, b.reader, next);
    const snap = await fresh.syncAnchors();
    expect(snap.anchors.map((a) => [a.id, a.mapRevision, a.generation])).toEqual([[ids[0], head.revision, head.generation]]);
    await fresh.stop();
  });
});
