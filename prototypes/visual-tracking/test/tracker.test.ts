/**
 * End-to-end tracker tests on short SYNTHETIC sequences (rendered images,
 * real marker detector). The full scenarios with metrics run in the bench
 * (npm run bench); these keep CI fast and catch behavioural regressions.
 */
import { describe, expect, it } from 'vitest';
import { cameraCenter, mapFromCameraGL, rtDistance, vnorm, vsub } from '../src/geometry.ts';
import { decodeRecording, Recorder } from '../src/recording.ts';
import { sceneSegments } from '../src/overlay.ts';
import { VisualTracker } from '../src/tracker.ts';
import { WorkerCore, type FrameReply, type GeometryReply, type CoverageReply, type DraftReply } from '../src/protocol.ts';
import { priorFromDraft } from '../src/mapping.ts';
import { makeGray } from '../src/image.ts';
import { runScenario } from '../sim/runner.ts';
import { MARKER_ID, MARKER_SIZE_M, scenario } from '../sim/scenarios.ts';
import { grayToRgba, renderGray } from '../sim/scene.ts';
import { computeMetrics } from '../bench/metrics.ts';
import { checkExpectations } from '../bench/expect.ts';

const posErr = (f: ReturnType<typeof runScenario>['frames'][number]) => vnorm(vsub(cameraCenter(f.out.camFromMap!), cameraCenter(f.gt)));

describe('tracker on synthetic sequences', () => {
  it('initialises from the marker, builds a metric map and keeps tracking after the marker leaves', () => {
    const run = runScenario(scenario('walk-1m'), { fps: 15, maxSeconds: 8 });
    const fr = run.frames;
    expect(fr[0]!.out.events).toContain('initialized');
    const withMap = fr.filter((f) => f.out.source === 'marker+map');
    expect(withMap.length).toBeGreaterThan(20);
    // After 6 s the marker is out of view: pose from the map only, error small and metric.
    const late = fr.filter((f) => f.tMs >= 6000);
    expect(late.length).toBeGreaterThan(20);
    for (const f of late) {
      expect(f.out.markerVisible).toBe(false);
      expect(f.out.camFromMap).not.toBeNull();
      expect(f.out.source).toBe('map');
      expect(posErr(f)).toBeLessThan(0.08);
    }
    expect(late.at(-1)!.out.sinceMarker.pathM).toBeGreaterThan(0.4);
    expect(Math.max(...fr.map((f) => f.out.stats.landmarks))).toBeGreaterThan(100);
  }, 120_000);

  it('the detector is skipped only while the map carries a well-supported pose', () => {
    // Regression (walk-3m at 15 fps, detector every 3rd frame): skipping the detector while the
    // map support thins out let the marker frame arrive after the map pose had failed, and the
    // whole map made since the marker was dropped.
    const run = runScenario(scenario('walk-1m'), { fps: 15, maxSeconds: 8, detectEvery: 3 });
    const fr = run.frames;
    const skipped = fr.map((f, i) => ({ f, prev: fr[i - 1] })).filter(({ f }) => !f.detectorRan);
    expect(skipped.length).toBeGreaterThan(20);
    for (const { prev } of skipped) {
      expect(prev).toBeDefined();
      expect(prev!.out.state).toBe('tracking');
      expect(['map', 'marker+map']).toContain(prev!.out.source);
      expect(prev!.out.stats.inliers).toBeGreaterThanOrEqual(40);
    }
    expect(fr[0]!.detectorRan).toBe(true);
  }, 120_000);

  it('keeps the pose on a slow turn to an unmapped wall in a portrait phone frame (regression)', () => {
    // 480×640 sees a narrow strip of the room: the first wall left the view about 7 s in, before any point
    // of the second one had 3° of parallax, and the pose was lost until the marker came back.
    const run = runScenario(scenario('twin-walls'), { width: 480, height: 640, hfovDeg: 51, trackFull: true, fps: 15, detectEvery: 3, maxSeconds: 9.5, imu: {}, seed: 2 });
    const late = run.frames.filter((f) => f.tMs >= 7500);
    expect(late.length).toBeGreaterThan(25);
    for (const f of late) {
      expect(f.out.camFromMap).not.toBeNull();
      expect(posErr(f)).toBeLessThan(0.15);
    }
  }, 240_000);

  it('never initialises on a marker with another id (negative fixture)', () => {
    const run = runScenario(scenario('wrong-marker'), { fps: 10, maxSeconds: 3 });
    expect(run.frames.every((f) => f.out.state === 'initializing' && f.out.camFromMap === null)).toBe(true);
    expect(run.frames.some((f) => f.out.stats.ignoredMarkers > 0)).toBe(true);
    expect(checkExpectations(scenario('wrong-marker'), computeMetrics(run))).toEqual([]);
  }, 60_000);

  it('dark blank walls with strong sensor noise: noise does not become a map and a pose (negative fixture)', () => {
    const run = runScenario(scenario('dark-low-texture'), { fps: 15, maxSeconds: 13, noise: 5, width: 320, height: 426, hfovDeg: 51, trackFull: true });
    const m = computeMetrics(run);
    expect(m.initialized).toBe(true);
    expect(m.grossErrors).toBe(0);
    expect(run.frames.filter((f) => f.tMs > 11_000).every((f) => f.out.camFromMap === null)).toBe(true);
  }, 60_000);

  it('dark room: keeps the pose after the marker leaves; with the fixed corner threshold it is lost', () => {
    const o = { fps: 10, maxSeconds: 13 };
    const late = (r: ReturnType<typeof runScenario>) => r.frames.filter((f) => f.tMs > 10_500);
    const lit = late(runScenario(scenario('dark-room'), o));
    expect(lit.filter((f) => f.out.camFromMap !== null).length).toBeGreaterThan(0.9 * lit.length);
    const fixed = late(runScenario(scenario('dark-room'), { ...o, tracker: { cornerRefLuma: 0, spawnRefLuma: 0 } }));
    expect(fixed.filter((f) => f.out.camFromMap !== null).length).toBe(0);
  }, 60_000);

  it('does not fabricate a pose on blank walls once the marker is gone (negative fixture)', () => {
    const run = runScenario(scenario('low-texture'), { fps: 10, maxSeconds: 9 });
    const m = computeMetrics(run);
    expect(m.initialized).toBe(true);
    expect(m.grossErrors).toBe(0);
    const late = run.frames.filter((f) => f.tMs > 7000);
    expect(late.every((f) => f.out.camFromMap === null || posErr(f) < 0.15)).toBe(true);
    expect(late.some((f) => f.out.state === 'lost')).toBe(true);
  }, 60_000);

  it('corrects a large drift on reacquisition and then agrees with the marker (regression)', () => {
    // walk-3m drifts by ~20 cm while the marker is away (pure VO). The correction used to be fused with
    // the drifting landmarks, landed on a wrong pose, and every later marker frame was a "conflict".
    const run = runScenario(scenario('walk-3m'), { fps: 20, tracker: { localBA: false } }); // BA keeps the drift too small to exercise the correction
    const re = run.frames.find((f) => f.out.events.includes('marker-reacquired'))!;
    expect(re.out.drift?.accepted).toBe(true);
    expect(re.out.drift!.driftM).toBeGreaterThan(0.08);
    const after = run.frames.filter((f) => f.tMs > re.tMs);
    expect(after.some((f) => f.out.consistency === 'conflict')).toBe(false);
    // With the marker in view after the correction, the pose agrees with the truth.
    const late = after.filter((f) => f.tMs > re.tMs + 500 && f.out.camFromMap && f.out.source === 'marker+map');
    expect(late.length).toBeGreaterThan(10);
    expect(Math.max(...late.map(posErr))).toBeLessThan(0.05);
  }, 120_000);

  it('repeated timestamps return the previous result unchanged', () => {
    const t = new VisualTracker({ markerId: MARKER_ID, markerSizeM: MARKER_SIZE_M });
    const K = { fx: 251.2, fy: 251.2, cx: 159.5, cy: 119.5, width: 320, height: 240 };
    const g = makeGray(320, 240);
    const a = t.process({ tMs: 10, gray: g, K, markers: [] });
    const b = t.process({ tMs: 10, gray: g, K, markers: [] });
    expect(b.events).toEqual(['duplicate-frame']);
    expect(b.state).toBe(a.state);
    const c = t.process({ tMs: 5, gray: g, K, markers: [] });
    expect(c.events).toEqual(['duplicate-frame']);
  });
});

describe('worker core, recording, overlay', () => {
  it('worker: calibrating focal → prior after the timeout; frames tracked; buffers handed back', () => {
    const core = new WorkerCore(() => performance.now());
    core.handle({ type: 'start', cfg: { markerId: MARKER_ID, markerSizeM: MARKER_SIZE_M }, hfovDeg: null, focalTimeoutMs: 150, detectEvery: 1, recordGray: true });
    const s = scenario('walk-1m');
    const K = { fx: 251.2, fy: 251.2, cx: 159.5, cy: 119.5, width: 320, height: 240 };
    const replies: FrameReply[] = [];
    for (let i = 0; i < 6; i++) {
      const rgba = grayToRgba(renderGray(K, s.traj.at(i / 10), s.scene, { noise: 2 }));
      const { reply, transfer } = core.handle({ type: 'frame', seq: i, tMs: i * 100, width: 320, height: 240, buffer: rgba.buffer as ArrayBuffer });
      expect(reply?.type).toBe('frame');
      expect(transfer.length).toBe(2);
      replies.push(reply as FrameReply);
    }
    expect(replies[0]!.intrinsics).toBe('calibrating');
    expect(replies.at(-1)!.intrinsics).toBe('prior');
    expect(replies.some((r) => r.out.events.includes('initialized'))).toBe(true);
    expect(replies.at(-1)!.gray!.length).toBe(320 * 240);
  });

  it('worker: skipping the detector (detectEvery > 1) does not lose a map that is still being built', () => {
    // Regression (found by the bundle e2e): adaptive levels skip the detector on tracking frames,
    // but right after initialisation the pose comes from the marker alone; a frame without the
    // detector then had no map to track from, was 'lost', and the map was never built.
    const f = 320 / Math.tan((65 * Math.PI) / 360);
    const K = { fx: f, fy: f, cx: 319.5, cy: 239.5, width: 640, height: 480 };
    const s = scenario('walk-1m');
    const core = new WorkerCore(() => performance.now());
    core.handle({ type: 'start', cfg: { markerId: MARKER_ID, markerSizeM: MARKER_SIZE_M }, hfovDeg: 65, focalTimeoutMs: 0, detectEvery: 3, recordGray: false });
    const out: FrameReply[] = [];
    for (let i = 0; i < 60; i++) {
      const rgba = grayToRgba(renderGray(K, s.traj.at(i / 15), s.scene, { noise: 2 }));
      out.push(core.handle({ type: 'frame', seq: i, tMs: (i * 1000) / 15, width: 640, height: 480, buffer: rgba.buffer as ArrayBuffer }).reply as FrameReply);
    }
    expect(out.filter((r) => r.out.state === 'lost').length).toBe(0);
    expect(out.some((r) => r.out.source === 'marker+map')).toBe(true);
    expect(out.filter((r) => !r.detectorRan).length).toBeGreaterThan(20);
    expect(out.at(-1)!.out.stats.landmarks).toBeGreaterThan(150);
    // Room geometry from the worker's map: the floor under the marker at y = 0.
    const g = core.handle({ type: 'geometry', id: 1 }).reply as GeometryReply;
    expect(g.type).toBe('geometry');
    expect(g.id).toBe(1);
    expect(Math.abs(g.geometry!.floor!.y)).toBeLessThan(0.02);
    expect(g.geometry!.grid!.cells.length).toBeGreaterThan(0);
    // Scan coverage: walk-1m looks mostly one way (−Z / +X side), so the hint asks for more.
    const c = core.handle({ type: 'coverage', id: 2 }).reply as CoverageReply;
    expect(c.id).toBe(2);
    expect(c.coverage!.score).toBeGreaterThan(0);
    expect(c.coverage!.score).toBeLessThan(0.6);
    expect(c.hint).not.toBeNull();
    expect(c.hint!.kind).not.toBe('done');
    // Room capture: the worker's map as a map draft with descriptors (no images), usable as a prior map.
    const d = core.handle({ type: 'draft', id: 3, spaceId: 'lab', mapId: 'room-1', frameId: 'frame-1' }).reply as DraftReply;
    expect(d).toMatchObject({ type: 'draft', id: 3, error: null });
    expect(d.draft!.descriptorAlgorithm).toBe('brief256-v1');
    expect(d.draft!.producer).toBe('device');
    expect(d.draft!.landmarks.length).toBeGreaterThan(50);
    expect(d.stats!.exported).toBe(d.draft!.landmarks.length);
    expect(Object.keys(d.draft!.landmarks[0]!).sort()).toEqual(['descriptor', 'id', 'observations', 'position']);
    expect(priorFromDraft(d.draft!).length).toBe(d.draft!.landmarks.length);
  }, 120_000);

  it('worker: geometry before any map is null', () => {
    const core = new WorkerCore(() => 0);
    expect((core.handle({ type: 'geometry', id: 2 }).reply as GeometryReply).geometry).toBeNull();
    expect(core.handle({ type: 'coverage', id: 3 }).reply).toMatchObject({ type: 'coverage', id: 3, coverage: null, hint: null });
    const d = core.handle({ type: 'draft', id: 4, spaceId: 'lab', mapId: 'm', frameId: 'f' }).reply as DraftReply;
    expect(d.draft).toBeNull();
    expect(d.error).toMatch(/no landmark/);
  });

  it('recording round trip', () => {
    const r = new Recorder(3);
    r.addFrame(1, new Uint8Array([1, 2, 3, 4]));
    r.addFrame(2, new Uint8Array([5, 6, 7, 8]));
    r.addImu({ tMs: 1.5, kind: 'motion', v: [0, 9.8, 0, 0, 0, 0], interval: 16 });
    const parts = r.encode({ createdAt: 'x', width: 2, height: 2, K: null, intrinsicsSource: 'prior', marker: { id: 7, sizeM: 0.18 }, orientation: 'portrait-primary', userAgent: 'test' });
    const buf = new Uint8Array(parts.reduce((a, p) => a + p.byteLength, 0));
    let o = 0;
    for (const p of parts) {
      buf.set(p, o);
      o += p.byteLength;
    }
    const d = decodeRecording(buf);
    expect(d.header.frames.map((f) => f.tMs)).toEqual([1, 2]);
    expect([...d.frame(1)]).toEqual([5, 6, 7, 8]);
    expect(d.header.imu.length).toBe(1);
    expect(() => decodeRecording(buf.subarray(0, buf.length - 1))).toThrow();
  });

  it('overlay: the cube base projects onto the marker corners', () => {
    const s = scenario('walk-1m');
    const K = { fx: 251.2, fy: 251.2, cx: 159.5, cy: 119.5, width: 320, height: 240 };
    const T = s.traj.at(0);
    const segs = sceneSegments(K, mapFromCameraGL(T), MARKER_SIZE_M);
    expect(segs.filter((x) => x.kind === 'cube').length).toBe(12);
    expect(segs.some((x) => x.kind === 'grid')).toBe(true);
    expect(rtDistance(T, T).dt).toBe(0);
  });
});
