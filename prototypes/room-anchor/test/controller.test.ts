import { describe, expect, it } from 'vitest';
import { analyze } from '../../../bench/src/analyze.ts';
import { parseJsonl } from '../../../bench/src/validate.ts';
import { RoomController } from '../src/controller.ts';
import { apply, compose, qFromYaw, type Pose, type Vec3 } from '../../marker-core/src/math.ts';
import { Recorder, makeRunRecord } from '../src/recorder.ts';
import { MemoryKV, RoomStore, parseRoom } from '../src/store.ts';

// Physical room (ground truth), in room coordinates.
const R1: Vec3 = [0, 0, 0];
const R2: Vec3 = [2, 0, 0];
const T1: Vec3 = [1.5, 0, 1.0];

function setup(kv = new MemoryKV(), runId = 'run-1') {
  const store = new RoomStore(kv);
  const rec = new Recorder(kv);
  rec.add(makeRunRecord({ runId, appVersion: 'test', model: 'SM-A515F', roomId: 'room-a', lighting: 'normal' }));
  const c = new RoomController(store, rec, runId, 'room-a', () => new Date('2026-12-11T10:00:00Z'));
  return { kv, store, rec, c };
}

describe('RoomController: create → persist → relocalize → measure', () => {
  it('re-finds the anchor after an app restart with a different session origin', () => {
    const kv = new MemoryKV();
    // Session A: arbitrary origin.
    const A: Pose = { t: [0.4, -1.4, -0.3], q: qFromYaw(0.8) };
    const s1 = setup(kv, 'run-1');
    s1.c.onSessionStart(0);
    expect(s1.c.currentAttempt).toBeNull(); // no room yet: creation, not relocalization
    expect(s1.c.setMark('R1', apply(A, R1), 100).ok).toBe(true);
    expect(s1.c.setMark('R2', apply(A, R2), 200).message).toMatch(/created/);
    expect(s1.c.createAnchor('T1', apply(A, T1)).ok).toBe(true);
    // Measuring in the creation frame is refused: it would only measure tap noise.
    expect(s1.c.measureTap('T1', apply(A, T1)).ok).toBe(false);
    s1.c.onSessionEnd();

    // App restart: new controller from the same storage, session B with another origin.
    const B: Pose = { t: [-1, -1.5, 2], q: qFromYaw(-2.0) };
    const s2 = setup(kv, 'run-2');
    expect(s2.c.hasRoom).toBe(true);
    s2.c.onSessionStart(1000);
    expect(s2.c.currentAttempt?.sessionKind).toBe('app-restart');
    s2.c.setMark('R1', apply(B, R1), 3000);
    expect(s2.c.setMark('R2', apply(B, R2), 4500).ok).toBe(true);
    const [shown] = s2.c.anchorsInSession();
    const expected = apply(B, T1);
    shown!.pose.t.forEach((v, i) => expect(v).toBeCloseTo(expected[i]!, 9));

    // Physical mark aimed 2 cm off along room +Z → error vector = anchor − truth = (0,0,−0.02).
    const tap = apply(B, [T1[0], T1[1], T1[2] + 0.02]);
    expect(s2.c.measureTap('T1', tap).message).toMatch(/2\.0 cm/);
    expect(s2.c.rulerError('T1', 1.5).ok).toBe(true);

    const records = parseJsonl(s2.rec.toJsonl()); // validates against the bench schema
    const reloc = records.find((r) => r.kind === 'reloc');
    expect(reloc).toMatchObject({ success: true, timeToRelocalizeMs: 3500, sessionKind: 'app-restart' });
    const tapErr = records.find((r) => r.kind === 'anchor-error' && r.measuredBy === 'xr-tap');
    expect(tapErr).toMatchObject({ targetId: 'T1' });
    if (tapErr?.kind === 'anchor-error') {
      expect(tapErr.errorVec![2]).toBeCloseTo(-0.02, 9);
      expect(tapErr.horizontalM).toBeCloseTo(0.02, 9);
      expect(tapErr.distanceFromOriginM).toBeCloseTo(Math.hypot(1.5, 1), 9);
    }
    const report = analyze(records);
    expect(report.accuracyGroups[0]!.accuracy.ruler!.horizontalM.p50).toBeCloseTo(0.015);
  });

  it('records failures, new-session and same-session attempts', () => {
    const { c, rec } = setup();
    c.onSessionStart(0);
    c.setMark('R1', R1, 0);
    c.setMark('R2', R2, 0);
    expect(c.reRegister(10).ok).toBe(true);
    expect(c.currentAttempt?.sessionKind).toBe('same-session');
    expect(c.relocFailed('marks-not-visible').ok).toBe(true);
    c.onSessionStart(100);
    expect(c.currentAttempt?.sessionKind).toBe('new-session');
    c.onSessionEnd(); // abandoned → failure
    const fails = rec.all().filter((r) => r.kind === 'reloc' && !r.success);
    expect(fails.map((r) => (r.kind === 'reloc' ? r.failureReason : ''))).toEqual(['marks-not-visible', 'session-ended']);
  });

  it('rejects degenerate marks without losing R1', () => {
    const { c } = setup();
    c.onSessionStart(0);
    c.setMark('R1', R1, 0);
    const r = c.setMark('R2', [0.2, 0, 0], 0);
    expect(r.ok).toBe(false);
    expect(c.marks.R1).toEqual(R1);
    expect(c.frame).toBeNull();
  });

  it('warns when the baseline differs from creation', () => {
    const kv = new MemoryKV();
    const a = setup(kv);
    a.c.onSessionStart(0);
    a.c.setMark('R1', R1, 0);
    a.c.setMark('R2', R2, 0);
    const b = setup(kv, 'run-2');
    b.c.onSessionStart(0);
    b.c.setMark('R1', R1, 0);
    expect(b.c.setMark('R2', [2.3, 0, 0], 0).message).toMatch(/WARNING/);
  });

  it('records tap repeatability and loop drift in room axes', () => {
    const { c, rec } = setup();
    const S: Pose = { t: [0, -1.4, 0], q: qFromYaw(Math.PI / 2) };
    c.onSessionStart(0);
    c.setMark('R1', apply(S, R1), 0);
    c.setMark('R2', apply(S, R2), 0);
    c.tapRepeatSample('R1', apply(S, [0.01, 0, 0]));
    c.tapRepeatSample('R1', apply(S, [-0.01, 0, 0]));
    expect(c.saveTapRepeat().ok).toBe(true);
    c.loopStart('R1', apply(S, R1), 0);
    c.onViewerPosition([0, 0, 0]);
    c.onViewerPosition([3, 0, 0]);
    c.onViewerPosition([3, 0, 4]);
    expect(c.loopEnd(apply(S, [0.05, 0, 0]), 60000).ok).toBe(true);
    const drift = rec.all().find((r) => r.kind === 'drift');
    expect(drift?.kind === 'drift' && drift.pathLengthM).toBeCloseTo(7);
    if (drift?.kind === 'drift') {
      expect(drift.returnErrorVec[0]).toBeCloseTo(0.05, 9);
      expect(drift.returnErrorVec[2]).toBeCloseTo(0, 9);
    }
    expect(() => parseJsonl(rec.toJsonl())).not.toThrow();
  });

  it('deleting a room removes it from storage', () => {
    const { c, store } = setup();
    c.onSessionStart(0);
    c.setMark('R1', R1, 0);
    c.setMark('R2', R2, 0);
    expect(store.listRoomIds()).toEqual(['room-a']);
    c.deleteRoom();
    expect(store.listRoomIds()).toEqual([]);
  });
});

describe('RoomController: printed markers', () => {
  // Markers in the room (ground truth): A on the floor, B on the floor, C on a wall. Gravity-aligned frames.
  const mA: Pose = { t: [0.8, 0, 0.5], q: qFromYaw(0.3) };
  const mB: Pose = { t: [2.5, 0, -1.0], q: qFromYaw(-0.7) };
  const mC: Pose = { t: [0, 1.4, -2.0], q: qFromYaw(0) };
  const obs = (markerId: number, sessionFromMarker: Pose, sizeM = 0.17) => ({ markerId, sizeM, sessionFromMarker });

  function roomWithMarkers(kv: MemoryKV) {
    const A: Pose = { t: [0.4, -1.4, -0.3], q: qFromYaw(0.8) };
    const s1 = setup(kv, 'run-1');
    s1.c.onSessionStart(0);
    s1.c.setMark('R1', apply(A, R1), 0);
    s1.c.setMark('R2', apply(A, R2), 0);
    s1.c.createAnchor('T1', apply(A, T1));
    expect(s1.c.attachMarker(0, 0.17, 'floor', compose(A, mA)).message).toMatch(/#0 v1 \(floor\) bound/);
    expect(s1.c.attachMarker(1, 0.17, 'floor', compose(A, mB)).ok).toBe(true);
    expect(s1.c.attachMarker(2, 0.17, 'wall', compose(A, mC)).message).toMatch(/3 active/);
    s1.c.onSessionEnd();
  }

  it('relocalizes by one marker after restart, but reports it as unverified', () => {
    const kv = new MemoryKV();
    roomWithMarkers(kv);
    const B: Pose = { t: [-1, -1.5, 2], q: qFromYaw(-2.0) };
    const s2 = setup(kv, 'run-2');
    s2.c.onSessionStart(1000);
    expect(s2.c.onMarkerObservations([obs(5, compose(B, mA))], 1500)).toBeNull(); // unknown id: ignored
    expect(s2.c.onMarkerObservations([obs(0, compose(B, mA), 0.2)], 1500)!.ok).toBe(false); // wrong size
    const r = s2.c.onMarkerObservations([obs(0, compose(B, mA))], 2200)!;
    expect(r.ok).toBe(true);
    expect(r.message).toMatch(/not verified/);
    const shown = s2.c.anchorsInSession()[0]!.pose.t;
    apply(B, T1).forEach((v, i) => expect(shown[i]).toBeCloseTo(v, 9));
    const reloc = s2.rec.all().find((x) => x.kind === 'reloc');
    expect(reloc).toMatchObject({ success: true, timeToRelocalizeMs: 1200, markersUsed: 1, markersRejected: 0, verified: false });
    parseJsonl(s2.rec.toJsonl()); // still valid bench records
  });

  it('a moved marker does not move the room: it is outvoted and marked suspect', () => {
    const kv = new MemoryKV();
    roomWithMarkers(kv);
    const B: Pose = { t: [-1, -1.5, 2], q: qFromYaw(-2.0) };
    const s2 = setup(kv, 'run-2');
    s2.c.onSessionStart(1000);
    const movedA: Pose = { t: [1.2, 0, 0.6], q: qFromYaw(0.5) }; // somebody pushed marker 0
    const r = s2.c.onMarkerObservations([obs(0, compose(B, movedA)), obs(1, compose(B, mB)), obs(2, compose(B, mC))], 2000)!;
    expect(r.message).toMatch(/#0 \(off by/);
    const shown = s2.c.anchorsInSession()[0]!.pose.t;
    apply(B, T1).forEach((v, i) => expect(shown[i]).toBeCloseTo(v, 9));
    expect(s2.store.load('room-a')!.markers.find((m) => m.markerId === 0)!.status).toBe('suspect');
    expect(s2.rec.all().find((x) => x.kind === 'reloc')).toMatchObject({ markersUsed: 2, markersRejected: 1, verified: true });
  });

  it('detects a marker moved during the session and restores it when it is back', () => {
    const kv = new MemoryKV();
    roomWithMarkers(kv);
    const s2 = setup(kv, 'run-2');
    const B: Pose = { t: [0, 0, 0], q: qFromYaw(0) };
    s2.c.onSessionStart(0);
    // Room localized by markers 0 and 2: independent of marker 1.
    s2.c.onMarkerObservations([obs(0, compose(B, mA)), obs(2, compose(B, mC))], 100);
    const moved: Pose = { t: [2.6, 0, -0.9], q: qFromYaw(-0.7) };
    let r = null;
    for (let i = 0; i < 5; i++) r = s2.c.checkMarkers([obs(1, compose(B, moved))]) ?? r;
    expect(r!.ok).toBe(false);
    expect(s2.store.load('room-a')!.markers.find((m) => m.markerId === 1)!.status).toBe('suspect');
    for (let i = 0; i < 5; i++) r = s2.c.checkMarkers([obs(1, compose(B, mB))]) ?? r;
    expect(r!.message).toMatch(/restored/);
  });

  it('a suspect marker is not restored by a frame that it helped to establish', () => {
    const kv = new MemoryKV();
    roomWithMarkers(kv);
    const s2 = setup(kv, 'run-2');
    s2.c.onSessionStart(0);
    s2.c.onMarkerObservations([obs(1, mB), obs(2, mC)], 100); // frame from markers 1 and 2
    let r = null;
    for (let i = 0; i < 5; i++) r = s2.c.checkMarkers([obs(1, { t: [2.9, 0, -0.6], q: qFromYaw(-0.7) })]) ?? r;
    expect(s2.store.load('room-a')!.markers.find((m) => m.markerId === 1)!.status).toBe('suspect');
    r = null;
    for (let i = 0; i < 10; i++) r = s2.c.checkMarkers([obs(1, mB)]) ?? r;
    expect(r).toBeNull();
    expect(s2.store.load('room-a')!.markers.find((m) => m.markerId === 1)!.status).toBe('suspect');
  });

  it('two disagreeing markers → no frame, nothing demoted', () => {
    const kv = new MemoryKV();
    roomWithMarkers(kv);
    const s2 = setup(kv, 'run-2');
    s2.c.onSessionStart(0);
    const shift: Pose = { t: [0.5, 0, 0], q: qFromYaw(0) };
    // Only 0 and 1 visible, 1 moved: 2 markers disagree → conflict, nothing demoted.
    const r = s2.c.onMarkerObservations([obs(0, mA), obs(1, compose(shift, mB))], 100)!;
    expect(r.ok).toBe(false);
    expect(s2.c.frame).toBeNull();
    expect(s2.store.load('room-a')!.markers.every((m) => m.status === 'active')).toBe(true);
  });

  it('duplicate ids in one frame are ignored, not counted twice', () => {
    const kv = new MemoryKV();
    roomWithMarkers(kv);
    const s2 = setup(kv, 'run-2');
    s2.c.onSessionStart(0);
    const shift: Pose = { t: [0.5, 0, 0], q: qFromYaw(0) };
    const r = s2.c.onMarkerObservations([obs(1, compose(shift, mB)), obs(1, compose(shift, mB)), obs(0, mA)], 100)!;
    expect(r.message).toMatch(/#1 seen twice: ignored/);
    expect(r.message).toMatch(/single marker, not verified/);
    apply(s2.c.frame!, [0, 0, 0]).forEach((v) => expect(Math.abs(v)).toBeLessThan(1e-9));
  });

  it('re-binding creates a new version and retires the old one', () => {
    const kv = new MemoryKV();
    roomWithMarkers(kv);
    const s2 = setup(kv, 'run-2');
    s2.c.onSessionStart(0);
    s2.c.onMarkerObservations([obs(1, mB), obs(2, mC)], 100);
    expect(s2.c.attachMarker(0, 0.17, 'floor', { t: [1, 0, 1], q: qFromYaw(0) }).message).toMatch(/#0 v2/);
    const m0 = s2.store.load('room-a')!.markers.filter((m) => m.markerId === 0);
    expect(m0.map((m) => [m.version, m.status])).toEqual([
      [1, 'retired'],
      [2, 'active'],
    ]);
  });

  it('creates a room on a marker when none exists', () => {
    const { c, store } = setup();
    c.onSessionStart(0);
    const S: Pose = { t: [0.5, -1.3, 0.2], q: qFromYaw(1.0) };
    expect(c.onMarkerObservations([obs(3, S)], 10)!.message).toMatch(/created on marker #3 v1/);
    expect(store.load('room-a')?.method).toBe('marker-aruco');
    expect(store.load('room-a')?.markers[0]?.markerId).toBe(3);
    expect(c.frame).toEqual(S);
  });
});

describe('store validation', () => {
  it('ignores corrupted or tampered rooms', () => {
    expect(parseRoom('nope')).toBeNull();
    expect(parseRoom(JSON.stringify({ schema: 1, roomId: '../x', method: 'reference-points-2pt', createdAt: 'x', baselineM: 1, anchors: [] }))).toBeNull();
    const badQuat = {
      schema: 1,
      roomId: 'r',
      method: 'reference-points-2pt',
      createdAt: 'x',
      baselineM: 1,
      anchors: [{ anchorId: 'a', targetId: 'T1', createdAt: 'x', poseRoom: { t: [0, 0, 0], q: [0, 0, 0, 2] } }],
    };
    expect(parseRoom(JSON.stringify(badQuat))).toBeNull();
    const badMarker = { ...badQuat, anchors: [], marker: { id: -1, sizeM: 0.17, roomFromMarker: { t: [0, 0, 0], q: [0, 0, 0, 1] } } };
    expect(parseRoom(JSON.stringify(badMarker))).toBeNull();
    const goodMarker = { ...badMarker, marker: { id: 4, sizeM: 0.17, roomFromMarker: { t: [0, 0, 0], q: [0, 0, 0, 1] } } };
    // Schema 1 rooms are migrated to versioned bindings.
    const migrated = parseRoom(JSON.stringify(goodMarker))!;
    expect(migrated.schema).toBe(3);
    expect(migrated.markers).toEqual([
      {
        dictionary: 'ARUCO_MIP_36h12',
        markerId: 4,
        instanceId: 'legacy-4-v1',
        version: 1,
        sizeM: 0.17,
        surface: 'floor',
        roomFromMarker: { t: [0, 0, 0], q: [0, 0, 0, 1] },
        boundAt: 'x',
        status: 'active',
      },
    ]);
    // Schema 2 (no dictionary / instance): migrated with per-version legacy instances.
    const { dictionary: _d, instanceId: _i, ...v2b } = migrated.markers[0]!;
    const v2 = { ...migrated, schema: 2, markers: [{ ...v2b, status: 'retired' }, { ...v2b, version: 2 }] };
    expect(parseRoom(JSON.stringify(v2))!.markers.map((m) => m.instanceId)).toEqual(['legacy-4-v1', 'legacy-4-v2']);
    // A schema 2 record that already claims the new fields is not a known producer: rejected.
    expect(parseRoom(JSON.stringify({ ...v2, markers: [migrated.markers[0]] }))).toBeNull();
    // Schema 3 without the new fields: rejected, not guessed.
    expect(parseRoom(JSON.stringify({ ...migrated, markers: [v2b] }))).toBeNull();
    // One instance id under two printed ids: rejected.
    expect(parseRoom(JSON.stringify({ ...migrated, markers: [migrated.markers[0], { ...migrated.markers[0], markerId: 5 }] }))).toBeNull();
    // Schema 3: duplicate active versions of one id are rejected.
    const dup = { ...migrated, markers: [migrated.markers[0], { ...migrated.markers[0], version: 2 }] };
    expect(parseRoom(JSON.stringify(dup))).toBeNull();
    expect(parseRoom(JSON.stringify({ ...dup, markers: [{ ...migrated.markers[0], status: 'retired' }, dup.markers[1]] }))?.markers).toHaveLength(2);
    expect(parseRoom(JSON.stringify({ ...migrated, markers: [{ ...migrated.markers[0], surface: 'ceiling' }] }))).toBeNull();
  });
});
