/**
 * Gap 2: map → server → anchors-v2 → SDK → engine, with the real server over
 * Postgres and ChatGPT's reference transport (contracts/sdk-anchor-client.mjs)
 * wired into sdk/web MarkerSpatialSession (sdk-server-v1).
 *
 * Story: session 1 walks the room from the printed marker (VO), builds a map
 * and puts an object on the floor; the anchor is stored on the server. Session
 * 2 comes back with the marker REMOVED, relocalises against the map from
 * session 1 and resolves the anchor: the object must appear at the same
 * physical spot relative to the engine camera. SYNTHETIC frames only.
 *
 * The synthetic map itself is refused at review (the server's guard: a
 * synthetic draft never becomes a published map), so the published map that
 * anchors refer to is a minimal 'device' fixture in the same frame. What is
 * stored and checked end to end is the anchor; the landmarks for session 2
 * come from session 1's draft (MapBuilder output), as a device would keep them.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAnchorClient } from '../../contracts/sdk-anchor-client.mjs';
import { relocalizeFromDraft, revisitScenario, runAndBuild, SYNTHETIC_DRAFT, type MapBuildRun } from '../../prototypes/visual-tracking/bench/map-metrics.ts';
import { priorFromDraft, type MapDraftV1 } from '../../prototypes/visual-tracking/src/mapping.ts';
import { runScenario } from '../../prototypes/visual-tracking/sim/runner.ts';
import { scenario } from '../../prototypes/visual-tracking/sim/scenarios.ts';
import { anchorPoseFromSession, MarkerSpatialSession, type AnchorRecord, type AnchorTransport, type MapContext, type Vec3 } from '../../sdk/web/src/index.ts';
import { anchorViaEngine, norm, quantile, sessionPointFromEngineCamera, sub, truthInEngineCamera } from './engine.ts';
import { driveSession } from './run.ts';
import { hasDb, http, startBackend, type Actor, type Backend } from './server.ts';

const requireDb = process.env.ARMAP_REQUIRE_DB === '1';
if (requireDb && !hasDb) throw new Error('ARMAP_REQUIRE_DB=1 but PGHOST is not set');

// The physical spot the player taps: on the floor, in front of the marker (world = marker frame in the simulator).
const SPOT: Vec3 = [0.45, 0, -0.35];

function transport(b: Backend, who: Actor, ctx: MapContext): AnchorTransport {
  return createAnchorClient({ baseUrl: b.baseUrl, context: ctx, getToken: async () => who.token }) as AnchorTransport;
}

async function publish(b: Backend, spaceId: string, mapId: string, frameId: string, expected: { revision: string | null; generation: number }, key: string) {
  // Minimal device fixture in the map frame (anchors do not depend on the landmarks).
  const draft = { schema: 1, spaceId, mapId, baseRevision: expected.revision, frameId, convention: 'RH_Y_UP', producer: 'device', descriptorAlgorithm: null, landmarks: [{ id: `fixture-${key}`, position: [0, 0, 0], descriptor: null, observations: 1 }] };
  const sub1 = await http(b, b.mapper, 'POST', `v1/spaces/${spaceId}/maps/${mapId}/drafts`, draft, { 'idempotency-key': key, 'x-map-generation': String(expected.generation) });
  expect(sub1.status).toBe(202);
  const candidateId = sub1.json.candidateId as string;
  expect((await http(b, b.owner, 'POST', `v1/spaces/${spaceId}/maps/${mapId}/review`, { candidateId, accept: true })).status).toBe(200);
  const pub = await http(b, b.owner, 'POST', `v1/spaces/${spaceId}/maps/${mapId}/publish`, { candidateId, expectedRevision: expected.revision, expectedGeneration: expected.generation });
  expect(pub.status).toBe(200);
  const head = await http(b, b.owner, 'GET', `v1/spaces/${spaceId}/maps/${mapId}/head`);
  expect(head.status).toBe(200);
  return { revision: head.headers.get('x-map-revision')!, generation: Number(head.headers.get('x-map-generation')) };
}

describe.skipIf(!hasDb && !requireDb)('map → server → anchors-v2 → SDK → engine (Postgres)', () => {
  let b: Backend;
  let built: MapBuildRun;
  let draft: MapDraftV1;
  let ctx: MapContext;
  let anchor: AnchorRecord;

  beforeAll(async () => {
    b = await startBackend();
    built = runAndBuild(scenario('walk-1m'), { fps: 15, maxSeconds: 8 });
  });
  afterAll(async () => {
    await b?.close();
  });

  it('owner creates a space and an empty map through the API; the server picks frameId', async () => {
    const sp = await http(b, b.owner, 'POST', 'v1/spaces', { scope: 'home' });
    expect(sp.status).toBe(201);
    const spaceId = sp.json.spaceId as string;
    const mp = await http(b, b.owner, 'POST', `v1/spaces/${spaceId}/maps`, {});
    expect(mp.status).toBe(201);
    const mapId = mp.json.mapId as string;
    const frameId = mp.json.frameId as string;
    expect(frameId).not.toBe(mapId);
    expect((await http(b, b.owner, 'PUT', `v1/spaces/${spaceId}/members/reader`, { role: 'reader' })).status).toBe(200);
    expect((await http(b, b.owner, 'PUT', `v1/spaces/${spaceId}/members/mapper`, { role: 'contributor' })).status).toBe(200);
    draft = built.builder.toDraft({ ...SYNTHETIC_DRAFT, spaceId, mapId, frameId }).draft;
    ctx = { spaceId, mapId, frameId, mapRevision: '', generation: 0 };
  });

  it('the map built from tracking is ingested byte for byte, and the synthetic guard refuses to publish it', async () => {
    const r = await http(b, b.mapper, 'POST', `v1/spaces/${ctx.spaceId}/maps/${ctx.mapId}/drafts`, JSON.stringify(draft), { 'idempotency-key': 'sim-draft-1', 'x-map-generation': '0' });
    expect(r.status).toBe(202);
    expect(r.json.state).toBe('quarantined-at-submission');
    // Submitted by the mapper, reviewed by the owner: only the producer guard can refuse it.
    const review = await http(b, b.owner, 'POST', `v1/spaces/${ctx.spaceId}/maps/${ctx.mapId}/review`, { candidateId: r.json.candidateId, accept: true });
    expect(review.status).toBe(409);
    // Rejecting it is allowed and clears the queue.
    expect((await http(b, b.owner, 'POST', `v1/spaces/${ctx.spaceId}/maps/${ctx.mapId}/review`, { candidateId: r.json.candidateId, accept: false })).status).toBe(200);
    expect((await http(b, b.owner, 'GET', `v1/spaces/${ctx.spaceId}/maps/${ctx.mapId}/head`)).status).toBe(404);
  });

  it('session 1 (VO from the marker) places an anchor through the SDK; the server stores T_map_from_anchor', async () => {
    const head = await publish(b, ctx.spaceId, ctx.mapId, ctx.frameId, { revision: null, generation: 0 }, 'fixture-1');
    ctx = { ...ctx, mapRevision: head.revision, generation: head.generation };
    expect(ctx.generation).toBe(1);

    const { session, steps } = driveSession(built.run.frames, { context: ctx, anchors: transport(b, b.owner, ctx) });
    expect(session.capabilities().flags.sharedAnchors.status).toBe('available');
    // The player taps the floor at frame k: the game has the hit point in engine camera coordinates.
    const k = steps.findLastIndex((s) => s.est?.tracking === 'tracking' && s.camera);
    const s = steps[k]!;
    expect(s.est!.pose.child).toMatchObject({ kind: 'map', id: ctx.frameId, revision: ctx.mapRevision });
    const hitInCamera = truthInEngineCamera(s.rec.gt, SPOT);
    const inSession = sessionPointFromEngineCamera(s.camera!, hitInCamera);
    const mapFromAnchor = anchorPoseFromSession(s.est!, { t: inSession, q: [0, 0, 0, 1] });
    anchor = await session.createAnchor({ ...mapFromAnchor, idempotencyKey: 'tap-1' });
    expect(anchor.pose.parent).toMatchObject({ kind: 'map', id: ctx.frameId, revision: ctx.mapRevision });
    expect(anchor.pose.child).toMatchObject({ kind: 'anchor', id: anchor.id, revision: ctx.mapRevision });
    expect(anchor).toMatchObject({ createdRevision: ctx.mapRevision, mapRevision: ctx.mapRevision, generation: 1, covariance6: null });
    expect(norm(sub(anchor.pose.t, SPOT))).toBeLessThan(0.03);
    // Same key and pose: the original id (a retry after an ambiguous failure).
    expect((await session.createAnchor({ ...mapFromAnchor, idempotencyKey: 'tap-1' })).id).toBe(anchor.id);
    await session.stop();
  });

  it('session 2 (marker removed, relocalised from the map) sees the anchor at the same physical spot', async () => {
    const reader = transport(b, b.reader, ctx);
    const revisit = revisitScenario(scenario('walk-1m'));
    const run = runScenario(revisit, { fps: 10, maxSeconds: 3, prior: priorFromDraft(draft) });
    const { session, steps } = driveSession(run.frames, { context: ctx, anchors: reader });
    const a = await session.resolveAnchor(anchor.id);
    expect(a.pose.t).toEqual(anchor.pose.t);
    const errs = steps.filter((s) => s.est && s.camera).map((s) => norm(sub(anchorViaEngine(s.est!, s.camera!, a.pose), truthInEngineCamera(s.rec.gt, SPOT))));
    expect(errs.length).toBeGreaterThan(20);
    expect(quantile(errs, 0.5)).toBeLessThan(0.04);
    expect(Math.max(...errs)).toBeLessThan(0.1);
    // Sanity: the same relocalisation as the P0-07 map tests.
    expect(relocalizeFromDraft(draft, revisit, { fps: 10, maxSeconds: 2 }).medianPosErrM).toBeLessThan(0.02);
    await session.stop();
  });

  it('a reader can resolve but not create (UNAUTHORIZED); a non-member gets nothing', async () => {
    const s = new MarkerSpatialSession({ context: ctx, anchors: transport(b, b.reader, ctx), worldTracking: true });
    await expect(s.createAnchor({ t: [0, 0, 0], q: [0, 0, 0, 1], idempotencyKey: 'reader-1' })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    const x = new MarkerSpatialSession({ context: ctx, anchors: transport(b, b.stranger, ctx), worldTracking: true });
    await expect(x.resolveAnchor(anchor.id)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(s.resolveAnchor('no-such-anchor')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('after a new revision the old context gets REVISION_MISMATCH, the new one still resolves the anchor', async () => {
    const head = await publish(b, ctx.spaceId, ctx.mapId, ctx.frameId, { revision: ctx.mapRevision, generation: ctx.generation }, 'fixture-2');
    const stale = new MarkerSpatialSession({ context: ctx, anchors: transport(b, b.owner, ctx), worldTracking: true });
    await expect(stale.resolveAnchor(anchor.id)).rejects.toMatchObject({ code: 'REVISION_MISMATCH' });
    await expect(stale.createAnchor({ t: [0, 0, 0], q: [0, 0, 0, 1], idempotencyKey: 'stale-1' })).rejects.toMatchObject({ code: 'CONFLICT' });
    const next: MapContext = { ...ctx, mapRevision: head.revision, generation: head.generation };
    const fresh = new MarkerSpatialSession({ context: next, anchors: transport(b, b.owner, next), worldTracking: true });
    const a = await fresh.resolveAnchor(anchor.id);
    expect(a).toMatchObject({ createdRevision: ctx.mapRevision, mapRevision: head.revision, generation: 2 });
    expect(a.pose.t).toEqual(anchor.pose.t);
  });
});
