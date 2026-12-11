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

describe('RoomController: printed marker', () => {
  // Marker lying on the floor in the room at (0.8, 0, 0.5), printed +X along room yaw 0.3 rad.
  const roomFromMarker: Pose = { t: [0.8, 0, 0.5], q: qFromYaw(0.3) };

  it('attaches a marker to a reference-point room and relocalizes by it after restart', () => {
    const kv = new MemoryKV();
    const A: Pose = { t: [0.4, -1.4, -0.3], q: qFromYaw(0.8) };
    const s1 = setup(kv, 'run-1');
    s1.c.onSessionStart(0);
    s1.c.setMark('R1', apply(A, R1), 0);
    s1.c.setMark('R2', apply(A, R2), 0);
    s1.c.createAnchor('T1', apply(A, T1));
    expect(s1.c.attachMarker(0, 0.17, compose(A, roomFromMarker)).message).toMatch(/attached/);
    s1.c.onSessionEnd();

    const B: Pose = { t: [-1, -1.5, 2], q: qFromYaw(-2.0) };
    const s2 = setup(kv, 'run-2');
    s2.c.onSessionStart(1000);
    expect(s2.c.onMarkerEstimate(5, 0.17, compose(B, roomFromMarker), 1500)).toBeNull(); // other id: ignored
    expect(s2.c.onMarkerEstimate(0, 0.2, compose(B, roomFromMarker), 1500)!.ok).toBe(false); // wrong size
    expect(s2.c.onMarkerEstimate(0, 0.17, compose(B, roomFromMarker), 2200)!.ok).toBe(true);
    const shown = s2.c.anchorsInSession()[0]!.pose.t;
    apply(B, T1).forEach((v, i) => expect(shown[i]).toBeCloseTo(v, 9));
    const reloc = s2.rec.all().find((r) => r.kind === 'reloc');
    expect(reloc).toMatchObject({ success: true, timeToRelocalizeMs: 1200 });
  });

  it('creates a room on a marker when none exists', () => {
    const { c, store } = setup();
    c.onSessionStart(0);
    const S: Pose = { t: [0.5, -1.3, 0.2], q: qFromYaw(1.0) };
    expect(c.onMarkerEstimate(3, 0.17, S, 10)!.message).toMatch(/created on marker #3/);
    expect(store.load('room-a')?.method).toBe('marker-aruco');
    expect(store.load('room-a')?.marker?.id).toBe(3);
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
    expect(parseRoom(JSON.stringify(goodMarker))?.marker?.id).toBe(4);
  });
});
