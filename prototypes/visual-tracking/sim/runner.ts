/**
 * Runs a SYNTHETIC scenario through the tracker exactly as the phone page
 * does: full-resolution frame → marker detector (js-aruco2) + sub-pixel
 * corners → downsampled grey image at the tracking resolution → tracker.
 */
import { MarkerDetector } from '../../marker-core/src/detector.ts';
import { scaleIntrinsics, scalePx, type Intrinsics } from '../src/camera.ts';
import { downsample, makeGray, type Gray } from '../src/image.ts';
import { refineMarkerCorners } from '../src/marker.ts';
import type { BaSolve } from '../src/ba-wasm.ts';
import type { VisionKernels } from '../src/vision.ts';
import { VisualTracker, type FrameOutput, type MarkerInput, type PriorLandmark, type TrackerConfig } from '../src/tracker.ts';
import type { Rt } from '../src/geometry.ts';
import { grayToRgba, renderBlurred, renderGray } from './scene.ts';
import { MARKER_ID, MARKER_SIZE_M, type Scenario } from './scenarios.ts';
import { simulateImu, type SimImuOptions } from './imu.ts';

export interface RunOptions {
  fps?: number;
  /** Render / detection resolution; tracking runs at half of it (or at it, with trackFull). */
  width?: number;
  height?: number;
  /** Track at the render resolution, as the native phone pipeline (Unity NativeTrackingSource) does. */
  trackFull?: boolean;
  hfovDeg?: number;
  /** Run the marker detector every N frames while tracking (every frame otherwise). */
  detectEvery?: number;
  noise?: number;
  seed?: number;
  /** Stop after this many seconds (quick runs). */
  maxSeconds?: number;
  tracker?: Partial<TrackerConfig>;
  /** Feed a synthetic IMU stream (sim/imu.ts) to the tracker; samples stamped ≤ frame time are delivered before each frame. */
  imu?: SimImuOptions | null;
  /** Start from a prior map (relocalisation by descriptors) instead of the marker. */
  prior?: readonly PriorLandmark[];
  onFrame?: (f: FrameRecord) => void;
  /** Sees exactly what the tracker gets (tracking-resolution grey, markers or null) just before each process() call. */
  tap?: (gray: Gray, markers: MarkerInput[] | null) => void;
  /** Local BA implementation (default src/ba.ts; src/ba-wasm.ts for the C++/WASM core). */
  ba?: BaSolve;
  /** Per-frame vision kernels (default src/vision.ts TS; src/vision-wasm.ts for the C++/WASM core). */
  vision?: VisionKernels;
  /** Called after every tracker.process() (map building). */
  onTracker?: (t: VisualTracker, f: FrameRecord) => void;
}

export interface FrameRecord {
  tMs: number;
  /** Ground truth cam_from_world (CV). */
  gt: Rt;
  out: Omit<FrameOutput, 'tracks'>;
  /** Marker detected by the detector on this frame (any id), and whether the configured id was among them. */
  detectorRan: boolean;
  markerDetected: boolean;
}

export interface RunResult {
  scenario: string;
  frames: FrameRecord[];
  K: Intrinsics;
  fps: number;
  renderMs: number;
  detectMs: number;
  heapMaxMB: number;
  /** Local BA calls: count and time of each, ms (this machine). */
  ba: { runs: number; msList: number[] };
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function runScenario(s: Scenario, o: RunOptions = {}): RunResult {
  const fps = o.fps ?? 20;
  const W = o.width ?? 640;
  const H = o.height ?? 480;
  const f = W / 2 / Math.tan((((o.hfovDeg ?? 65) * Math.PI) / 180) / 2);
  const Kfull: Intrinsics = { fx: f, fy: f, cx: (W - 1) / 2, cy: (H - 1) / 2, width: W, height: H };
  const trackScale = o.trackFull ? 1 : 0.5;
  const K = o.trackFull ? Kfull : scaleIntrinsics(Kfull, W / 2, H / 2);
  const tracker = new VisualTracker({ markerId: MARKER_ID, markerSizeM: MARKER_SIZE_M, seed: o.seed ?? 1, ...s.tracker, ...o.tracker });
  if (o.prior) tracker.loadPriorMap(o.prior);
  if (o.ba) tracker.setBaSolver(o.ba);
  if (o.vision) tracker.setVision(o.vision);
  const det = new MarkerDetector();
  const r = rng(o.seed ?? 1);
  const frames: FrameRecord[] = [];
  const full: Gray = makeGray(W, H);
  let half: Gray | undefined;
  let renderMs = 0;
  let detectMs = 0;
  let heapMax = 0;
  const dur = Math.min(s.traj.duration, o.maxSeconds ?? Infinity);
  const imu = o.imu ? simulateImu(s.traj, { screenAngleDeg: o.tracker?.screenAngleDeg ?? 0, ...o.imu }) : [];
  let imuK = 0;
  const n = Math.floor(dur * fps) + 1;
  let lastImg: Uint8ClampedArray | null = null;
  for (let i = 0; i < n; i++) {
    const t = i / fps;
    if (s.gaps?.some(([a, b]) => t >= a && t < b)) continue;
    const tMs = Math.round(t * 1000 * 1000) / 1000;
    const gt = s.traj.at(t);
    let t0 = performance.now();
    const stalled = s.repeat && i > 0 && i % s.repeat.stalledEvery === 0 && lastImg;
    let img: Uint8ClampedArray;
    const covered = s.cover?.some(([a, b]) => t >= a && t < b);
    if (stalled) img = lastImg!;
    else if (covered) {
      img = new Uint8ClampedArray(W * H);
      for (let k = 0; k < img.length; k++) img[k] = 12 + (r() - 0.5) * 2 * (o.noise ?? 2);
    } else {
      const blur = s.blur?.find((b) => t >= b.from && t < b.to);
      img = blur
        ? renderBlurred(Kfull, Array.from({ length: 6 }, (_, k) => s.traj.at(t - (blur.exposureMs / 1000) * (k / 5))), s.scene, { t, noise: o.noise ?? 2, rng: r })
        : renderGray(Kfull, gt, s.scene, { t, noise: o.noise ?? 2, rng: r });
    }
    lastImg = img;
    renderMs += performance.now() - t0;
    for (let k = 0; k < img.length; k++) full.d[k] = img[k]!;
    half = o.trackFull ? full : downsample(full, half);

    // As the phone pipeline (src/protocol.ts): skip the detector only while the map carries a
    // well-supported pose (Tracker.detectorSkippable).
    const runDet = !tracker.detectorSkippable || i % (o.detectEvery ?? 1) === 0;
    let markers: MarkerInput[] | null = null;
    t0 = performance.now();
    if (runDet) {
      markers = det.detect(W, H, grayToRgba(img)).map((d) => {
        const ref = refineMarkerCorners(full, d.corners);
        return { id: d.id, corners: (ref ?? d.corners).map((p) => scalePx(p, trackScale)), refined: !!ref };
      });
    }
    detectMs += performance.now() - t0;

    while (imuK < imu.length && imu[imuK]!.tMs <= tMs) tracker.addImu(imu[imuK++]!);
    const deliver = (ts: number) => {
      o.tap?.(half!, markers);
      const out = tracker.process({ tMs: ts, gray: half!, K, markers });
      const { tracks: _drop, ...rest } = out;
      void _drop;
      const rec: FrameRecord = { tMs: ts, gt, out: rest, detectorRan: runDet, markerDetected: !!markers?.some((m) => m.id === MARKER_ID) };
      frames.push(rec);
      o.onFrame?.(rec);
      o.onTracker?.(tracker, rec);
    };
    deliver(tMs);
    if (s.repeat && i % s.repeat.sameTimestampEvery === 0) deliver(tMs);
    if (i % 20 === 0) heapMax = Math.max(heapMax, process.memoryUsage().heapUsed);
  }
  return { scenario: s.name, frames, K, fps, renderMs, detectMs, heapMaxMB: heapMax / 2 ** 20, ba: { runs: tracker.baStats.runs, msList: [...tracker.baStats.msList] } };
}
