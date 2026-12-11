/**
 * Prototype logic without WebXR/DOM dependencies, so the full create → persist →
 * relocalize → measure flow is unit-tested in Node. main.ts feeds it hit-test
 * points and timestamps from the XR frame loop.
 */
import type { SessionKind } from '../../../bench/src/schema.ts';
import {
  FrameError,
  apply,
  compose,
  frameFromTwoFloorPoints,
  horizontalNorm,
  invert,
  qFromYaw,
  sub,
  yawOf,
  type Pose,
  type Vec3,
} from '../../marker-core/src/math.ts';
import {
  DEFAULT_TOLERANCE,
  MarkerDriftMonitor,
  activeBindings,
  bindMarker,
  DEFAULT_DICTIONARY,
  relocalize,
  setStatus,
  type MarkerObservation,
} from '../../marker-core/src/bindings.ts';
import type { Surface } from '../../marker-core/src/surface.ts';
import { PathLength, anchorErrorRoom, displacementToRoom } from './measure.ts';
import { Recorder, isoNow, newId } from './recorder.ts';
import { STORE_SCHEMA, isValidId, type RoomStore, type StoredAnchor, type StoredRoom } from './store.ts';

export type Result = { ok: true; message: string } | { ok: false; message: string };
const ok = (message: string): Result => ({ ok: true, message });
const fail = (message: string): Result => ({ ok: false, message });

/** If R1–R2 measured now differs from creation by more than this, a mark was probably mis-aimed. */
export const BASELINE_MISMATCH_WARN_M = 0.1;

interface Attempt {
  attemptId: string;
  startMs: number;
  sessionKind: SessionKind;
  done: boolean;
  success: boolean;
}

export class RoomController {
  room: StoredRoom | null;
  frame: Pose | null = null;
  /**
   * What established `frame`: the R1/R2 marks, or a set of markers (and
   * whether they were mutually consistent). A suspect marker is restored only
   * by evidence independent of itself (uncertainty-v1 §Marker consensus).
   */
  private frameFrom: { kind: 'marks' } | { kind: 'markers'; ids: Set<number>; consistent: boolean } | null = null;
  marks: { R1?: Vec3; R2?: Vec3 } = {};
  private attempt: Attempt | null = null;
  private relocalizedThisPage = false;
  private sessionsThisPage = 0;
  private tapSeries: { markId: string; samples: Vec3[] } | null = null;
  private loop: { markId: string; startSession: Vec3; startMs: number; path: PathLength } | null = null;

  constructor(
    private readonly store: RoomStore,
    private readonly recorder: Recorder,
    readonly runId: string,
    readonly roomId: string,
    private readonly now: () => Date = () => new Date(),
  ) {
    if (!isValidId(roomId)) throw new RangeError('invalid roomId');
    this.room = store.load(roomId);
  }

  get hasRoom(): boolean {
    return this.room !== null;
  }

  get currentAttempt(): Readonly<Attempt> | null {
    return this.attempt;
  }

  /** Call when an XR session has started and tracking is available. */
  onSessionStart(nowMs: number): void {
    this.sessionsThisPage++;
    this.frame = null;
    this.frameFrom = null;
    this.marks = {};
    this.tapSeries = null;
    this.loop = null;
    this.attempt = null;
    if (this.room) {
      const kind: SessionKind = this.relocalizedThisPage || this.sessionsThisPage > 1 ? 'new-session' : 'app-restart';
      this.startAttempt(kind, nowMs);
    }
  }

  /** Call when the XR session ends. An unfinished relocalization counts as a failure. */
  onSessionEnd(): void {
    this.closeAttemptIfOpen('session-ended');
    this.loop = null;
  }

  /** Forget the current frame inside the same session and measure re-registration again. */
  reRegister(nowMs: number): Result {
    if (!this.room) return fail('no room yet: mark R1 and R2 first');
    this.closeAttemptIfOpen('abandoned');
    this.frame = null;
    this.frameFrom = null;
    this.marks = {};
    this.startAttempt('same-session', nowMs);
    return ok('re-register: mark R1 and R2 again');
  }

  private startAttempt(sessionKind: SessionKind, nowMs: number): void {
    this.attempt = { attemptId: newId('att-'), startMs: nowMs, sessionKind, done: false, success: false };
  }

  private closeAttemptIfOpen(reason: string): void {
    if (this.attempt && !this.attempt.done) this.relocFailed(reason);
  }

  setMark(mark: 'R1' | 'R2', pSession: Vec3, nowMs: number): Result {
    this.marks[mark] = pSession;
    const { R1, R2 } = this.marks;
    if (!R1 || !R2) return ok(`${mark} set`);
    let frame: Pose;
    try {
      frame = frameFromTwoFloorPoints(R1, R2);
    } catch (e) {
      if (e instanceof FrameError) {
        delete this.marks.R2;
        return fail(`${e.message}. Mark R2 again.`);
      }
      throw e;
    }
    const baseline = horizontalNorm(sub(R2, R1));
    this.frame = frame;
    this.frameFrom = { kind: 'marks' };
    if (!this.room) {
      this.room = {
        schema: STORE_SCHEMA,
        roomId: this.roomId,
        method: 'reference-points-2pt',
        createdAt: isoNow(this.now()),
        baselineM: baseline,
        markers: [],
        anchors: [],
      };
      this.store.save(this.room);
      return ok(`room "${this.roomId}" created, baseline ${baseline.toFixed(2)} m. Press "re-register" before measuring.`);
    }
    let msg = `frame registered, baseline ${baseline.toFixed(2)} m`;
    const mismatch = Math.abs(baseline - this.room.baselineM);
    if (mismatch > BASELINE_MISMATCH_WARN_M) {
      msg += ` — WARNING: differs from creation by ${(mismatch * 100).toFixed(0)} cm, check marks`;
    }
    if (this.attempt && !this.attempt.done) {
      this.attempt.done = true;
      this.attempt.success = true;
      this.relocalizedThisPage = true;
      this.recorder.add({
        kind: 'reloc',
        v: 1,
        runId: this.runId,
        attemptId: this.attempt.attemptId,
        t: isoNow(this.now()),
        sessionKind: this.attempt.sessionKind,
        success: true,
        timeToRelocalizeMs: Math.max(0, nowMs - this.attempt.startMs),
      });
    }
    return ok(msg);
  }

  /**
   * Converged marker estimates (gravity-aligned marker frames in session
   * coordinates), one per marker id seen. Creates the room on the first marker
   * if none exists; otherwise relocalizes by consensus of the bound markers
   * (marker-core/bindings.ts). Markers that disagree with the consensus are
   * marked `suspect`. Returns null when there is nothing to report.
   */
  onMarkerObservations(obs: readonly MarkerObservation[], nowMs: number, surfaceForNew: Surface = 'floor'): Result | null {
    if (obs.length === 0) return null;
    if (!this.room) {
      const first = obs[0]!;
      const { bindings, binding } = bindMarker(
        [],
        { markerId: first.markerId, sizeM: first.sizeM, surface: surfaceForNew, roomFromMarker: { t: [0, 0, 0], q: [0, 0, 0, 1] } },
        isoNow(this.now()),
      );
      this.room = {
        schema: STORE_SCHEMA,
        roomId: this.roomId,
        method: 'marker-aruco',
        createdAt: isoNow(this.now()),
        baselineM: 0,
        markers: bindings,
        anchors: [],
      };
      this.frame = first.sessionFromMarker;
      this.frameFrom = { kind: 'markers', ids: new Set([first.markerId]), consistent: false };
      this.store.save(this.room);
      return ok(`room "${this.roomId}" created on marker #${binding.markerId} v${binding.version}. Press "re-register" before measuring.`);
    }
    if (this.frame) return null;
    // Candidates must also agree where the content is (uncertainty-v1).
    const r = relocalize(this.room.markers, obs, DEFAULT_TOLERANCE, { evalPointsRoom: this.room.anchors.map((a) => a.poseRoom.t) });
    if (r.kind === 'none') {
      if (r.sizeMismatch.length) {
        return fail(`marker ${r.sizeMismatch.map((m) => `#${m.markerId}`).join(', ')}: printed size differs from the bound one`);
      }
      return null;
    }
    if (r.kind === 'conflict') {
      const ids = r.used.map((m) => `#${m.markerId}`).join(', ');
      if (r.reason === 'suspect-only') return fail(`markers ${ids} are suspect: they cannot relocalize the room without an active marker. Show another marker or re-bind.`);
      if (r.reason === 'tie') return fail(`markers ${ids} form equally large groups that disagree (up to ${(r.spreadM * 100).toFixed(0)} cm): cannot tell which was moved. Show another marker or re-bind.`);
      return fail(`markers ${ids} disagree by up to ${(r.spreadM * 100).toFixed(0)} cm: one of them was moved. Show a third marker or re-bind.`);
    }
    this.frame = r.sessionFromRoom;
    this.frameFrom = { kind: 'markers', ids: new Set(r.used.map((u) => u.markerId)), consistent: r.consistency === 'consistent' };
    // Only a consistent consensus (≥ 2 active markers) may demote another marker.
    const demote = r.consistency === 'consistent' ? r.outliers : [];
    for (const o of demote) this.room.markers = setStatus(this.room.markers, o.markerId, o.version, 'suspect', o.dictionary);
    if (demote.length) this.store.save(this.room);
    if (this.attempt && !this.attempt.done) {
      this.attempt.done = true;
      this.attempt.success = true;
      this.relocalizedThisPage = true;
      this.recorder.add({
        kind: 'reloc',
        v: 1,
        runId: this.runId,
        attemptId: this.attempt.attemptId,
        t: isoNow(this.now()),
        sessionKind: this.attempt.sessionKind,
        success: true,
        timeToRelocalizeMs: Math.max(0, nowMs - this.attempt.startMs),
        markersUsed: r.used.length,
        markersRejected: r.outliers.length,
        verified: r.verified,
      });
    }
    const used = r.used.map((m) => `#${m.markerId} v${m.version}`).join(', ');
    let msg = `relocalized by marker ${used}`;
    if (!r.verified) {
      msg += r.used.length === 1 ? ' — single marker, not verified: if it was moved, the whole room moved with it' : ' — not verified: the agreement relies on a suspect marker';
    }
    if (r.outliers.length) {
      msg += `. Marker ${r.outliers.map((o) => `#${o.markerId} (off by ${(o.posM * 100).toFixed(0)} cm, ${o.yawDeg.toFixed(1)}°)`).join(', ')} ${demote.length ? 'marked suspect' : 'disagrees'}`;
    }
    const dup = r.rejected.filter((x) => x.reason === 'duplicate-observation');
    if (dup.length) msg += `. Id ${dup.map((x) => `#${x.markerId}`).join(', ')} seen twice: ignored`;
    return ok(msg);
  }

  /**
   * Bind a printed marker to the current room frame, so later sessions (or
   * another phone, via export) can relocalize by it. Re-binding the same id
   * creates a new version and retires the old one.
   */
  attachMarker(id: number, sizeM: number, surface: Surface, sessionFromMarker: Pose): Result {
    if (!this.room || !this.frame) return fail('register the room frame first');
    if (!Number.isInteger(id) || id < 0 || !(sizeM > 0.02 && sizeM < 2)) return fail('invalid marker');
    const roomFromMarker = compose(invert(this.frame), sessionFromMarker);
    const { bindings, binding } = bindMarker(this.room.markers, { markerId: id, sizeM, surface, roomFromMarker }, isoNow(this.now()));
    this.room.markers = bindings;
    this.drift.delete(id);
    this.store.save(this.room);
    const yawDeg = (yawOf(roomFromMarker.q) * 180) / Math.PI;
    return ok(
      `marker #${id} v${binding.version} (${surface}) bound at ${horizontalNorm(roomFromMarker.t).toFixed(2)} m from origin, yaw ${yawDeg.toFixed(1)}°; ${activeBindings(this.room.markers).length} active marker(s)`,
    );
  }

  private drift = new Map<number, MarkerDriftMonitor>();

  /**
   * While the room frame is known, compare each visible bound marker with
   * where it should be. A marker that keeps disagreeing is marked suspect
   * (it was moved); a suspect one that agrees again is restored, but only
   * when the room frame came from independent evidence (the R1/R2 marks, or
   * a consistent group of other markers), never from itself.
   */
  checkMarkers(obs: readonly MarkerObservation[]): Result | null {
    if (!this.room || !this.frame) return null;
    let res: Result | null = null;
    for (const o of obs) {
      const dict = o.dictionary ?? DEFAULT_DICTIONARY;
      const b = this.room.markers.find((x) => x.dictionary === dict && x.markerId === o.markerId && x.status !== 'retired');
      if (!b || Math.abs(o.sizeM - b.sizeM) / b.sizeM > DEFAULT_TOLERANCE.sizeRel) continue;
      let m = this.drift.get(b.markerId);
      if (!m) this.drift.set(b.markerId, (m = new MarkerDriftMonitor()));
      const d = m.push(b, this.frame, o);
      if (d.state === 'moved' && b.status === 'active') {
        this.room.markers = setStatus(this.room.markers, b.markerId, b.version, 'suspect', b.dictionary);
        this.store.save(this.room);
        res = fail(`marker #${b.markerId} is ${(d.posM * 100).toFixed(0)} cm / ${d.yawDeg.toFixed(1)}° away from where it was bound: marked suspect. Re-bind it if it was moved on purpose.`);
      } else if (d.state === 'consistent' && b.status === 'suspect' && this.independentOf(b.markerId)) {
        this.room.markers = setStatus(this.room.markers, b.markerId, b.version, 'active', b.dictionary);
        this.store.save(this.room);
        res = ok(`marker #${b.markerId} agrees with the room again: restored`);
      }
    }
    return res;
  }

  private independentOf(markerId: number): boolean {
    const f = this.frameFrom;
    if (!f) return false;
    if (f.kind === 'marks') return true;
    return f.consistent && !f.ids.has(markerId);
  }

  /** Update R1/R2 when the platform refines its map (XRAnchor poses). Does not create records. */
  refineMarks(r1?: Vec3, r2?: Vec3): void {
    if (!this.frame) return;
    if (r1) this.marks.R1 = r1;
    if (r2) this.marks.R2 = r2;
    if (this.marks.R1 && this.marks.R2) {
      try {
        this.frame = frameFromTwoFloorPoints(this.marks.R1, this.marks.R2);
        this.frameFrom = { kind: 'marks' };
      } catch {
        /* keep previous frame */
      }
    }
  }

  relocFailed(reason: string): Result {
    if (!this.attempt || this.attempt.done) return fail('no open relocalization attempt');
    if (!isValidId(reason)) return fail('invalid reason');
    this.attempt.done = true;
    this.recorder.add({
      kind: 'reloc',
      v: 1,
      runId: this.runId,
      attemptId: this.attempt.attemptId,
      t: isoNow(this.now()),
      sessionKind: this.attempt.sessionKind,
      success: false,
      timeToRelocalizeMs: null,
      failureReason: reason,
    });
    return ok(`attempt recorded as failed: ${reason}`);
  }

  createAnchor(targetId: string, hitSession: Vec3): Result {
    if (!this.room || !this.frame) return fail('register the room frame first');
    if (!isValidId(targetId)) return fail('invalid target id');
    const roomFromSession = invert(this.frame);
    // Anchor orientation: yaw 0 in the room frame (objects face room +X). Position from the hit.
    const poseRoom: Pose = { t: apply(roomFromSession, hitSession), q: qFromYaw(0) };
    const anchor: StoredAnchor = { anchorId: newId('anc-'), targetId, createdAt: isoNow(this.now()), poseRoom };
    this.room.anchors = [...this.room.anchors.filter((a) => a.targetId !== targetId), anchor];
    this.store.save(this.room);
    return ok(`anchor ${anchor.anchorId} on ${targetId} saved at ${horizontalNorm(poseRoom.t).toFixed(2)} m from R1`);
  }

  anchorsInSession(): { anchor: StoredAnchor; pose: Pose }[] {
    if (!this.room || !this.frame) return [];
    const frame = this.frame;
    return this.room.anchors.map((anchor) => ({ anchor, pose: compose(frame, anchor.poseRoom) }));
  }

  private measurable(targetId: string): { anchor: StoredAnchor; attempt: Attempt } | string {
    if (!this.frame || !this.room) return 'register the room frame first';
    const attempt = this.attempt;
    if (!attempt || !attempt.success) return 'measure only after a successful relocalization (press "re-register" in the creation session)';
    const anchor = this.room.anchors.find((a) => a.targetId === targetId);
    if (!anchor) return `no anchor on ${targetId}`;
    return { anchor, attempt };
  }

  measureTap(targetId: string, tapSession: Vec3): Result {
    const m = this.measurable(targetId);
    if (typeof m === 'string') return fail(m);
    const e = anchorErrorRoom(this.frame!, m.anchor.poseRoom.t, tapSession);
    const h = Math.hypot(e[0], e[2]);
    this.recorder.add({
      kind: 'anchor-error',
      v: 1,
      runId: this.runId,
      attemptId: m.attempt.attemptId,
      anchorId: m.anchor.anchorId,
      targetId,
      measuredBy: 'xr-tap',
      errorVec: e,
      horizontalM: h,
      verticalM: e[1],
      distanceFromOriginM: horizontalNorm(m.anchor.poseRoom.t),
    });
    return ok(`${targetId}: horizontal ${(h * 100).toFixed(1)} cm, vertical ${(e[1] * 100).toFixed(1)} cm`);
  }

  rulerError(targetId: string, horizontalCm: number): Result {
    const m = this.measurable(targetId);
    if (typeof m === 'string') return fail(m);
    if (!Number.isFinite(horizontalCm) || horizontalCm < 0 || horizontalCm > 1000) return fail('enter 0–1000 cm');
    this.recorder.add({
      kind: 'anchor-error',
      v: 1,
      runId: this.runId,
      attemptId: m.attempt.attemptId,
      anchorId: m.anchor.anchorId,
      targetId,
      measuredBy: 'ruler',
      horizontalM: horizontalCm / 100,
      distanceFromOriginM: horizontalNorm(m.anchor.poseRoom.t),
    });
    return ok(`${targetId}: ruler ${horizontalCm.toFixed(1)} cm recorded`);
  }

  tapRepeatSample(markId: string, hitSession: Vec3): Result {
    if (!this.frame) return fail('register the room frame first');
    if (!isValidId(markId)) return fail('invalid mark id');
    if (!this.tapSeries || this.tapSeries.markId !== markId) this.tapSeries = { markId, samples: [] };
    this.tapSeries.samples.push(apply(invert(this.frame), hitSession));
    return ok(`${markId}: ${this.tapSeries.samples.length} samples`);
  }

  saveTapRepeat(): Result {
    const s = this.tapSeries;
    if (!s || s.samples.length < 2) return fail('need at least 2 samples');
    this.recorder.add({ kind: 'tap-repeat', v: 1, runId: this.runId, markId: s.markId, samples: s.samples });
    this.tapSeries = null;
    return ok(`tap series on ${s.markId} saved (${s.samples.length} samples)`);
  }

  loopStart(markId: string, hitSession: Vec3, nowMs: number): Result {
    if (!this.frame) return fail('register the room frame first');
    if (!isValidId(markId)) return fail('invalid mark id');
    this.loop = { markId, startSession: hitSession, startMs: nowMs, path: new PathLength() };
    return ok(`loop started at ${markId}: walk around the room and come back`);
  }

  onViewerPosition(pSession: Vec3): void {
    this.loop?.path.push(pSession);
  }

  loopEnd(hitSession: Vec3, nowMs: number): Result {
    if (!this.loop || !this.frame) return fail('no loop in progress');
    // Same physical mark aimed at twice: any difference is drift of the tracker over the path.
    const d = displacementToRoom(this.frame, sub(hitSession, this.loop.startSession));
    this.recorder.add({
      kind: 'drift',
      v: 1,
      runId: this.runId,
      markId: this.loop.markId,
      pathLengthM: this.loop.path.total,
      durationMs: Math.max(0, nowMs - this.loop.startMs),
      returnErrorVec: d,
    });
    const msg = `loop ${this.loop.path.total.toFixed(1)} m, return error ${(Math.hypot(d[0], d[2]) * 100).toFixed(1)} cm`;
    this.loop = null;
    return ok(msg);
  }

  get loopInProgress(): boolean {
    return this.loop !== null;
  }

  deleteRoom(): void {
    this.store.deleteRoom(this.roomId);
    this.room = null;
    this.frame = null;
    this.frameFrom = null;
    this.marks = {};
    this.attempt = null;
  }
}
