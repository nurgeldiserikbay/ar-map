/**
 * Map building from tracking (src/mapping.ts) against ChatGPT's map format:
 * the draft must pass contracts/map-v1.mjs and the server's HTTP boundary
 * unchanged, landmarks must match SYNTHETIC ground truth within their σ, and
 * a second session must relocalise against the exported map.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
// ChatGPT's contract validator and server: used as-is, never copied.
import { checkPublishPrecondition, validateMapDraft } from '../../../contracts/map-v1.mjs';
import { createMapServer } from '../../../server/src/http.mjs';
import { DESC_WORDS } from '../src/descriptor.ts';
import { cameraCenter, rtDistance } from '../src/geometry.ts';
import { MapBuilder, descriptorFromHex, descriptorToHex, landmarkCovariance, priorFromDraft, type MapDraftV1 } from '../src/mapping.ts';
import type { LandmarkSnapshot } from '../src/tracker.ts';
import { goldenFixture } from '../bench/brief-golden.ts';
import { landmarkErrors, relocalizeFromDraft, revisitScenario, runAndBuild, SYNTHETIC_DRAFT, type MapBuildRun } from '../bench/map-metrics.ts';
import { dimScene, room, shadowStripes } from '../sim/scene.ts';
import { scenario } from '../sim/scenarios.ts';

describe('brief256-v1 wire encoding', () => {
  it('packs bit i into word i/32, words little endian', () => {
    const d = new Uint32Array(DESC_WORDS);
    d[0] = 1; // bit 0
    d[1] = 0x80000000; // bit 63
    d[2] = 0xabcdef00;
    d[7] = 0x01020304;
    const h = descriptorToHex(d);
    expect(h).toBe('01000000' + '00000080' + '00efcdab' + '00000000'.repeat(4) + '04030201');
    expect(Array.from(descriptorFromHex(h))).toEqual(Array.from(d));
    expect(() => descriptorFromHex(h.toUpperCase())).toThrow();
    expect(() => descriptorFromHex(h.slice(2))).toThrow();
  });

  it('matches the committed golden fixture exactly (a change needs a new algorithm id)', () => {
    const file = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'tests', 'contracts', 'brief256-v1.json'), 'utf8'));
    expect(goldenFixture()).toEqual(file);
  });
});

describe('landmark covariance from the ray accumulator', () => {
  it('is σθ²·A⁻¹ and unknown (null) when the rays are parallel', () => {
    const k = 4;
    const A = [k, 0, 0, 0, k, 0, 0, 0, k];
    const cov = landmarkCovariance(A, 3, 0.01)!;
    expect(cov[0]).toBeCloseTo(0.0001 / k, 12);
    expect(cov[1]).toBeCloseTo(0, 12);
    // One viewing direction (along z): I − z zᵀ is singular → depth unobservable.
    expect(landmarkCovariance([1, 0, 0, 0, 1, 0, 0, 0, 0], 5, 0.01)).toBeNull();
    expect(landmarkCovariance(A, 1, 0.01)).toBeNull();
  });
});

const snap = (id: number, extra: Partial<LandmarkSnapshot> = {}): LandmarkSnapshot => ({
  id,
  X: [id * 0.1, 0, -1],
  desc: new Uint32Array(DESC_WORDS).fill(id),
  createdMs: 0,
  anchored: true,
  prior: false,
  lastSeenMs: 100,
  lastPx: { x: 10, y: 10 },
  seen: 10,
  outliers: 0,
  A: Float64Array.from([50, 0, 0, 0, 50, 0, 0, 0, 50]),
  nObs: 10,
  ...extra,
});

describe('MapBuilder bookkeeping', () => {
  it('keeps evicted landmarks, drops rejected ones and filters by quality', () => {
    const b = new MapBuilder({ focalPx: 250 });
    b.ingest({ landmarks: [snap(1), snap(2), snap(3, { anchored: false }), snap(4, { seen: 1 }), snap(5, { prior: true }), snap(6, { nObs: 1 })], keyframes: [], rejected: [] });
    // Landmark 1 evicted by the tracker (absent), 2 rejected as an outlier.
    b.ingest({ landmarks: [], keyframes: [], rejected: [2] });
    const m = b.build();
    expect(m.landmarks.map((l) => l.localId)).toEqual([1]);
    expect(m.stats).toMatchObject({ seen: 5, retained: 4, rejected: 1, exported: 1 });
    expect(m.stats.filtered).toMatchObject({ notAnchored: 1, fewObservations: 1, sigmaUnknown: 1 });
    expect(m.landmarks[0]!.sigmaM).toBeGreaterThan(0);
  });

  it('adds the drift-correction error to σ: exported when it fits, dropped when it does not', () => {
    const b = new MapBuilder({ focalPx: 250, maxSigmaM: 0.05 });
    b.ingest({ landmarks: [snap(1), snap(2, { driftM: 0.04 }), snap(3, { driftM: 0.06 })], keyframes: [], rejected: [] });
    const m = b.build();
    expect(m.landmarks.map((l) => l.localId)).toEqual([1, 2]);
    const [p1, p2] = m.landmarks;
    expect(p1!.driftM).toBe(0);
    expect(p2!.driftM).toBe(0.04);
    expect(p2!.sigmaM!).toBeGreaterThanOrEqual(0.04);
    expect(p2!.sigmaM! ** 2).toBeCloseTo(p1!.sigmaM! ** 2 + 0.04 ** 2, 10);
    expect(m.stats.filtered.sigmaTooLarge).toBe(1);
  });

  it('keeps coarse points only where no fine point is near (the draft has no σ to weight by)', () => {
    const b = new MapBuilder({ focalPx: 250, maxSigmaM: 0.1, fineSigmaM: 0.05, coarseGapM: 0.5 });
    // 1: fine at x=0.1; 2: coarse next to it (x=0.2) → dropped; 3: coarse alone at x=3 → kept.
    b.ingest({ landmarks: [snap(1), snap(2, { driftM: 0.06 }), snap(30, { driftM: 0.06 })], keyframes: [], rejected: [] });
    const m = b.build();
    expect(m.landmarks.map((l) => l.localId)).toEqual([1, 30]);
    expect(m.stats.filtered.coarseNearFine).toBe(1);
    expect(m.stats.exported).toBe(2);
    expect(new MapBuilder({ focalPx: 250, maxSigmaM: 0.1, coarseGapM: 0 }).build().landmarks).toEqual([]);
  });

  it('refuses an empty map and invalid session namespaces', () => {
    const b = new MapBuilder();
    expect(() => b.toDraft(SYNTHETIC_DRAFT)).toThrow(/no landmark/);
    b.ingest({ landmarks: [snap(1)], keyframes: [], rejected: [] });
    expect(() => b.toDraft({ ...SYNTHETIC_DRAFT, session: 'a-b' })).toThrow(/session/);
  });
});

describe('map from a synthetic walk (ground truth)', () => {
  const s = scenario('walk-1m');
  let r: MapBuildRun;
  let draft: MapDraftV1;
  let bytes: Buffer;
  beforeAll(() => {
    r = runAndBuild(s, { fps: 15, maxSeconds: 8 });
    draft = r.builder.toDraft(SYNTHETIC_DRAFT).draft;
    bytes = Buffer.from(JSON.stringify(draft));
  }, 120_000);

  it('exports a draft that passes the map-v1 validator unchanged', () => {
    expect(validateMapDraft(draft)).toEqual({ ok: true });
    expect(draft.landmarks.length).toBeGreaterThan(50);
    expect(new Set(draft.landmarks.map((l) => l.id)).size).toBe(draft.landmarks.length);
    expect(draft.landmarks.every((l) => l.id.startsWith('sim1-'))).toBe(true);
    expect(draft.descriptorAlgorithm).toBe('brief256-v1');
    // Synthetic maps can never be published as real ones.
    expect(checkPublishPrecondition(null, { revision: null, generation: 0 }, draft)).toEqual({ ok: false, code: 'SYNTHETIC' });
  });

  it('exports geometry only (descriptor null) when descriptors are off', () => {
    const d = r.builder.toDraft({ ...SYNTHETIC_DRAFT, descriptors: false }).draft;
    expect(validateMapDraft(d)).toEqual({ ok: true });
    expect(d.descriptorAlgorithm).toBeNull();
    expect(d.landmarks.every((l) => l.descriptor === null)).toBe(true);
    expect(() => priorFromDraft(d)).toThrow(/descriptors/);
  });

  it('carries no image data: only the contract keys', () => {
    const keys = new Set<string>();
    JSON.parse(bytes.toString(), (k, v) => (keys.add(k), v));
    keys.delete('');
    for (let i = 0; i < 10000; i++) keys.delete(String(i));
    expect([...keys].sort()).toEqual(['baseRevision', 'convention', 'descriptor', 'descriptorAlgorithm', 'frameId', 'id', 'landmarks', 'mapId', 'observations', 'position', 'producer', 'schema', 'spaceId'].sort());
  });

  it('landmarks match ground truth and σ is not overconfident', () => {
    const local = r.builder.build();
    const e = landmarkErrors(local, r.run, s);
    expect(e.n).toBe(local.landmarks.length);
    expect(e.medianM).toBeLessThan(0.015);
    expect(e.p90M).toBeLessThan(0.05);
    expect(e.within95).toBeGreaterThan(0.85);
  });

  it('keyframe poses match ground truth', () => {
    const local = r.builder.build();
    expect(local.keyframes.length).toBeGreaterThan(10);
    const gt = new Map(r.run.frames.map((f) => [f.tMs, f.gt]));
    for (const k of local.keyframes) {
      const d = rtDistance(k.camFromMap, gt.get(k.tMs)!);
      expect(d.dt).toBeLessThan(0.05);
      expect((d.dr * 180) / Math.PI).toBeLessThan(2);
    }
  });

  it('is accepted by the server HTTP boundary byte for byte', async () => {
    let seen: Buffer | null = null;
    const server = createMapServer({
      db: {
        query: async (sql: string, p: unknown[]) => {
          expect(sql).toMatch(/ingest_candidate/);
          seen = p[9] as Buffer;
          return { rows: [{ candidate_id: 'c1', replayed: false }] };
        },
      },
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    try {
      const { port } = server.address() as { port: number };
      const res = await fetch(`http://127.0.0.1:${port}/v1/spaces/${draft.spaceId}/maps/${draft.mapId}/drafts`, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + 'x'.repeat(43), 'content-type': 'application/json', 'idempotency-key': 'sim1-export-1', 'x-map-generation': '0' },
        body: new Uint8Array(bytes),
      });
      expect(res.status).toBe(202);
      expect(Buffer.compare(seen!, bytes)).toBe(0);
    } finally {
      await new Promise((ok) => server.close(ok));
    }
  });

  it('a second session relocalises against the exported map with the marker removed', () => {
    const st = relocalizeFromDraft(draft, revisitScenario(s), { fps: 10, maxSeconds: 2 });
    expect(st.firstPoseFrame).not.toBeNull();
    expect(st.firstPoseFrame!).toBeLessThan(3);
    expect(st.posedFrames).toBeGreaterThan(0.8 * st.frames);
    expect(st.medianPosErrM).toBeLessThan(0.02);
  }, 60_000);

  it('NEGATIVE: does not relocalise in a different room', () => {
    const other = revisitScenario(s);
    other.scene = { ...other.scene, quads: room({ seed: 11 }) };
    const st = relocalizeFromDraft(draft, other, { fps: 10, maxSeconds: 2 });
    expect(st.posedFrames).toBe(0);
  }, 60_000);

  it('a map made in good light is found again in 35 % of it, and still not in another room', () => {
    const dark = revisitScenario(s);
    const other = { ...dark, scene: dimScene({ ...dark.scene, quads: room({ seed: 11 }) }, 0.35) };
    dark.scene = dimScene(dark.scene, 0.35);
    const o = { fps: 10, maxSeconds: 2 };
    const st = relocalizeFromDraft(draft, dark, o);
    expect(st.firstPoseFrame).not.toBeNull();
    expect(st.firstPoseFrame!).toBeLessThan(3);
    expect(st.posedFrames).toBeGreaterThan(0.8 * st.frames);
    expect(st.medianPosErrM).toBeLessThan(0.02);
    expect(relocalizeFromDraft(draft, other, o).posedFrames).toBe(0);
    // The fixed threshold (cornerRefLuma 0) never finds it.
    expect(relocalizeFromDraft(draft, dark, { ...o, tracker: { cornerRefLuma: 0 } }).posedFrames).toBe(0);
  }, 60_000);

  it('is found under shadows that were not there when the map was made, and still not in another room', () => {
    const shaded = revisitScenario(s);
    const other = { ...shaded, scene: shadowStripes({ ...shaded.scene, quads: room({ seed: 11 }) }, 0.45, 0.6) };
    shaded.scene = shadowStripes(shaded.scene, 0.45, 0.6);
    const o = { fps: 10, maxSeconds: 2 };
    const st = relocalizeFromDraft(draft, shaded, o);
    expect(st.firstPoseFrame).not.toBeNull();
    expect(st.posedFrames).toBeGreaterThan(0.7 * st.frames);
    expect(st.maxPosErrM).toBeLessThan(0.06);
    expect(relocalizeFromDraft(draft, other, o).posedFrames).toBe(0);
    // Twenty agreeing matches at once (priorHypInliers 0) do not happen here.
    expect(relocalizeFromDraft(draft, shaded, { ...o, tracker: { priorHypInliers: 0 } }).posedFrames).toBe(0);
  }, 60_000);

  it('the exported map stays in the marker frame (RH, Y-up, metres)', () => {
    // The marker lies at the world origin on the floor (y = 0): floor landmarks have y ≈ 0.
    const local = r.builder.build();
    const floor = local.landmarks.filter((l) => Math.abs(l.X[1]) < 0.03);
    expect(floor.length).toBeGreaterThan(10);
    // Hand-held camera ~1.35 m above the floor, in front of the marker (+Z).
    for (const k of local.keyframes) {
      const c = cameraCenter(k.camFromMap);
      expect(c[1]).toBeGreaterThan(1.25);
      expect(c[1]).toBeLessThan(1.45);
    }
    expect(cameraCenter(local.keyframes[0]!.camFromMap)[2]).toBeGreaterThan(0.9);
  });
});

describe('movers (people, pets, vehicles) kept out of the map', () => {
  // 320 × 240 tracking frame, 32 × 24 mask; a person in the right half.
  const person = () => {
    const data = new Uint8Array(32 * 24);
    for (let y = 0; y < 24; y++) for (let x = 16; x < 32; x++) data[y * 32 + x] = 1;
    return { w: 32, h: 24, data };
  };
  it('drops points seen on a mover in most checks, keeps the rest', () => {
    const b = new MapBuilder({ focalPx: 250 });
    for (const t of [100, 200, 300]) {
      b.ingest({
        landmarks: [
          snap(1, { lastSeenMs: t, lastPx: { x: 40, y: 100 } }), // wall, left
          snap(2, { lastSeenMs: t, lastPx: { x: 250, y: 100 } }), // on the person
          snap(3, { lastSeenMs: t, lastPx: t === 100 ? { x: 250, y: 100 } : { x: 60, y: 100 } }), // passed behind once
          snap(4, { lastSeenMs: 50, lastPx: { x: 250, y: 100 } }), // not seen this frame: no vote
        ],
        keyframes: [],
        rejected: [],
      });
      b.markMovers(person(), 320, 240, t);
    }
    const m = b.build();
    expect(m.landmarks.map((l) => l.localId)).toEqual([1, 3, 4]);
    expect(m.stats.filtered.onMover).toBe(1);
  });

  it('a mask edge is grown: a point a few px outside the person still counts', () => {
    const b = new MapBuilder({ focalPx: 250 });
    b.ingest({ landmarks: [snap(1, { lastSeenMs: 100, lastPx: { x: 155, y: 50 } })], keyframes: [], rejected: [] });
    expect(b.markMovers(person(), 320, 240, 100)).toBe(1);
  });
});
