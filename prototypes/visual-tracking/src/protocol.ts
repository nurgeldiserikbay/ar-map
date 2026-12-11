/**
 * Page ↔ worker messages and the worker-side handler (DOM-free, unit-tested).
 * The worker owns the marker detector, the focal-length estimator and the
 * tracker; the page only grabs frames and draws.
 *
 * Privacy: frames go to a worker of the same page only. They are kept in
 * memory only when the user explicitly enabled recording (see recording.ts).
 */
import { MarkerDetector } from '../../marker-core/src/detector.ts';
import { FocalEstimator, intrinsicsFromHfov } from '../../marker-core/src/intrinsics.ts';
import type { Intrinsics } from './camera.ts';
import { rgbaToGray, type Gray } from './image.ts';
import { meanSidePx } from './marker.ts';
import { VisualTracker, type FrameOutput, type MarkerInput, type TrackerConfig } from './tracker.ts';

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
}

export interface FrameMsg {
  type: 'frame';
  seq: number;
  tMs: number;
  width: number;
  height: number;
  /** RGBA, transferred; handed back in the reply. */
  buffer: ArrayBuffer;
}

export interface ResetMsg {
  type: 'reset';
}

export type ToWorker = StartMsg | FrameMsg | ResetMsg;

export type LiteOutput = Omit<FrameOutput, 'camFromMap'>;

export interface FrameReply {
  type: 'frame';
  seq: number;
  out: LiteOutput;
  K: Intrinsics;
  intrinsics: 'fixed' | 'estimated' | 'prior' | 'calibrating';
  detectorRan: boolean;
  detectMs: number;
  workerMs: number;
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

export type FromWorker = FrameReply | ErrorReply;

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
  wantGray = false;

  constructor(private readonly now: () => number) {}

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
    try {
      return this.frame(msg);
    } catch (e) {
      return { reply: { type: 'error', seq: msg.seq, message: String(e instanceof Error ? e.message : e), buffer: msg.buffer }, transfer: [msg.buffer] };
    }
  }

  private reset(): void {
    if (!this.start) return;
    this.tracker = new VisualTracker(this.start.cfg);
    this.focal = new FocalEstimator();
    this.K = null;
    this.Ksource = 'calibrating';
    this.firstMs = -1;
    this.n = 0;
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
    if (this.firstMs >= 0 && tMs - this.firstMs > s.focalTimeoutMs) {
      this.Ksource = 'prior';
      return (this.K = intrinsicsFromHfov(w, h));
    }
    return null;
  }

  private frame(m: FrameMsg): { reply: FromWorker; transfer: ArrayBuffer[] } {
    const t0 = this.now();
    if (!this.tracker || !this.start) throw new Error('worker not started');
    const rgba = new Uint8ClampedArray(m.buffer);
    this.gray = rgbaToGray(rgba, m.width, m.height, this.gray ?? undefined);
    const tracking = this.tracker.trackingState === 'tracking';
    const runDet = !tracking || this.n % Math.max(1, this.start.detectEvery) === 0;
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
      out = this.tracker.process({ tMs: m.tMs, gray: this.gray, K: intrinsicsFromHfov(m.width, m.height), markers: null });
      out = { ...out, state: 'initializing', reasons: ['calibrating-focal'] };
    } else out = this.tracker.process({ tMs: m.tMs, gray: this.gray, K, markers });
    const { camFromMap: _c, ...lite } = out;
    void _c;
    const reply: FrameReply = {
      type: 'frame',
      seq: m.seq,
      out: lite,
      K: K ?? intrinsicsFromHfov(m.width, m.height),
      intrinsics: K ? this.Ksource : 'calibrating',
      detectorRan: runDet,
      detectMs,
      workerMs: this.now() - t0,
      buffer: m.buffer,
    };
    const transfer = [m.buffer];
    if (this.wantGray) {
      const g = new Uint8Array(this.gray.d.length);
      for (let i = 0; i < g.length; i++) g[i] = this.gray.d[i]!;
      reply.gray = g;
      transfer.push(g.buffer);
    }
    return { reply, transfer };
  }
}
