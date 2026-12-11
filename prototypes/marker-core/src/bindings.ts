/**
 * Versioned marker bindings and multi-marker relocalization.
 *
 * Problem (review 2026-12-11, P0): a room bound to ONE printed marker follows
 * that marker. If somebody moves the sheet, every virtual object moves with
 * it, silently. One marker cannot detect its own displacement; what helps:
 *  1. several markers per room and a consensus: an outlier is flagged
 *     `suspect` instead of dragging the room;
 *  2. in-session drift monitoring: once the room is localized (by anything),
 *     a marker whose observation keeps disagreeing with its binding is
 *     flagged (`MarkerDriftMonitor`);
 *  3. explicit versions: re-binding a moved marker creates version n+1 and
 *     retires version n, so measurements and anchors stay traceable to the
 *     binding they used.
 * A single-marker relocalization is reported as `verified: false`.
 *
 * All poses are gravity-aligned (rotation about +Y only), see surface.ts
 * `gravityFrameOfMarker`.
 */
import { angleDiff, apply, compose, invert, qFromYaw, yawOf, type Pose, type Vec3 } from './math.ts';
import type { Surface } from './surface.ts';

export type BindingStatus = 'active' | 'suspect' | 'retired';
export const BINDING_STATUSES: readonly BindingStatus[] = ['active', 'suspect', 'retired'];

export interface MarkerBinding {
  /** ArUco id (dictionary ARUCO_MIP_36h12). */
  markerId: number;
  /** 1, 2, … per markerId within a room. */
  version: number;
  /** Side of the black square, metres, as measured on the print. */
  sizeM: number;
  surface: Surface;
  /** Gravity-aligned marker frame in room coordinates. */
  roomFromMarker: Pose;
  /** ISO time of binding. */
  boundAt: string;
  status: BindingStatus;
}

export interface MarkerObservation {
  markerId: number;
  sizeM: number;
  /** Gravity-aligned marker frame in session (or camera-gravity) coordinates. */
  sessionFromMarker: Pose;
}

export interface Tolerance {
  /** Max disagreement of positions, metres (evaluated at the markers). */
  posM: number;
  /** Max disagreement of headings, degrees. */
  yawDeg: number;
  /** Max relative difference of a printed size vs the binding. */
  sizeRel: number;
}
/** Hypothesis: ~3× the single-marker p95 expected after frame averaging. */
export const DEFAULT_TOLERANCE: Tolerance = { posM: 0.05, yawDeg: 3, sizeRel: 0.05 };

export const MAX_BINDINGS_PER_ROOM = 64;

export function activeBindings(bs: readonly MarkerBinding[]): MarkerBinding[] {
  return bs.filter((b) => b.status !== 'retired');
}

/**
 * Bind (or re-bind) a marker. Any non-retired binding of the same id is
 * retired; the new one gets the next version. Returns a new list.
 */
export function bindMarker(
  bs: readonly MarkerBinding[],
  input: { markerId: number; sizeM: number; surface: Surface; roomFromMarker: Pose },
  nowIso: string,
): { bindings: MarkerBinding[]; binding: MarkerBinding } {
  if (!Number.isInteger(input.markerId) || input.markerId < 0 || input.markerId > 1000) throw new RangeError('invalid marker id');
  if (!(input.sizeM > 0.02 && input.sizeM < 2)) throw new RangeError('invalid marker size');
  const prev = bs.filter((b) => b.markerId === input.markerId);
  const version = prev.reduce((m, b) => Math.max(m, b.version), 0) + 1;
  const binding: MarkerBinding = { ...input, version, boundAt: nowIso, status: 'active' };
  const next = bs.map((b) => (b.markerId === input.markerId && b.status !== 'retired' ? { ...b, status: 'retired' as const } : b));
  next.push(binding);
  // Keep the list bounded: drop the oldest retired versions first.
  while (next.length > MAX_BINDINGS_PER_ROOM) {
    const i = next.findIndex((b) => b.status === 'retired');
    if (i < 0) throw new RangeError('too many markers in one room');
    next.splice(i, 1);
  }
  return { bindings: next, binding };
}

export function setStatus(bs: readonly MarkerBinding[], markerId: number, version: number, status: BindingStatus): MarkerBinding[] {
  return bs.map((b) => (b.markerId === markerId && b.version === version ? { ...b, status } : b));
}

/** Room-in-session candidate implied by one observation of one binding. */
export function candidateFrame(b: MarkerBinding, o: MarkerObservation): Pose {
  return compose(o.sessionFromMarker, invert(b.roomFromMarker));
}

/** Disagreement of two room frames, evaluated at the given room points. */
export function disagreement(a: Pose, b: Pose, atRoom: readonly Vec3[]): { posM: number; yawDeg: number } {
  let posM = 0;
  for (const p of atRoom.length ? atRoom : [[0, 0, 0] as Vec3]) {
    const pa = apply(a, p);
    const pb = apply(b, p);
    posM = Math.max(posM, Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]));
  }
  return { posM, yawDeg: Math.abs((angleDiff(yawOf(a.q), yawOf(b.q)) * 180) / Math.PI) };
}

function meanFrame(ps: readonly Pose[]): Pose {
  const t: Vec3 = [0, 0, 0];
  let s = 0;
  let c = 0;
  for (const p of ps) {
    t[0] += p.t[0] / ps.length;
    t[1] += p.t[1] / ps.length;
    t[2] += p.t[2] / ps.length;
    s += Math.sin(yawOf(p.q));
    c += Math.cos(yawOf(p.q));
  }
  return { t, q: qFromYaw(Math.atan2(s, c)) };
}

export interface UsedBinding {
  markerId: number;
  version: number;
}
export interface Outlier extends UsedBinding {
  posM: number;
  yawDeg: number;
}

export type RelocOutcome =
  | { kind: 'ok'; sessionFromRoom: Pose; used: UsedBinding[]; verified: boolean; outliers: Outlier[]; sizeMismatch: UsedBinding[] }
  | { kind: 'conflict'; used: UsedBinding[]; spreadM: number; sizeMismatch: UsedBinding[] }
  | { kind: 'none'; sizeMismatch: UsedBinding[] };

/**
 * Relocalize a room from the markers seen now.
 *  - 0 usable observations → none;
 *  - 1 → ok, verified = false (a moved marker cannot be detected);
 *  - ≥ 2 → largest mutually consistent group; ≥ 2 members → ok, verified,
 *    the rest are outliers (candidates for `suspect`); otherwise conflict.
 * `suspect` bindings are used only to vote, never alone.
 */
export function relocalize(bs: readonly MarkerBinding[], obs: readonly MarkerObservation[], tol: Tolerance = DEFAULT_TOLERANCE): RelocOutcome {
  const sizeMismatch: UsedBinding[] = [];
  const cands: { b: MarkerBinding; frame: Pose }[] = [];
  for (const o of obs) {
    const b = bs.find((x) => x.markerId === o.markerId && x.status !== 'retired');
    if (!b) continue;
    if (Math.abs(o.sizeM - b.sizeM) / b.sizeM > tol.sizeRel) {
      sizeMismatch.push({ markerId: b.markerId, version: b.version });
      continue;
    }
    cands.push({ b, frame: candidateFrame(b, o) });
  }
  const id = (c: { b: MarkerBinding }) => ({ markerId: c.b.markerId, version: c.b.version });
  if (cands.length === 0) return { kind: 'none', sizeMismatch };
  if (cands.length === 1) {
    const c = cands[0]!;
    if (c.b.status === 'suspect') return { kind: 'conflict', used: [id(c)], spreadM: 0, sizeMismatch };
    return { kind: 'ok', sessionFromRoom: c.frame, used: [id(c)], verified: false, outliers: [], sizeMismatch };
  }
  const pts = cands.map((c) => c.b.roomFromMarker.t);
  const agree = (i: number, j: number) => {
    const d = disagreement(cands[i]!.frame, cands[j]!.frame, pts);
    return d.posM <= tol.posM && d.yawDeg <= tol.yawDeg;
  };
  let best: number[] = [];
  for (let i = 0; i < cands.length; i++) {
    const group = cands.map((_, j) => j).filter((j) => j === i || agree(i, j));
    // Prefer bigger groups, then groups with more active (non-suspect) members.
    const score = (g: number[]) => g.length * 100 + g.filter((j) => cands[j]!.b.status === 'active').length;
    if (score(group) > score(best)) best = group;
  }
  if (best.length < 2) {
    let spreadM = 0;
    for (let i = 0; i < cands.length; i++)
      for (let j = i + 1; j < cands.length; j++) spreadM = Math.max(spreadM, disagreement(cands[i]!.frame, cands[j]!.frame, pts).posM);
    return { kind: 'conflict', used: cands.map(id), spreadM, sizeMismatch };
  }
  const frame = meanFrame(best.map((j) => cands[j]!.frame));
  const outliers: Outlier[] = cands
    .filter((_, j) => !best.includes(j))
    .map((c) => ({ ...id(c), ...disagreement(frame, c.frame, [c.b.roomFromMarker.t]) }));
  return { kind: 'ok', sessionFromRoom: frame, used: best.map((j) => id(cands[j]!)), verified: true, outliers, sizeMismatch };
}

/**
 * In-session check of one binding against the current room frame: reports
 * `moved` after `needed` consecutive observations disagreeing by more than the
 * tolerance, `consistent` after `needed` agreeing ones.
 */
export class MarkerDriftMonitor {
  private bad = 0;
  private good = 0;
  constructor(
    readonly tol: Tolerance = DEFAULT_TOLERANCE,
    readonly needed = 5,
  ) {}

  push(b: MarkerBinding, sessionFromRoom: Pose, o: MarkerObservation): { state: 'pending' | 'moved' | 'consistent'; posM: number; yawDeg: number } {
    const predicted = compose(sessionFromRoom, b.roomFromMarker);
    const posM = Math.hypot(...([0, 1, 2].map((k) => predicted.t[k]! - o.sessionFromMarker.t[k]!) as [number, number, number]));
    const yawDeg = Math.abs((angleDiff(yawOf(predicted.q), yawOf(o.sessionFromMarker.q)) * 180) / Math.PI);
    if (posM > this.tol.posM || yawDeg > this.tol.yawDeg) {
      this.bad++;
      this.good = 0;
    } else {
      this.good++;
      this.bad = 0;
    }
    const state = this.bad >= this.needed ? 'moved' : this.good >= this.needed ? 'consistent' : 'pending';
    return { state, posM, yawDeg };
  }

  reset(): void {
    this.bad = this.good = 0;
  }
}

/** Validate one stored binding (localStorage can be edited or corrupted). */
export function parseBinding(x: unknown, isPose: (p: unknown) => p is Pose): MarkerBinding | null {
  if (typeof x !== 'object' || x === null) return null;
  const b = x as Partial<MarkerBinding>;
  if (!Number.isInteger(b.markerId) || b.markerId! < 0 || b.markerId! > 1000) return null;
  if (!Number.isInteger(b.version) || b.version! < 1 || b.version! > 1e6) return null;
  if (typeof b.sizeM !== 'number' || !(b.sizeM > 0.02 && b.sizeM < 2)) return null;
  if (b.surface !== 'floor' && b.surface !== 'wall' && b.surface !== 'free') return null;
  if (!isPose(b.roomFromMarker)) return null;
  if (typeof b.boundAt !== 'string' || b.boundAt.length > 40) return null;
  if (!BINDING_STATUSES.includes(b.status as BindingStatus)) return null;
  return {
    markerId: b.markerId!,
    version: b.version!,
    sizeM: b.sizeM,
    surface: b.surface,
    roomFromMarker: b.roomFromMarker,
    boundAt: b.boundAt,
    status: b.status as BindingStatus,
  };
}
