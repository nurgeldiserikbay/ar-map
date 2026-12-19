/**
 * MarkerSpatialSession — the web implementation of SpatialSession
 * (docs/contracts/sdk-v1.md) over the local marker relocalization of
 * prototypes/marker-core. Game-agnostic: any web game uses the same API.
 *
 * The caller feeds one FrameSample per camera frame (or per relocalization):
 * the platform's own world tracking state and marker-core's relocalize()
 * outcome. The session turns that into PoseEstimate events of
 * T_session_from_map and TrackingState changes, with the contract's rules:
 *  - STANDARD (6DoF world tracking from WebXR or another SLAM): the room pose
 *    stays valid while the world tracks; world loss drops it (the session
 *    frame may reset) and the next fix starts a new epoch.
 *  - LIGHT / marker-relative (plain camera, no world tracking): a pose exists
 *    only while a marker is seen; it is held for `freezeMs`, then the state is
 *    `lost` and no pose is emitted. Never pretends to track.
 *  - Estimates are uncalibrated (`calibrated: false`, `covariance6: null`):
 *    marker-core's agreement is consistency evidence, not authentication.
 *  - Bounded queue: events are delivered asynchronously, latest wins; no
 *    callbacks after stop(); stop() is idempotent; pending localize() calls
 *    are cancelled.
 * Server anchors (sdk-server-v1): with a MapContext and an anchor transport
 * (ChatGPT's reference client contracts/sdk-anchor-client.mjs, or any object
 * of the same shape) createAnchor / resolveAnchor go to the anchors-v2 API,
 * bound to that context; without them they are UNSUPPORTED. Nearby and scene
 * check stay UNSUPPORTED until the server has them (no fake results).
 * Anchor edits and sync (anchor-lifecycle-v1, spatial-sync-client-v1):
 * updateAnchor / deleteAnchor are compare-and-set on the anchor version and
 * the map head, never retried automatically. With a sync transport
 * (contracts/spatial-sync-client.mjs) syncAnchors() and startAnchorSync()
 * keep a full view of the map's anchors; a failed or running refresh shows no
 * anchors rather than stale ones, a map generation change or lost
 * authorization ends the sync (create a new session for the new context).
 */
import { composePose, invertPose, isRigid, type RigidPose } from './math.ts';
import {
  ArMapSdkError,
  type AnchorCreate,
  type AnchorDeleteReceipt,
  type AnchorPage,
  type AnchorRecord,
  type AnchorSyncEvent,
  type AnchorSyncSnapshot,
  type AnchorSyncStatus,
  type AnchorUpdate,
  type LocalizationRequest,
  type NearbyQuery,
  type SceneCheckRequest,
  type SceneCheckResult,
  type SpatialSession,
  type CapabilityFlag,
  type CapabilitySnapshot,
  type FrameRef,
  type MapContext,
  type PoseEstimate,
  type SDKErrorCode,
  type TrackingState,
} from './sdk-types.ts';

export const LOCAL_CONVENTION = 'ar-map/local-rh-y-up/v1';

/** Structural subset of marker-core's RelocOutcome. */
export type RoomFix =
  | { kind: 'ok'; sessionFromRoom: RigidPose; consistency: 'consistent' | 'unverified' }
  | { kind: 'conflict' }
  | { kind: 'none' };

export type WorldTracking = 'tracking' | 'limited' | 'lost' | 'none';

export interface FrameSample {
  /** Monotonic capture time (performance.now() or XRFrame time), ms. */
  captureMonotonicMs: number;
  /** World tracking of the platform for this frame; 'none' for a plain camera (LIGHT). */
  world: WorldTracking;
  fix: RoomFix;
  /** Discard any previous room binding before a new map has metric scale.
   * Unlike an ordinary missing fix, this also cancels the LIGHT freeze. */
  invalidateRoom?: boolean;
}

/**
 * Anchor transport bound to one MapContext: the shape of createAnchorClient()
 * in contracts/sdk-anchor-client.mjs (ChatGPT). Errors carry a `code` of the
 * contract's SDKError and `retryable`.
 */
export interface AnchorTransport {
  create(input: { idempotencyKey: string; t: [number, number, number]; q: [number, number, number, number] }, signal?: AbortSignal): Promise<{ anchorId: string; replayed: boolean }>;
  resolve(anchorId: string, signal?: AbortSignal): Promise<AnchorRecord>;
  /** PATCH (anchor-lifecycle-v1). Optional: without it updateAnchor is UNSUPPORTED. */
  update?(input: { anchorId: string; anchorVersion: string; t: [number, number, number]; q: [number, number, number, number] }, signal?: AbortSignal): Promise<{ anchorId: string; anchorVersion: string; deleted: boolean }>;
  /** DELETE (anchor-lifecycle-v1). Optional: without it deleteAnchor is UNSUPPORTED. */
  remove?(input: { anchorId: string; anchorVersion: string }, signal?: AbortSignal): Promise<{ anchorId: string; anchorVersion: string; deleted: boolean }>;
}

/**
 * Sync transport bound to the same MapContext: the shape of
 * createSpatialSyncClient() in contracts/spatial-sync-client.mjs.
 * refresh() must be called serially; the session guarantees that.
 */
export interface AnchorSyncTransport {
  snapshot(): { status: string; cursor: string | null; anchors: readonly AnchorRecord[] };
  refresh(signal?: AbortSignal): Promise<{ status: string; cursor: string | null; anchors: readonly AnchorRecord[] }>;
  close(): void;
}

export interface AnchorSyncOptions {
  /** Poll period while healthy, ms; 1000–60000, default 3000 (spatial-sync-client-v1 suggests 2–5 s). */
  intervalMs?: number;
  /** ±fraction of random jitter on every delay; 0–0.5, default 0.2. */
  jitter?: number;
  /** Upper bound of the exponential backoff after transient failures, ms; default 60000. */
  maxBackoffMs?: number;
  /** Test hooks. */
  random?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface MarkerSessionOptions {
  /** Legacy local marker session: mapId doubles as an ephemeral frame id (sdk-server-v1 §2); nothing can be persisted. */
  mapId?: string;
  mapRevision?: string;
  /** Server map context. Required for anchors; the map FrameRef id is then context.frameId. */
  context?: MapContext;
  /** Anchor transport created for the same context. */
  anchors?: AnchorTransport;
  /** Sync transport created for the same context (and the same principal). Closed by stop(). */
  sync?: AnchorSyncTransport;
  /** true: the platform supplies 6DoF world tracking (STANDARD); false: plain camera (LIGHT marker-relative). */
  worldTracking: boolean;
  /** LIGHT: how long the last marker pose is held after the marker leaves view, ms. Default 300. */
  freezeMs?: number;
  /** Provenance label of the estimates. Default 'marker-core'. */
  source?: string;
  /** Event scheduler; default queueMicrotask. Tests may pass a manual one. */
  schedule?: (fn: () => void) => void;
  /** Session id for the session FrameRef; default random. */
  sessionId?: string;
}

type PoseHandler = (p: PoseEstimate) => void;
type StateHandler = (s: TrackingState) => void;

const ID = /^[A-Za-z0-9_-]{1,80}$/;
const VERSION = /^[1-9][0-9]{0,18}(?![\s\S])/;
const MAX_ANCHOR_VERSION = 9223372036854775807n;

// anchor-lifecycle-v1: positive signed int64 decimal strings, never Number.
// The exact successor check also protects sessions using a custom transport.
function validAnchorVersion(value: unknown): value is string {
  return typeof value === 'string' && VERSION.test(value) && BigInt(value) <= MAX_ANCHOR_VERSION;
}
function isNextAnchorVersion(submitted: string, received: unknown): boolean {
  return validAnchorVersion(submitted) && validAnchorVersion(received) && BigInt(received) === BigInt(submitted) + 1n;
}
const SYNC_STATUS: ReadonlySet<string> = new Set<AnchorSyncStatus>(['idle', 'syncing', 'ready', 'stale', 'reset', 'unauthorized', 'closed']);
const CODES: ReadonlySet<string> = new Set<SDKErrorCode>([
  'UNSUPPORTED', 'PERMISSION_DENIED', 'TRACKING_LOST', 'REVISION_MISMATCH', 'CONFLICT', 'UNAUTHORIZED', 'RATE_LIMITED', 'NETWORK', 'INVALID_ARGUMENT', 'NOT_FOUND', 'CANCELLED', 'INTERNAL',
]);

/**
 * T_map_from_anchor for AnchorCreate from a placement in the session frame
 * (what a game sees: a hit point, the camera, an object it put down) and the
 * current estimate T_session_from_map. sdk-server-v1 forbids sending the
 * session pose itself.
 */
export function anchorPoseFromSession(estimate: PoseEstimate, sessionFromAnchor: RigidPose): RigidPose {
  if (estimate.tracking !== 'tracking' && estimate.tracking !== 'limited') throw new ArMapSdkError('TRACKING_LOST', 'no current map pose');
  if (!isRigid(sessionFromAnchor) || !isRigid(estimate.pose)) throw new ArMapSdkError('INVALID_ARGUMENT', 'pose is not rigid');
  return composePose(invertPose(estimate.pose), sessionFromAnchor);
}

const FLAGS: readonly CapabilityFlag[] = [
  'camera',
  'orientation',
  'metric6dof',
  'persistentRelocalization',
  'planeHitTest',
  'depth',
  'lightEstimate',
  'markerDetection',
  'backgroundTracking',
  'geoPosition',
  'sharedAnchors',
];

function randomId(): string {
  const b = new Uint8Array(8);
  globalThis.crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export class MarkerSpatialSession implements SpatialSession {
  private readonly opts: {
    mapId: string;
    mapRevision: string;
    frameId: string;
    worldTracking: boolean;
    freezeMs: number;
    source: string;
    sessionId: string;
    schedule: (fn: () => void) => void;
  };
  private readonly context: Readonly<MapContext> | null;
  private readonly anchors: AnchorTransport | null;
  private readonly sync: AnchorSyncTransport | null;
  private syncRun: Promise<AnchorSyncSnapshot> | null = null;
  private syncLoop: { handler: (e: AnchorSyncEvent) => void; timer: unknown; delay: number; wake: () => void; stop: () => void } | null = null;
  private readonly inflight = new Set<AbortController>();
  private poseHandlers = new Set<PoseHandler>();
  private stateHandlers = new Set<StateHandler>();
  private waiters = new Set<{ resolve: (p: PoseEstimate) => void; reject: (e: unknown) => void }>();

  private stopped = false;
  private state: TrackingState = 'initializing';
  private deliveredState: TrackingState | null = null;
  private pending: PoseEstimate | null = null;
  private flushQueued = false;

  private epoch = 0;
  /** The next emitted pose opens a new epoch (at start and after every loss). */
  private fresh = true;
  private room: RigidPose | null = null;
  private consistency: PoseEstimate['consistency'] = 'unverified';
  private lastSeenMs = -Infinity;
  private lastCaptureMs = -Infinity;

  constructor(options: MarkerSessionOptions) {
    const c = options.context;
    if (c) {
      if (![c.spaceId, c.mapId, c.frameId, c.mapRevision].every((x) => typeof x === 'string' && ID.test(x)) || !Number.isSafeInteger(c.generation) || c.generation < 0)
        throw new ArMapSdkError('INVALID_ARGUMENT', 'invalid map context');
      if ((options.mapId !== undefined && options.mapId !== c.mapId) || (options.mapRevision !== undefined && options.mapRevision !== c.mapRevision))
        throw new ArMapSdkError('INVALID_ARGUMENT', 'mapId / mapRevision disagree with the context');
    }
    const mapId = c?.mapId ?? options.mapId;
    const mapRevision = c?.mapRevision ?? options.mapRevision;
    if (!mapId || !mapRevision) throw new ArMapSdkError('INVALID_ARGUMENT', 'mapId and mapRevision (or a context) are required');
    if ((options.anchors || options.sync) && !c) throw new ArMapSdkError('INVALID_ARGUMENT', 'an anchor or sync transport needs a map context');
    this.context = c ? Object.freeze({ ...c }) : null;
    this.anchors = options.anchors ?? null;
    this.sync = options.sync ?? null;
    const freezeMs = options.freezeMs ?? 300;
    if (!(freezeMs >= 0) || !Number.isFinite(freezeMs)) throw new ArMapSdkError('INVALID_ARGUMENT', 'freezeMs must be a finite number ≥ 0');
    this.opts = {
      mapId,
      mapRevision,
      frameId: c?.frameId ?? mapId,
      worldTracking: options.worldTracking,
      freezeMs,
      source: options.source ?? 'marker-core',
      sessionId: options.sessionId ?? `s-${randomId()}`,
      schedule: options.schedule ?? ((fn) => queueMicrotask(fn)),
    };
  }

  get trackingState(): TrackingState {
    return this.state;
  }
  get sessionEpoch(): string {
    return `${this.opts.sessionId}#${this.epoch}`;
  }

  capabilities(): CapabilitySnapshot {
    const flags = {} as CapabilitySnapshot['flags'];
    for (const f of FLAGS) flags[f] = { status: 'unavailable', reason: 'not provided by the marker adapter' };
    flags.camera = { status: 'available' };
    flags.markerDetection = { status: 'available' };
    flags.persistentRelocalization = { status: 'available', reason: 'printed-marker bindings of one room' };
    if (this.anchors || this.sync)
      flags.sharedAnchors = { status: 'available', reason: `configured anchors-v2 server, bound to the map context${this.sync ? ', with anchor sync' : ''}` };
    if (this.opts.worldTracking) {
      flags.metric6dof = { status: 'available', reason: 'platform world tracking' };
      flags.orientation = { status: 'available' };
      return { flags, mode: 'STANDARD', epoch: this.sessionEpoch };
    }
    flags.orientation = { status: 'unknown', reason: 'only while a marker is seen' };
    return { flags, mode: 'LIGHT', submode: 'marker-relative', reason: 'no world tracking: pose only while a marker is in view', epoch: this.sessionEpoch };
  }

  subscribePose(handler: PoseHandler): () => void {
    if (this.stopped) return () => {};
    this.poseHandlers.add(handler);
    return () => this.poseHandlers.delete(handler);
  }

  subscribeState(handler: StateHandler): () => void {
    if (this.stopped) return () => {};
    this.stateHandlers.add(handler);
    return () => this.stateHandlers.delete(handler);
  }

  /** Feed one frame. Returns false when the sample was ignored (stopped, stale or invalid). */
  push(sample: FrameSample): boolean {
    if (this.stopped) return false;
    const now = sample.captureMonotonicMs;
    if (!Number.isFinite(now) || now <= this.lastCaptureMs) return false; // stale or out of order
    if (sample.fix.kind === 'ok' && !isRigid(sample.fix.sessionFromRoom)) return false;
    this.lastCaptureMs = now;
    if (sample.invalidateRoom && sample.fix.kind === 'none') {
      if (this.room) this.loseRoom();
      return true;
    }
    if (this.opts.worldTracking) this.stepStandard(sample);
    else this.stepLight(sample);
    return true;
  }

  /** LIGHT: advance time without a camera frame (e.g. camera paused) so a held pose expires. */
  tick(nowMonotonicMs: number): void {
    if (this.stopped || this.opts.worldTracking || !Number.isFinite(nowMonotonicMs)) return;
    if (this.room && nowMonotonicMs - this.lastSeenMs > this.opts.freezeMs) this.loseRoom();
  }

  private stepStandard(s: FrameSample): void {
    if (s.world === 'lost' || s.world === 'none') {
      // The session frame may be reset by the platform: the room pose is no longer trusted.
      this.loseRoom();
      return;
    }
    if (s.fix.kind === 'ok') {
      this.room = s.fix.sessionFromRoom;
      this.consistency = s.fix.consistency;
    } else if (s.fix.kind === 'conflict' && this.room) {
      this.consistency = 'conflict';
    }
    if (!this.room) return;
    const tracking: TrackingState = s.world === 'limited' || this.consistency === 'conflict' ? 'limited' : 'tracking';
    this.emit(tracking, s.captureMonotonicMs);
  }

  private stepLight(s: FrameSample): void {
    if (s.fix.kind === 'ok') {
      this.room = s.fix.sessionFromRoom;
      this.consistency = s.fix.consistency;
      this.lastSeenMs = s.captureMonotonicMs;
      this.emit('tracking', s.captureMonotonicMs);
      return;
    }
    if (!this.room) return;
    if (s.captureMonotonicMs - this.lastSeenMs > this.opts.freezeMs) {
      this.loseRoom();
      return;
    }
    if (s.fix.kind === 'conflict') this.consistency = 'conflict';
    // Held pose: valid only as a brief freeze, reported as limited.
    this.emit('limited', this.lastSeenMs);
  }

  private loseRoom(): void {
    this.room = null;
    this.consistency = 'unverified';
    this.pending = null; // never deliver a pose from before the loss
    this.fresh = true;
    this.setState('lost');
  }

  private emit(tracking: TrackingState, captureMs: number): void {
    if (!this.room) return;
    if (this.fresh) {
      this.epoch += 1;
      this.fresh = false;
    }
    const conv = LOCAL_CONVENTION;
    const parent: FrameRef = { kind: 'session', id: this.opts.sessionId, revision: String(this.epoch), convention: conv };
    const child: FrameRef = { kind: 'map', id: this.opts.frameId, revision: this.opts.mapRevision, convention: conv };
    const r = this.room;
    this.pending = {
      pose: { parent, child, t: [r.t[0], r.t[1], r.t[2]], q: [r.q[0], r.q[1], r.q[2], r.q[3]] },
      covariance6: null,
      observedDofs: [true, true, true, true, true, true],
      source: this.opts.source,
      correlationGroup: `marker:${this.opts.mapId}`,
      captureMonotonicMs: captureMs,
      sessionEpoch: this.sessionEpoch,
      tracking,
      consistency: this.consistency,
      calibrated: false,
    };
    this.setState(tracking);
  }

  private setState(s: TrackingState): void {
    this.state = s;
    this.queueFlush();
  }

  private queueFlush(): void {
    if (this.flushQueued) return;
    this.flushQueued = true;
    this.opts.schedule(() => this.flush());
  }

  private flush(): void {
    this.flushQueued = false;
    if (this.stopped) return;
    if (this.state !== this.deliveredState) {
      this.deliveredState = this.state;
      for (const h of [...this.stateHandlers]) h(this.state);
    }
    const p = this.pending;
    this.pending = null;
    if (!p || this.stopped) return;
    for (const h of [...this.poseHandlers]) h(p);
    if (p.tracking === 'tracking') {
      for (const w of [...this.waiters]) w.resolve(p);
      this.waiters.clear();
    }
  }

  /** Resolves with the next tracking estimate of this session's map. */
  localize(input: LocalizationRequest = {}, signal?: AbortSignal): Promise<PoseEstimate> {
    if (this.stopped) return Promise.reject(new ArMapSdkError('CANCELLED', 'session stopped'));
    if (input.spaceId !== undefined && input.spaceId !== this.context?.spaceId) return Promise.reject(new ArMapSdkError('INVALID_ARGUMENT', 'space is not the one this session is bound to'));
    if (input.mapId !== undefined && input.mapId !== this.opts.mapId) return Promise.reject(new ArMapSdkError('INVALID_ARGUMENT', 'map is not the one this session tracks'));
    if (signal?.aborted) return Promise.reject(new ArMapSdkError('CANCELLED', 'aborted'));
    return new Promise<PoseEstimate>((resolve, reject) => {
      const w = {
        resolve: (p: PoseEstimate) => {
          signal?.removeEventListener('abort', onAbort);
          resolve(p);
        },
        reject: (e: unknown) => {
          signal?.removeEventListener('abort', onAbort);
          reject(e);
        },
      };
      const onAbort = () => {
        this.waiters.delete(w);
        w.reject(new ArMapSdkError('CANCELLED', 'aborted'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.waiters.add(w);
    });
  }

  /**
   * anchors-v2 create, then a read-back (sdk-server-v1 §2). input.t/q is
   * T_map_from_anchor (use anchorPoseFromSession for a session-frame
   * placement). After an ambiguous failure repeat with the same key and pose.
   */
  async createAnchor(input: AnchorCreate, signal?: AbortSignal): Promise<AnchorRecord> {
    const tr = this.requireAnchors('createAnchor');
    if (!input || typeof input.idempotencyKey !== 'string' || !ID.test(input.idempotencyKey) || !isRigid({ t: input.t, q: input.q }))
      throw new ArMapSdkError('INVALID_ARGUMENT', 'createAnchor: idempotencyKey and a rigid T_map_from_anchor are required');
    const receipt = await this.call((s) => tr.create({ idempotencyKey: input.idempotencyKey, t: [...input.t], q: [...input.q] }, s), signal);
    return this.resolveAnchor(receipt.anchorId, signal);
  }

  async resolveAnchor(id: string, signal?: AbortSignal): Promise<AnchorRecord> {
    const tr = this.requireAnchors('resolveAnchor');
    if (typeof id !== 'string' || !ID.test(id)) throw new ArMapSdkError('INVALID_ARGUMENT', 'invalid anchor id');
    const a = await this.call((s) => tr.resolve(id, s), signal);
    const c = this.context!;
    // The transport checks this too; the session must not apply a pose of another map state.
    if (a.mapRevision !== c.mapRevision || a.generation !== c.generation || a.pose.parent.kind !== 'map' || a.pose.parent.id !== c.frameId)
      throw new ArMapSdkError('REVISION_MISMATCH', 'anchor does not belong to the session map context');
    if (a.id !== id || a.pose.child.kind !== 'anchor' || !isRigid(a.pose)) throw new ArMapSdkError('INTERNAL', 'malformed anchor record');
    return a;
  }

  /**
   * Pose change of an existing anchor (PATCH), then a read-back. input.t/q is
   * T_map_from_anchor. CONFLICT: the anchor or the map head moved since
   * input.anchorVersion was read; re-read and decide, nothing is retried.
   */
  async updateAnchor(id: string, input: AnchorUpdate, signal?: AbortSignal): Promise<AnchorRecord> {
    const tr = this.requireAnchors('updateAnchor');
    if (!tr.update) throw new ArMapSdkError('UNSUPPORTED', 'updateAnchor: the anchor transport has no update');
    if (typeof id !== 'string' || !ID.test(id) || !input || !validAnchorVersion(input.anchorVersion) || !isRigid({ t: input.t, q: input.q }))
      throw new ArMapSdkError('INVALID_ARGUMENT', 'updateAnchor: anchor id, anchorVersion and a rigid T_map_from_anchor are required');
    const update = tr.update.bind(tr);
    const submittedVersion = input.anchorVersion;
    const t: [number, number, number] = [...input.t];
    const q: [number, number, number, number] = [...input.q];
    const r = await this.call((s) => update({ anchorId: id, anchorVersion: submittedVersion, t, q }, s), signal);
    if (!r || r.anchorId !== id || r.deleted !== false || !isNextAnchorVersion(submittedVersion, r.anchorVersion)) throw new ArMapSdkError('INTERNAL', 'malformed update receipt');
    this.requestAnchorSync();
    return this.resolveAnchor(id, signal);
  }

  /** Tombstones an anchor (DELETE). Repeating with the same anchorVersion on the same map head succeeds. */
  async deleteAnchor(id: string, anchorVersion: string, signal?: AbortSignal): Promise<AnchorDeleteReceipt> {
    const tr = this.requireAnchors('deleteAnchor');
    if (!tr.remove) throw new ArMapSdkError('UNSUPPORTED', 'deleteAnchor: the anchor transport has no remove');
    if (typeof id !== 'string' || !ID.test(id) || !validAnchorVersion(anchorVersion))
      throw new ArMapSdkError('INVALID_ARGUMENT', 'deleteAnchor: anchor id and anchorVersion are required');
    const remove = tr.remove.bind(tr);
    const r = await this.call((s) => remove({ anchorId: id, anchorVersion }, s), signal);
    if (!r || r.anchorId !== id || r.deleted !== true || !isNextAnchorVersion(anchorVersion, r.anchorVersion)) throw new ArMapSdkError('INTERNAL', 'malformed delete receipt');
    this.requestAnchorSync();
    return { anchorId: id, anchorVersion: r.anchorVersion };
  }

  /** The last committed view; anchors only while status is 'ready'. */
  anchorSnapshot(): AnchorSyncSnapshot {
    if (!this.sync) throw new ArMapSdkError('UNSUPPORTED', 'anchorSnapshot: no sync transport configured for this session');
    return this.checkSnapshot(this.sync.snapshot());
  }

  /**
   * One refresh of the anchor view. Concurrent calls share the running
   * refresh (its first caller's signal cancels it for everyone).
   * REVISION_MISMATCH (the map moved to a new generation) and UNAUTHORIZED
   * clear the view; recover by creating a session for the new context.
   */
  syncAnchors(signal?: AbortSignal): Promise<AnchorSyncSnapshot> {
    if (this.stopped) return Promise.reject(new ArMapSdkError('CANCELLED', 'session stopped'));
    const sync = this.sync;
    if (!sync) return Promise.reject(new ArMapSdkError('UNSUPPORTED', 'syncAnchors: no sync transport configured for this session'));
    if (!this.syncRun) {
      const run = this.call((s) => sync.refresh(s), signal).then((snap) => this.checkSnapshot(snap));
      this.syncRun = run;
      const clear = () => {
        if (this.syncRun === run) this.syncRun = null;
      };
      run.then(clear, clear);
    }
    return this.syncRun;
  }

  /**
   * Background polling of syncAnchors() with jitter and exponential backoff
   * (60 s after a rate limit). The handler gets every committed snapshot and
   * every error; final errors (anything not retryable) end the loop. Returns
   * the function that ends it; stop() of the session ends it as well. One
   * loop per session.
   */
  startAnchorSync(handler: (e: AnchorSyncEvent) => void, options: AnchorSyncOptions = {}): () => void {
    if (this.stopped) throw new ArMapSdkError('CANCELLED', 'session stopped');
    if (!this.sync) throw new ArMapSdkError('UNSUPPORTED', 'startAnchorSync: no sync transport configured for this session');
    if (this.syncLoop) throw new ArMapSdkError('CONFLICT', 'startAnchorSync: a sync loop is already running');
    if (typeof handler !== 'function') throw new ArMapSdkError('INVALID_ARGUMENT', 'startAnchorSync: handler is required');
    const interval = options.intervalMs ?? 3000;
    const jitter = options.jitter ?? 0.2;
    const maxBackoff = options.maxBackoffMs ?? 60000;
    if (!Number.isInteger(interval) || interval < 1000 || interval > 60000 || !(jitter >= 0 && jitter <= 0.5) || !Number.isInteger(maxBackoff) || maxBackoff < interval || maxBackoff > 600000)
      throw new ArMapSdkError('INVALID_ARGUMENT', 'startAnchorSync: intervalMs 1000–60000, jitter 0–0.5, maxBackoffMs intervalMs–600000');
    const random = options.random ?? Math.random;
    const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    const clearTimer = options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
    let running = false;
    let again = false;
    /** Set by the returned stop function: nothing more is delivered. A final error ends polling but is still delivered. */
    let cancelled = false;
    const loop = {
      handler,
      timer: undefined as unknown,
      delay: interval,
      wake: () => {
        if (this.syncLoop !== loop) return;
        if (running) {
          again = true;
          return;
        }
        if (loop.timer !== undefined) clearTimer(loop.timer);
        loop.timer = setTimer(tick, 0);
      },
      stop: () => {
        cancelled = true;
        end();
      },
    };
    const end = () => {
      if (this.syncLoop !== loop) return;
      this.syncLoop = null;
      if (loop.timer !== undefined) clearTimer(loop.timer);
      loop.timer = undefined;
    };
    const live = () => this.syncLoop === loop && !this.stopped;
    const emit = (e: AnchorSyncEvent) => {
      if (!cancelled && !this.stopped) this.opts.schedule(() => !cancelled && !this.stopped && handler(e));
    };
    const schedule = (ms: number) => {
      const spread = ms * jitter * (2 * random() - 1);
      loop.timer = setTimer(tick, Math.max(0, Math.round(ms + spread)));
    };
    const tick = () => {
      loop.timer = undefined;
      if (!live()) return;
      running = true;
      this.syncAnchors().then(
        (snapshot) => {
          running = false;
          if (!live()) return;
          loop.delay = interval;
          emit({ kind: 'snapshot', snapshot });
          if (again) {
            again = false;
            schedule(0);
          } else schedule(interval);
        },
        (e: unknown) => {
          running = false;
          again = false;
          if (!live()) return;
          const err = e instanceof ArMapSdkError ? e : new ArMapSdkError('INTERNAL', 'sync failed');
          if (err.code === 'CANCELLED') return;
          const error = err.reason ? { code: err.code, retryable: err.retryable, reason: err.reason } : { code: err.code, retryable: err.retryable };
          if (!err.retryable) {
            emit({ kind: 'error', error, final: true });
            end();
            return;
          }
          emit({ kind: 'error', error, final: false });
          loop.delay = err.code === 'RATE_LIMITED' ? Math.max(60000, interval) : Math.min(maxBackoff, loop.delay * 2);
          schedule(loop.delay);
        },
      );
    };
    this.syncLoop = loop;
    loop.timer = setTimer(tick, 0);
    return loop.stop;
  }

  /** Refresh soon (after a local edit or a spatial-stream notification). No-op without a running loop. */
  requestAnchorSync(): void {
    this.syncLoop?.wake();
  }

  private checkSnapshot(snap: { status: string; cursor: string | null; anchors: readonly AnchorRecord[] }): AnchorSyncSnapshot {
    if (!snap || !SYNC_STATUS.has(snap.status) || !Array.isArray(snap.anchors) || !(snap.cursor === null || typeof snap.cursor === 'string'))
      throw new ArMapSdkError('INTERNAL', 'malformed sync snapshot');
    const status = snap.status as AnchorSyncStatus;
    if (status !== 'ready') return Object.freeze({ status, cursor: null, anchors: Object.freeze([]) });
    const c = this.context!;
    for (const a of snap.anchors) {
      if (a.mapRevision !== c.mapRevision || a.generation !== c.generation || a.pose.parent.kind !== 'map' || a.pose.parent.id !== c.frameId)
        throw new ArMapSdkError('REVISION_MISMATCH', 'synced anchor does not belong to the session map context');
      if (typeof a.id !== 'string' || !ID.test(a.id) || a.pose.child.kind !== 'anchor' || a.pose.child.id !== a.id || !isRigid(a.pose)) throw new ArMapSdkError('INTERNAL', 'malformed synced anchor');
    }
    return Object.freeze({ status, cursor: snap.cursor, anchors: snap.anchors });
  }

  private requireAnchors(what: string): AnchorTransport {
    if (this.stopped) throw new ArMapSdkError('CANCELLED', 'session stopped');
    if (!this.anchors) throw new ArMapSdkError('UNSUPPORTED', `${what}: no anchor server configured for this session`);
    return this.anchors;
  }

  /** Runs one transport call that stop() and the caller's signal both cancel; maps transport errors to SDK errors. */
  private async call<T>(fn: (s: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) throw new ArMapSdkError('CANCELLED', 'aborted');
    const ac = new AbortController();
    const onAbort = () => ac.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    this.inflight.add(ac);
    try {
      const r = await fn(ac.signal);
      if (ac.signal.aborted) throw new ArMapSdkError('CANCELLED', this.stopped ? 'session stopped' : 'aborted');
      return r;
    } catch (e) {
      if (ac.signal.aborted) throw new ArMapSdkError('CANCELLED', this.stopped ? 'session stopped' : 'aborted');
      if (e instanceof ArMapSdkError) throw e;
      const code = (e as { code?: unknown })?.code;
      if (typeof code === 'string' && CODES.has(code)) {
        const reason = (e as { reason?: unknown }).reason;
        throw new ArMapSdkError(code as SDKErrorCode, `anchor transport: ${code}`, (e as { retryable?: boolean }).retryable === true,
          code === 'CONFLICT' && (reason === 'STALE_VERSION' || reason === 'IDEMPOTENCY_CONFLICT') ? reason : undefined);
      }
      // Sync client codes outside SDKErrorCode: BUSY cannot happen (refreshes are serialized here);
      // CAPACITY means the map exceeds the client's bounds and needs an operator, not a retry.
      if (code === 'BUSY') throw new ArMapSdkError('CONFLICT', 'sync transport busy', true);
      if (code === 'CAPACITY') throw new ArMapSdkError('INTERNAL', 'sync transport: map exceeds the client capacity');
      throw new ArMapSdkError('INTERNAL', 'anchor transport failed');
    } finally {
      signal?.removeEventListener('abort', onAbort);
      this.inflight.delete(ac);
    }
  }

  nearbyAnchors(_input: NearbyQuery, _signal?: AbortSignal): Promise<AnchorPage> {
    return this.unsupported('nearbyAnchors');
  }
  checkScene(_input: SceneCheckRequest): Promise<SceneCheckResult> {
    return this.unsupported('checkScene');
  }
  private unsupported(what: string): Promise<never> {
    return Promise.reject(new ArMapSdkError(this.stopped ? 'CANCELLED' : 'UNSUPPORTED', `${what}: not implemented by the server yet (sdk-server-v1)`));
  }

  /** Idempotent. After the returned promise resolves no handler is called again. */
  stop(): Promise<void> {
    if (!this.stopped) {
      this.stopped = true;
      this.state = 'stopped';
      this.pending = null;
      const handlers = [...this.stateHandlers];
      this.poseHandlers.clear();
      this.stateHandlers.clear();
      for (const h of handlers) h('stopped');
      for (const w of [...this.waiters]) w.reject(new ArMapSdkError('CANCELLED', 'session stopped'));
      this.waiters.clear();
      for (const ac of [...this.inflight]) ac.abort();
      this.inflight.clear();
      this.syncLoop?.stop();
      this.sync?.close();
    }
    return Promise.resolve();
  }
}
