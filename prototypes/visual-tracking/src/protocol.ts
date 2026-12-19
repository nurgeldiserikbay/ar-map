/**
 * Page ↔ worker messages and the worker-side handler (DOM-free, unit-tested).
 * The worker owns the marker detector, the focal-length estimator and the
 * tracker; the page only grabs frames and draws.
 *
 * Privacy: frames go to a worker of the same page only. They are kept in
 * memory only when the user explicitly enabled recording (see recording.ts).
 */
import { MarkerDetector } from '../../marker-core/src/detector.ts';
import { FocalEstimator, intrinsicsFromHfov, priorIntrinsics } from '../../marker-core/src/intrinsics.ts';
import type { Intrinsics } from './camera.ts';
import { rgbaToGray, type Gray } from './image.ts';
import { meanSidePx } from './marker.ts';
import { VisualTracker, type FrameOutput, type MarkerInput, type TrackerConfig } from './tracker.ts';
import type { ImuSample } from './imu.ts';
import type { BaSolve } from './ba-wasm.ts';
import type { VisionKernels } from './vision.ts';
import { AdaptiveController, PERF_LEVELS, trackerKnobs } from './adaptive.ts';
import { buildRoomGeometry, type RoomGeometry } from './room-geometry.ts';
import { scanCoverage, scanHint, type ScanCoverage, type ScanHint } from './scan-coverage.ts';
import type { Rt } from './geometry.ts';
import { MapBuilder, type MapDraftV1, type MapBuildStats } from './mapping.ts';

export interface StartMsg {
  type: 'start';
  cfg: Partial<TrackerConfig>;
  /** Fixed horizontal FOV, degrees; null = estimate from marker views, prior after `focalTimeoutMs`. */
  hfovDeg: number | null;
  focalTimeoutMs: number;
  /** Run the marker detector every N frames while tracking (every frame otherwise). */
  detectEvery: number;
  /** Send a grey copy of every frame back for the local recording (explicit user consent only). */
  recordGray: boolean;
  /** Adaptive performance (adaptive.ts): target frame rate and start level; null = fixed settings. */
  adaptive?: { targetFps: number; startLevel: number } | null;
  /** Local BA implementation: 'wasm' (C++ core, when the worker loaded it; default) or 'ts' (src/ba.ts, A/B runs). */
  ba?: 'ts' | 'wasm';
  /** KLT, templates, detector, PnP refine: 'wasm' (C++ core, when loaded; default) or 'ts' (src/vision.ts, A/B runs). */
  vision?: 'ts' | 'wasm';
}

export interface FrameMsg {
  type: 'frame';
  seq: number;
  tMs: number;
  width: number;
  height: number;
  /** RGBA, transferred; handed back in the reply. */
  buffer: ArrayBuffer;
  /**
   * The page may send a downscaled ImageBitmap instead of pixels (lab.ts 'bitmap' grab); the worker
   * script (worker.ts) reads it into `buffer` before the frame reaches WorkerCore. Never set in WorkerCore.
   */
  bitmap?: ImageBitmap;
  /** IMU samples received by the page since the previous frame message (imu.ts conventions). */
  imu?: ImuSample[];
  /** Do not send the grey copy back for this frame (the page's recording is full). */
  noGray?: boolean;
  /**
   * Replay of a recording (bench/replay-rec.ts): use this performance level (adaptive.ts PERF_LEVELS index) for
   * this frame instead of the adaptive controller, so a replay sees the knobs the phone used.
   */
  forceLevel?: number;
}

export interface ResetMsg {
  type: 'reset';
}

/** Ask for the current map (landmark positions + descriptors) — kept in the page, for the relocalisation test. */
export interface SnapshotMsg {
  type: 'snapshot';
}

/** Room geometry (floor, walls, obstacles, free floor) from the current map: room-geometry.ts. */
export interface GeometryMsg {
  type: 'geometry';
  id: number;
  /** Floor height in the map frame: 0 when the marker lies on the floor (default), null = estimate. */
  floorY?: number | null;
}

/** Scan coverage of the current map and a hint from the last posed frame: scan-coverage.ts. */
export interface CoverageMsg {
  type: 'coverage';
  id: number;
}

/** Restart the tracker from a prior map (relocalisation test, no marker needed). */
export interface PriorMsg {
  type: 'prior';
  landmarks: { X: [number, number, number]; desc: Uint32Array }[];
}

/**
 * Room capture (AR Map Studio): the session's map as a map draft (map-draft-v1 with brief256-v1 descriptors, built
 * by MapBuilder from snapshots the worker takes while tracking). Only map points: no camera images.
 */
export interface DraftMsg {
  type: 'draft';
  id: number;
  spaceId: string;
  mapId: string;
  frameId: string;
}

export type ToWorker = StartMsg | FrameMsg | ResetMsg | SnapshotMsg | PriorMsg | GeometryMsg | CoverageMsg | DraftMsg;

export type LiteOutput = Omit<FrameOutput, 'camFromMap'>;

export interface FrameReply {
  type: 'frame';
  seq: number;
  out: LiteOutput;
  K: Intrinsics;
  intrinsics: 'fixed' | 'estimated' | 'prior' | 'calibrating';
  detectorRan: boolean;
  detectMs: number;
  /** Markers the detector decoded on this frame (any id; null when it did not run). */
  seen: { id: number; sidePx: number }[] | null;
  workerMs: number;
  /** Worker time to read a sent ImageBitmap into pixels, ms (bitmap grab only; set by worker.ts). */
  readMs?: number;
  /** Set by worker.ts when it can accept transferred ImageBitmap frames. */
  bitmapSupported?: boolean;
  /** Adaptive performance state (null when off). */
  perf: { level: number; avgMs: number | null; budgetMs: number; changes: number } | null;
  /** Local BA: implementation in use, calls so far, time of a call made on this frame (ms, null if none). */
  ba: { impl: 'ts' | 'wasm'; runs: number; ms: number | null };
  /** Per-frame vision kernels in use (stage times are in out.timings). */
  vision: { impl: 'ts' | 'wasm' };
  buffer: ArrayBuffer;
  /** Grey copy for the optional recording (only when requested by the page). */
  gray?: Uint8Array;
}

export interface ErrorReply {
  type: 'error';
  seq: number;
  message: string;
  buffer?: ArrayBuffer;
}

export interface SnapshotReply {
  type: 'snapshot';
  landmarks: { X: [number, number, number]; desc: Uint32Array }[];
}

export interface GeometryReply {
  type: 'geometry';
  id: number;
  /** Null before a map exists. */
  geometry: RoomGeometry | null;
  /** Time to build it in the worker, ms. */
  ms: number;
  /** Correlated computation failure (optional, independent of frame errors). */
  error?: string;
}

export interface CoverageReply {
  type: 'coverage';
  id: number;
  /** Null before a map exists. */
  coverage: ScanCoverage | null;
  /** Null without a pose in the last frame. */
  hint: ScanHint | null;
  /** Correlated computation failure (optional, independent of frame errors). */
  error?: string;
}

export interface DraftReply {
  type: 'draft';
  id: number;
  /** Null when nothing passes the export filters yet (error says why). */
  draft: MapDraftV1 | null;
  stats: MapBuildStats | null;
  error: string | null;
}

export type FromWorker = FrameReply | ErrorReply | SnapshotReply | GeometryReply | CoverageReply | DraftReply;

/** Frames between the worker's map snapshots for the draft (MapBuilder keeps points the tracker later evicts). */
export const DRAFT_SNAPSHOT_EVERY = 15;

const MIN_SIDE_FOR_FOCAL_PX = 30;

export class WorkerCore {
  private tracker: VisualTracker | null = null;
  private start: StartMsg | null = null;
  private readonly det = new MarkerDetector();
  private focal = new FocalEstimator();
  private K: Intrinsics | null = null;
  private Ksource: FrameReply['intrinsics'] = 'calibrating';
  private firstMs = -1;
  private gray: Gray | null = null;
  private n = 0;
  private adaptive: AdaptiveController | null = null;
  private detectEvery = 1;
  private forcedLevel: number | null = null;
  wantGray = false;
  private wasmBa: BaSolve | null = null;
  private wasmVision: { make: () => VisionKernels; maxPixels: number } | null = null;
  /** Source of the last pose: the detector may be skipped only while the map carries the pose. */
  /** camFromMap of the last processed frame (null when not posed), for the scan hint. */
  private lastT: Rt | null = null;
  private builder = new MapBuilder();

  constructor(private readonly now: () => number) {}

  /** The C++/WASM local BA (src/ba-wasm.ts), once the worker has loaded it. */
  setWasmBa(solve: BaSolve | null): void {
    this.wasmBa = solve;
    this.tracker?.setBaSolver(this.baImpl() === 'wasm' ? solve : null);
  }

  /** The C++/WASM vision kernels (src/vision-wasm.ts): a factory per tracker over one workspace, and its largest frame. */
  setWasmVision(v: { make: () => VisionKernels; maxPixels: number } | null): void {
    this.wasmVision = v;
    this.tracker?.setVision(this.visionImpl() === 'wasm' ? v!.make() : null);
  }

  private visionImpl(): 'ts' | 'wasm' {
    return this.wasmVision && this.start?.vision !== 'ts' ? 'wasm' : 'ts';
  }

  private baImpl(): 'ts' | 'wasm' {
    return this.wasmBa && this.start?.ba !== 'ts' ? 'wasm' : 'ts';
  }

  handle(msg: ToWorker): { reply: FromWorker | null; transfer: ArrayBuffer[] } {
    if (msg.type === 'start') {
      this.start = msg;
      this.wantGray = msg.recordGray;
      this.reset();
      return { reply: null, transfer: [] };
    }
    if (msg.type === 'reset') {
      this.reset();
      return { reply: null, transfer: [] };
    }
    if (msg.type === 'snapshot') {
      const lm = this.tracker ? this.tracker.mapSnapshot().landmarks.map((l) => ({ X: l.X as [number, number, number], desc: l.desc })) : [];
      return { reply: { type: 'snapshot', landmarks: lm }, transfer: [] };
    }
    if (msg.type === 'geometry') {
      try {
        const t0 = this.now();
        const pts = this.tracker?.mapPoints() ?? [];
        const geometry = pts.length ? buildRoomGeometry(pts, { floorY: msg.floorY === undefined ? 0 : msg.floorY }) : null;
        const transfer = geometry?.grid ? [geometry.grid.cells.buffer as ArrayBuffer] : [];
        return { reply: { type: 'geometry', id: msg.id, geometry, ms: this.now() - t0 }, transfer };
      } catch {
        return { reply: { type: 'geometry', id: msg.id, geometry: null, ms: 0, error: 'room geometry computation failed' }, transfer: [] };
      }
    }
    if (msg.type === 'coverage') {
      try {
        const pts = this.tracker?.mapPoints() ?? [];
        const coverage = pts.length && this.tracker ? scanCoverage(this.tracker.keyframePoses(), pts.map((p) => p.X)) : null;
        const hint = coverage && this.lastT ? scanHint(coverage, this.lastT) : null;
        return { reply: { type: 'coverage', id: msg.id, coverage, hint }, transfer: [] };
      } catch {
        return { reply: { type: 'coverage', id: msg.id, coverage: null, hint: null, error: 'scan coverage computation failed' }, transfer: [] };
      }
    }
    if (msg.type === 'draft') {
      if (this.tracker) this.builder.observe(this.tracker);
      try {
        const session = `s${Math.round(this.now())}`.replace(/[^A-Za-z0-9_]/g, '_');
        const { draft, local } = this.builder.toDraft({ spaceId: msg.spaceId, mapId: msg.mapId, frameId: msg.frameId, baseRevision: null, producer: 'device', session, descriptors: true });
        return { reply: { type: 'draft', id: msg.id, draft, stats: local.stats, error: null }, transfer: [] };
      } catch (e) {
        return { reply: { type: 'draft', id: msg.id, draft: null, stats: this.builder.build().stats, error: String(e instanceof Error ? e.message : e) }, transfer: [] };
      }
    }
    if (msg.type === 'prior') {
      this.builder = new MapBuilder();
      this.tracker?.loadPriorMap(msg.landmarks);
      return { reply: null, transfer: [] };
    }
    try {
      return this.frame(msg);
    } catch (e) {
      return { reply: { type: 'error', seq: msg.seq, message: String(e instanceof Error ? e.message : e), buffer: msg.buffer }, transfer: [msg.buffer] };
    }
  }

  private reset(): void {
    if (!this.start) return;
    const a = this.start.adaptive;
    this.adaptive = a ? new AdaptiveController(a.targetFps, a.startLevel) : null;
    const lvl = this.adaptive ? PERF_LEVELS[this.adaptive.level]! : null;
    this.detectEvery = lvl ? lvl.detectEvery : this.start.detectEvery;
    this.tracker = new VisualTracker({ ...this.start.cfg, ...(lvl ? trackerKnobs(lvl) : {}) });
    if (this.baImpl() === 'wasm') this.tracker.setBaSolver(this.wasmBa);
    if (this.visionImpl() === 'wasm') this.tracker.setVision(this.wasmVision!.make());
    this.focal = new FocalEstimator();
    this.K = null;
    this.Ksource = 'calibrating';
    this.firstMs = -1;
    this.forcedLevel = null;
    this.n = 0;
    this.lastT = null;
    this.builder = new MapBuilder();
  }

  private intrinsics(w: number, h: number, tMs: number): Intrinsics | null {
    const s = this.start!;
    if (this.K && this.K.width === w && this.K.height === h) return this.K;
    if (s.hfovDeg) {
      this.Ksource = 'fixed';
      return (this.K = intrinsicsFromHfov(w, h, s.hfovDeg));
    }
    const e = this.focal.estimate();
    if (!e.fromPrior && (e.relSigma ?? 1) < 0.02) {
      this.Ksource = 'estimated';
      return (this.K = this.focal.intrinsics(w, h));
    }
    // Markerless start: no marker to measure the lens with, start on the prior at once.
    if (this.tracker?.cfg.markerless || (this.firstMs >= 0 && tMs - this.firstMs > s.focalTimeoutMs)) {
      this.Ksource = 'prior';
      return (this.K = priorIntrinsics(w, h));
    }
    return null;
  }

  private frame(m: FrameMsg): { reply: FromWorker; transfer: ArrayBuffer[] } {
    const t0 = this.now();
    if (!this.tracker || !this.start) throw new Error('worker not started');
    for (const x of m.imu ?? []) this.tracker.addImu(x);
    const baRuns0 = this.tracker.baStats.runs;
    if (m.forceLevel !== undefined && m.forceLevel !== this.forcedLevel && PERF_LEVELS[m.forceLevel]) {
      this.forcedLevel = m.forceLevel;
      const l = PERF_LEVELS[m.forceLevel]!;
      this.tracker.tune(trackerKnobs(l));
      this.detectEvery = l.detectEvery;
    }
    // Frames larger than the WASM workspace: TS kernels for the rest of the session (tracks restart once).
    if (this.tracker.visionImpl === 'wasm' && m.width * m.height > (this.wasmVision?.maxPixels ?? 0)) this.tracker.setVision(null);
    const rgba = new Uint8ClampedArray(m.buffer);
    this.gray = rgbaToGray(rgba, m.width, m.height, this.gray ?? undefined);
    // Skip the detector only while the map itself carries a well-supported pose (see
    // Tracker.detectorSkippable).
    // No marker configured (markerless start without one): no detector at all.
    const runDet = this.tracker.cfg.markerId >= 0 && (!this.tracker.detectorSkippable || this.n % Math.max(1, this.detectEvery) === 0);
    this.n++;
    let markers: MarkerInput[] | null = null;
    let detectMs = 0;
    if (runDet) {
      const td = this.now();
      markers = this.det.detect(m.width, m.height, rgba).map((d) => ({ id: d.id, corners: d.corners }));
      detectMs = this.now() - td;
    }
    if (this.firstMs < 0) this.firstMs = m.tMs;
    // Focal estimate from the configured marker while the intrinsics are not fixed yet.
    if (!this.K && markers) {
      for (const d of markers) if (d.id === this.tracker.cfg.markerId && meanSidePx(d.corners) >= MIN_SIDE_FOR_FOCAL_PX) this.focal.add(d.corners, m.width, m.height);
    }
    const K = this.intrinsics(m.width, m.height, m.tMs);
    let out: FrameOutput;
    if (!K) {
      out = this.tracker.process({ tMs: m.tMs, gray: this.gray, K: priorIntrinsics(m.width, m.height), markers: null });
      out = { ...out, state: 'initializing', reasons: ['calibrating-focal'] };
    } else out = this.tracker.process({ tMs: m.tMs, gray: this.gray, K, markers });
    const { camFromMap: _c, ...lite } = out;
    this.lastT = _c;
    if (_c && this.n % DRAFT_SNAPSHOT_EVERY === 0) this.builder.observe(this.tracker);
    const workerMs = this.now() - t0;
    if (this.adaptive && K && this.adaptive.update(workerMs, m.tMs)) {
      const l = this.adaptive.current;
      this.tracker.tune(trackerKnobs(l));
      this.detectEvery = l.detectEvery;
    }
    const reply: FrameReply = {
      type: 'frame',
      seq: m.seq,
      out: lite,
      K: K ?? priorIntrinsics(m.width, m.height),
      intrinsics: K ? this.Ksource : 'calibrating',
      detectorRan: runDet,
      detectMs,
      seen: markers ? markers.map((d) => ({ id: d.id, sidePx: +meanSidePx(d.corners).toFixed(1) })) : null,
      workerMs,
      perf: this.adaptive ? { level: this.adaptive.level, avgMs: this.adaptive.averageMs, budgetMs: this.adaptive.budgetMs, changes: this.adaptive.changes } : null,
      ba: { impl: this.baImpl(), runs: this.tracker.baStats.runs, ms: this.tracker.baStats.runs > baRuns0 ? this.tracker.baStats.msList[this.tracker.baStats.msList.length - 1]! : null },
      vision: { impl: this.tracker.visionImpl },
      buffer: m.buffer,
    };
    const transfer = [m.buffer];
    if (this.wantGray && !m.noGray) {
      const g = new Uint8Array(this.gray.d.length);
      for (let i = 0; i < g.length; i++) g[i] = this.gray.d[i]!;
      reply.gray = g;
      transfer.push(g.buffer);
    }
    return { reply, transfer };
  }
}
