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
 * Server-backed calls (anchors, nearby, scene check) are UNSUPPORTED here:
 * the HTTP API and the common SDK wrapper belong to ChatGPT's area.
 */
import { isRigid, type RigidPose } from './math.ts';
import {
  ArMapSdkError,
  type AnchorCreate,
  type AnchorPage,
  type AnchorRecord,
  type LocalizationRequest,
  type NearbyQuery,
  type SceneCheckRequest,
  type SceneCheckResult,
  type SpatialSession,
  type CapabilityFlag,
  type CapabilitySnapshot,
  type FrameRef,
  type PoseEstimate,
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
}

export interface MarkerSessionOptions {
  mapId: string;
  mapRevision: string;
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
  private readonly opts: Required<Omit<MarkerSessionOptions, 'schedule'>> & { schedule: (fn: () => void) => void };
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
    if (!options.mapId || !options.mapRevision) throw new ArMapSdkError('INVALID_ARGUMENT', 'mapId and mapRevision are required');
    const freezeMs = options.freezeMs ?? 300;
    if (!(freezeMs >= 0) || !Number.isFinite(freezeMs)) throw new ArMapSdkError('INVALID_ARGUMENT', 'freezeMs must be a finite number ≥ 0');
    this.opts = {
      mapId: options.mapId,
      mapRevision: options.mapRevision,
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
    const child: FrameRef = { kind: 'map', id: this.opts.mapId, revision: this.opts.mapRevision, convention: conv };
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

  createAnchor(_input: AnchorCreate, _signal?: AbortSignal): Promise<AnchorRecord> {
    return this.unsupported('createAnchor');
  }
  resolveAnchor(_id: string, _signal?: AbortSignal): Promise<AnchorRecord> {
    return this.unsupported('resolveAnchor');
  }
  nearbyAnchors(_input: NearbyQuery, _signal?: AbortSignal): Promise<AnchorPage> {
    return this.unsupported('nearbyAnchors');
  }
  checkScene(_input: SceneCheckRequest): Promise<SceneCheckResult> {
    return this.unsupported('checkScene');
  }
  private unsupported(what: string): Promise<never> {
    return Promise.reject(new ArMapSdkError(this.stopped ? 'CANCELLED' : 'UNSUPPORTED', `${what}: not provided by the local marker adapter (server API)`));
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
    }
    return Promise.resolve();
  }
}
