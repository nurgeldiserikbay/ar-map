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
 * A single-marker relocalization is reported as `consistency: 'unverified'`.
 * Consensus rules follow docs/contracts/uncertainty-v1.md §Marker consensus.
 *
 * All poses are gravity-aligned (rotation about +Y only), see surface.ts
 * `gravityFrameOfMarker`.
 */
import { angleDiff, apply, compose, invert, qFromYaw, yawOf, type Pose, type Vec3 } from './math.ts';
import type { Surface } from './surface.ts';

export type BindingStatus = 'active' | 'suspect' | 'retired';
export const BINDING_STATUSES: readonly BindingStatus[] = ['active', 'suspect', 'retired'];

/**
 * Marker dictionaries the detector supports. A printed id is only meaningful
 * together with its dictionary (spatial-frames-v1 §Frame graph).
 */
export const MARKER_DICTIONARIES = ['ARUCO_MIP_36h12'] as const;
export type MarkerDictionary = (typeof MARKER_DICTIONARIES)[number];
export const DEFAULT_DICTIONARY: MarkerDictionary = 'ARUCO_MIP_36h12';
const INSTANCE_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
export const isValidInstanceId = (x: unknown): x is string => typeof x === 'string' && INSTANCE_RE.test(x);

/** Random opaque id of one physical print (not derived from the marker id: the printed id is not unique). */
export function newInstanceId(): string {
  const b = new Uint8Array(8);
  globalThis.crypto.getRandomValues(b);
  return 'mi-' + [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export interface MarkerBinding {
  dictionary: MarkerDictionary;
  /** ArUco id within `dictionary`. The same id can be printed many times. */
  markerId: number;
  /**
   * Identity of the physical print this binding refers to. Kept across
   * versions when the same sheet is re-bound (moved); a new print of the same
   * id gets a new instance. Legacy records get `legacy-<id>-v<version>`:
   * their instance is unknown and is not merged across versions.
   */
  instanceId: string;
  /** 1, 2, … per (dictionary, markerId) within a room. */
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
  /** Defaults to DEFAULT_DICTIONARY. */
  dictionary?: MarkerDictionary;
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

const sameMarker = (b: MarkerBinding, dictionary: MarkerDictionary, markerId: number) => b.dictionary === dictionary && b.markerId === markerId;

export interface BindInput {
  dictionary?: MarkerDictionary;
  markerId: number;
  /**
   * The physical print. Omitted: the latest version's instance (the same
   * sheet, re-bound after a move) or a new random one for a first binding.
   * Pass `newInstanceId()` when a new sheet replaces the old one.
   */
  instanceId?: string;
  sizeM: number;
  surface: Surface;
  roomFromMarker: Pose;
}

/**
 * Bind (or re-bind) a marker. Any non-retired binding of the same
 * (dictionary, id) is retired; the new one gets the next version. Returns a
 * new list. Re-binding is an explicit user action (it changes where the room
 * is), never an automatic reaction to a disagreement.
 */
export function bindMarker(bs: readonly MarkerBinding[], input: BindInput, nowIso: string): { bindings: MarkerBinding[]; binding: MarkerBinding } {
  const dictionary = input.dictionary ?? DEFAULT_DICTIONARY;
  if (!MARKER_DICTIONARIES.includes(dictionary)) throw new RangeError('unsupported marker dictionary');
  if (!Number.isInteger(input.markerId) || input.markerId < 0 || input.markerId > 1000) throw new RangeError('invalid marker id');
  if (!(input.sizeM > 0.02 && input.sizeM < 2)) throw new RangeError('invalid marker size');
  if (!isValidPose(input.roomFromMarker)) throw new RangeError('invalid marker pose');
  const prev = bs.filter((b) => sameMarker(b, dictionary, input.markerId));
  const version = prev.reduce((m, b) => Math.max(m, b.version), 0) + 1;
  const latest = prev.find((b) => b.version === version - 1);
  const instanceId = input.instanceId ?? latest?.instanceId ?? newInstanceId();
  if (!isValidInstanceId(instanceId)) throw new RangeError('invalid instance id');
  if (bs.some((b) => b.instanceId === instanceId && !sameMarker(b, dictionary, input.markerId))) throw new RangeError('instance id already belongs to another marker');
  const binding: MarkerBinding = {
    dictionary,
    markerId: input.markerId,
    instanceId,
    version,
    sizeM: input.sizeM,
    surface: input.surface,
    roomFromMarker: input.roomFromMarker,
    boundAt: nowIso,
    status: 'active',
  };
  const next = bs.map((b) => (sameMarker(b, dictionary, input.markerId) && b.status !== 'retired' ? { ...b, status: 'retired' as const } : b));
  next.push(binding);
  // Keep the list bounded: drop the oldest retired versions first.
  while (next.length > MAX_BINDINGS_PER_ROOM) {
    const i = next.findIndex((b) => b.status === 'retired');
    if (i < 0) throw new RangeError('too many markers in one room');
    next.splice(i, 1);
  }
  return { bindings: next, binding };
}

export function setStatus(
  bs: readonly MarkerBinding[],
  markerId: number,
  version: number,
  status: BindingStatus,
  dictionary: MarkerDictionary = DEFAULT_DICTIONARY,
): MarkerBinding[] {
  return bs.map((b) => (sameMarker(b, dictionary, markerId) && b.version === version ? { ...b, status } : b));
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
  dictionary: MarkerDictionary;
  markerId: number;
  instanceId: string;
  version: number;
}
export interface Outlier extends UsedBinding {
  posM: number;
  yawDeg: number;
}
/**
 * Observations excluded before the vote:
 *  - duplicate-observation: the same printed id seen more than once in one
 *    input (two prints of one id, or a caller bug) — the physical instance is
 *    unknown, so none of them may vote (uncertainty-v1 §Marker consensus);
 *  - ambiguous-binding: more than one non-retired binding for the id;
 *  - invalid-pose: non-finite translation or non-unit quaternion;
 *  - size: printed size differs from the binding (also in `sizeMismatch`).
 */
export type RejectReason = 'duplicate-observation' | 'ambiguous-binding' | 'invalid-pose' | 'size';
export interface Rejected {
  dictionary: MarkerDictionary;
  markerId: number;
  reason: RejectReason;
}
/**
 * `consistent`: ≥ 2 ACTIVE bindings of distinct markers agree pairwise.
 * This is consistency evidence, not authentication (sdk-v1 PoseEstimate).
 * `unverified`: a single marker, or a group whose agreement relies on
 * suspect bindings.
 */
export type Consistency = 'consistent' | 'unverified';
/**
 * Why a relocalization was refused:
 *  - disagree: no two candidates agree;
 *  - tie: two or more equally large, mutually incompatible groups (also the
 *    A~B, B~C, A≁C chain) — choosing one would depend on input order;
 *  - suspect-only: the only agreement comes from suspect bindings.
 */
export type ConflictReason = 'disagree' | 'tie' | 'suspect-only';

export type RelocOutcome =
  | {
      kind: 'ok';
      sessionFromRoom: Pose;
      used: UsedBinding[];
      consistency: Consistency;
      /** = consistency === 'consistent'; kept for bench schema v1. */
      verified: boolean;
      outliers: Outlier[];
      sizeMismatch: UsedBinding[];
      rejected: Rejected[];
    }
  | { kind: 'conflict'; reason: ConflictReason; used: UsedBinding[]; spreadM: number; sizeMismatch: UsedBinding[]; rejected: Rejected[] }
  | { kind: 'none'; sizeMismatch: UsedBinding[]; rejected: Rejected[] };

/** Bound on candidates entering the clique search (more is rejected, not truncated silently). */
export const MAX_OBSERVATIONS = 32;

export function isValidPose(p: Pose): boolean {
  if (!p || !Array.isArray(p.t) || !Array.isArray(p.q) || p.t.length !== 3 || p.q.length !== 4) return false;
  if (![...p.t, ...p.q].every(Number.isFinite)) return false;
  return Math.abs(Math.hypot(...p.q) - 1) <= 1e-6;
}

/**
 * All maximal cliques of an undirected graph (Bron–Kerbosch with pivoting).
 * n ≤ MAX_OBSERVATIONS, so the worst case (3^(n/3)) stays small in practice.
 */
export function maximalCliques(n: number, adj: (i: number, j: number) => boolean): number[][] {
  const nb: Set<number>[] = Array.from({ length: n }, () => new Set<number>());
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++)
      if (adj(i, j)) {
        nb[i]!.add(j);
        nb[j]!.add(i);
      }
  const out: number[][] = [];
  const bk = (r: number[], p: Set<number>, x: Set<number>) => {
    if (p.size === 0 && x.size === 0) {
      out.push([...r].sort((a, b) => a - b));
      return;
    }
    let pivot = -1;
    let best = -1;
    for (const u of [...p, ...x]) {
      let c = 0;
      for (const v of p) if (nb[u]!.has(v)) c++;
      if (c > best) {
        best = c;
        pivot = u;
      }
    }
    for (const v of [...p]) {
      if (pivot >= 0 && nb[pivot]!.has(v)) continue;
      bk([...r, v], new Set([...p].filter((w) => nb[v]!.has(w))), new Set([...x].filter((w) => nb[v]!.has(w))));
      p.delete(v);
      x.add(v);
    }
  };
  bk([], new Set(Array.from({ length: n }, (_, i) => i)), new Set());
  return out;
}

/**
 * Relocalize a room from the markers seen now (uncertainty-v1 §Marker consensus):
 *  1. reject duplicate ids, ambiguous bindings, invalid poses, wrong sizes;
 *  2. 0 candidates → none; 1 → ok/unverified (suspect alone → conflict);
 *  3. ≥ 2 → agreement is checked at every participating marker and at
 *     `opts.evalPointsRoom` (anchors); maximal cliques of the pairwise-agreement graph (every member
 *     agrees with every other, not just with a centre); cliques without an
 *     active binding are ignored; the unique largest clique of size ≥ 2 wins,
 *     an equal-size rival → conflict 'tie'. `consistent` needs ≥ 2 active
 *     members; the remaining candidates are outliers.
 */
/** Bound on extra evaluation points (anchors) per relocalization. */
export const MAX_EVAL_POINTS = 256;

export interface RelocOptions {
  /**
   * Room points where content lives (anchor positions). Candidates must agree
   * there too, not only at the markers: a small heading error is harmless at
   * the marker but grows with distance (uncertainty-v1: "compare candidates at
   * anchor targets, not only origins"). Non-finite points are ignored; more
   * than MAX_EVAL_POINTS is a RangeError.
   */
  evalPointsRoom?: readonly Vec3[];
}

export function relocalize(
  bs: readonly MarkerBinding[],
  obs: readonly MarkerObservation[],
  tol: Tolerance = DEFAULT_TOLERANCE,
  opts: RelocOptions = {},
): RelocOutcome {
  const extra = opts.evalPointsRoom ?? [];
  if (extra.length > MAX_EVAL_POINTS) throw new RangeError(`too many evaluation points (> ${MAX_EVAL_POINTS})`);
  const sizeMismatch: UsedBinding[] = [];
  const rejected: Rejected[] = [];
  const key = (dictionary: MarkerDictionary | undefined, markerId: number) => `${dictionary ?? DEFAULT_DICTIONARY}#${markerId}`;
  const count = new Map<string, number>();
  for (const o of obs) count.set(key(o.dictionary, o.markerId), (count.get(key(o.dictionary, o.markerId)) ?? 0) + 1);
  const cands: { b: MarkerBinding; frame: Pose }[] = [];
  const seen = new Set<string>();
  for (const o of obs) {
    const dictionary = o.dictionary ?? DEFAULT_DICTIONARY;
    const k = key(dictionary, o.markerId);
    if (seen.has(k)) continue;
    seen.add(k);
    const live = bs.filter((x) => sameMarker(x, dictionary, o.markerId) && x.status !== 'retired');
    if (live.length === 0) continue;
    const reject = (reason: RejectReason) => rejected.push({ dictionary, markerId: o.markerId, reason });
    if (count.get(k)! > 1) {
      reject('duplicate-observation');
      continue;
    }
    if (live.length > 1) {
      reject('ambiguous-binding');
      continue;
    }
    const b = live[0]!;
    if (!isValidPose(o.sessionFromMarker) || !isValidPose(b.roomFromMarker) || !Number.isFinite(o.sizeM)) {
      reject('invalid-pose');
      continue;
    }
    if (Math.abs(o.sizeM - b.sizeM) / b.sizeM > tol.sizeRel) {
      sizeMismatch.push({ dictionary, markerId: b.markerId, instanceId: b.instanceId, version: b.version });
      reject('size');
      continue;
    }
    cands.push({ b, frame: candidateFrame(b, o) });
  }
  if (cands.length > MAX_OBSERVATIONS) throw new RangeError(`too many markers in one frame (> ${MAX_OBSERVATIONS})`);
  const id = (c: { b: MarkerBinding }): UsedBinding => ({ dictionary: c.b.dictionary, markerId: c.b.markerId, instanceId: c.b.instanceId, version: c.b.version });
  const isActive = (j: number) => cands[j]!.b.status === 'active';
  if (cands.length === 0) return { kind: 'none', sizeMismatch, rejected };
  if (cands.length === 1) {
    const c = cands[0]!;
    if (c.b.status !== 'active') return { kind: 'conflict', reason: 'suspect-only', used: [id(c)], spreadM: 0, sizeMismatch, rejected };
    return { kind: 'ok', sessionFromRoom: c.frame, used: [id(c)], consistency: 'unverified', verified: false, outliers: [], sizeMismatch, rejected };
  }
  // Compare candidates at every marker that takes part (anchor-target proxy).
  const pts = [...cands.map((c) => c.b.roomFromMarker.t), ...extra.filter((p) => p.length === 3 && p.every(Number.isFinite))];
  const agree = (i: number, j: number) => {
    const d = disagreement(cands[i]!.frame, cands[j]!.frame, pts);
    return d.posM <= tol.posM && d.yawDeg <= tol.yawDeg;
  };
  let spreadM = 0;
  for (let i = 0; i < cands.length; i++)
    for (let j = i + 1; j < cands.length; j++) spreadM = Math.max(spreadM, disagreement(cands[i]!.frame, cands[j]!.frame, pts).posM);
  const all = cands.map(id);
  const cliques = maximalCliques(cands.length, agree).filter((g) => g.length >= 2);
  const trusted = cliques.filter((g) => g.some(isActive));
  if (trusted.length === 0) {
    return { kind: 'conflict', reason: cliques.length ? 'suspect-only' : 'disagree', used: all, spreadM, sizeMismatch, rejected };
  }
  const top = Math.max(...trusted.map((g) => g.length));
  const best = trusted.filter((g) => g.length === top);
  if (best.length > 1) return { kind: 'conflict', reason: 'tie', used: all, spreadM, sizeMismatch, rejected };
  const group = best[0]!;
  const frame = meanFrame(group.map((j) => cands[j]!.frame));
  const outliers: Outlier[] = cands
    .filter((_, j) => !group.includes(j))
    .map((c) => ({ ...id(c), ...disagreement(frame, c.frame, [c.b.roomFromMarker.t]) }));
  const consistency: Consistency = group.filter(isActive).length >= 2 ? 'consistent' : 'unverified';
  return {
    kind: 'ok',
    sessionFromRoom: frame,
    used: group.map((j) => id(cands[j]!)),
    consistency,
    verified: consistency === 'consistent',
    outliers,
    sizeMismatch,
    rejected,
  };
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

/**
 * Validate one stored binding (localStorage can be edited or corrupted).
 * `legacy`: a record written by store schema ≤ 2 of this prototype, which
 * only ever used DEFAULT_DICTIONARY and had no instance id — those are filled
 * in (known producer convention). Any other record without them, or with an
 * unknown dictionary, is rejected rather than guessed.
 */
export function parseBinding(x: unknown, isPose: (p: unknown) => p is Pose, opts: { legacy?: boolean } = {}): MarkerBinding | null {
  if (typeof x !== 'object' || x === null) return null;
  const b = x as Partial<MarkerBinding>;
  if (!Number.isInteger(b.markerId) || b.markerId! < 0 || b.markerId! > 1000) return null;
  if (!Number.isInteger(b.version) || b.version! < 1 || b.version! > 1e6) return null;
  if (typeof b.sizeM !== 'number' || !(b.sizeM > 0.02 && b.sizeM < 2)) return null;
  if (b.surface !== 'floor' && b.surface !== 'wall' && b.surface !== 'free') return null;
  if (!isPose(b.roomFromMarker)) return null;
  if (typeof b.boundAt !== 'string' || b.boundAt.length > 40) return null;
  if (!BINDING_STATUSES.includes(b.status as BindingStatus)) return null;
  let dictionary = b.dictionary;
  let instanceId = b.instanceId;
  if (opts.legacy) {
    if (dictionary !== undefined || instanceId !== undefined) return null;
    dictionary = DEFAULT_DICTIONARY;
    instanceId = `legacy-${b.markerId}-v${b.version}`;
  }
  if (!MARKER_DICTIONARIES.includes(dictionary as MarkerDictionary) || !isValidInstanceId(instanceId)) return null;
  return {
    dictionary: dictionary as MarkerDictionary,
    markerId: b.markerId!,
    instanceId,
    version: b.version!,
    sizeM: b.sizeM,
    surface: b.surface,
    roomFromMarker: b.roomFromMarker,
    boundAt: b.boundAt,
    status: b.status as BindingStatus,
  };
}

/**
 * Consistency of a whole binding list: unique (dictionary, id, version), at
 * most one non-retired binding per (dictionary, id), and an instance id never
 * shared by two different (dictionary, id).
 */
export function bindingsConsistent(bs: readonly MarkerBinding[]): boolean {
  const seen = new Set<string>();
  const live = new Set<string>();
  const owner = new Map<string, string>();
  for (const b of bs) {
    const m = `${b.dictionary}#${b.markerId}`;
    const v = `${m}@${b.version}`;
    if (seen.has(v)) return false;
    seen.add(v);
    if (b.status !== 'retired') {
      if (live.has(m)) return false;
      live.add(m);
    }
    const o = owner.get(b.instanceId);
    if (o !== undefined && o !== m) return false;
    owner.set(b.instanceId, m);
  }
  return true;
}
