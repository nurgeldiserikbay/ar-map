/**
 * Embeddable VO runtime: the same pipeline as the demo page (main.ts) without
 * its UI, for any web game or app that needs 6DoF tracking where WebXR / ARCore
 * is missing. Game-agnostic: the caller gives a <video> element and the
 * printed marker, and gets one result per processed frame.
 *
 * Pipeline: getUserMedia → downscaled frame (one in work and at most one
 * waiting, frame-loop.ts) → tracking worker (marker + VO + optional IMU) → onFrame.
 * The pose is map ← camera in graphics axes (−Z forward), map = marker frame
 * (Y up when the marker lies on the floor). Feed it to the SDK with
 * voFrameSample / voCameraPose (sdk/web/src/vo-source.ts).
 *
 * Privacy: frames stay in this page and its worker; nothing is recorded.
 */
import type { Intrinsics } from './camera.ts';
import type { FrameReply, FromWorker, LiteOutput, StartMsg, ToWorker } from './protocol.ts';
import { cameraFromDevice, type ImuSample } from './imu.ts';
import { mvec, type Mat3, type Vec3 } from './geometry.ts';
import type { RoomGeometry } from './room-geometry.ts';
import type { ScanCoverage, ScanHint } from './scan-coverage.ts';
import { startImu, type ImuSource } from './sensors.ts';
import { FrameLoop, MAX_IN_FLIGHT, type FrameLoopStats } from './frame-loop.ts';
import { PendingVoRequests } from './runtime-requests.ts';

const WORKER_REQUEST_TIMEOUT_MS = 10_000;

export interface VoTrackingOptions {
  /** Element that shows the camera picture; the runtime sets its srcObject unless `stream` is given and already attached. */
  video: HTMLVideoElement;
  /** Camera stream to use; when absent the runtime opens the rear camera and stops it on stop(). */
  stream?: MediaStream;
  /**
   * Printed ArUco 36h12 marker that starts the map (id 0..249, side in metres). Optional:
   * without it the map starts from the floor (`markerless`).
   */
  marker?: { id: number; sizeM: number } | null;
  /**
   * Start without the marker (issue #318): the player points the phone at the floor and
   * sweeps it sideways; the floor becomes y = 0 and the metric scale is measured from the
   * accelerometer (needs the IMU). Until `out.start.phase === 'ready'` the scale is only
   * assumed: do not place things. With a marker given as well, a marker seen before the
   * floor start still starts the map. Default: true without `marker`, false with it.
   */
  markerless?: boolean;
  /** Processing width in pixels (height follows the camera aspect). Default 480. */
  width?: number;
  /** Use the IMU (gyroscope + accelerometer) when the browser gives it. Default true. */
  imu?: boolean;
  /** Fixed horizontal field of view, degrees; null = estimated from marker views. */
  hfovDeg?: number | null;
  /** Adaptive performance (adaptive.ts); null = fixed settings. Default target 24 fps, level 1. */
  adaptive?: { targetFps: number; startLevel: number } | null;
  /** Without adaptive performance: run the marker detector every N frames while tracking. Default 1. */
  detectEvery?: number;
  /** Local BA and vision kernels: 'wasm' (C++ core when it loads; default) or 'ts'. */
  core?: 'wasm' | 'ts';
  /**
   * Outdoor mode (street, park): the floor under the marker holds the map's scale over
   * long walks and tracking survives turning round on the spot. Leave off indoors, where
   * it makes rooms worse. Default false.
   */
  outdoor?: boolean;
  /** Worker factory (bundlers may need their own); default `new Worker(new URL('./worker.ts', import.meta.url))`. */
  createWorker?: () => Worker;
}

/** One processed frame. */
export interface VoFrame {
  out: LiteOutput;
  K: Intrinsics;
  intrinsics: FrameReply['intrinsics'];
  workerMs: number;
  perf: FrameReply['perf'];
  core: { ba: 'ts' | 'wasm'; vision: 'ts' | 'wasm' };
}

export interface VoTrackingInfo {
  width: number;
  height: number;
  camera: { width: number; height: number; fps: number | null };
  imu: ImuSource['info']['api'];
}

export interface VoTracking {
  readonly info: VoTrackingInfo;
  /** Subscribe to processed frames; returns the unsubscribe function. */
  onFrame(cb: (f: VoFrame) => void): () => void;
  /**
   * Gyroscope readings for render-rate prediction (RenderPoseFilter.pushGyro):
   * time on the camera clock (ms, the tracker's IMU time offset applied),
   * angular velocity in rad/s in the camera's graphics frame (the frame of
   * voCameraPose), gyroscope bias removed. Silent until the tracker has
   * measured the IMU time offset, and without a gyroscope.
   */
  onGyro(cb: (tMs: number, omega: Vec3) => void): () => void;
  /**
   * Room geometry from the current map (room-geometry.ts): floor, walls,
   * obstacles, free floor, in the map frame (marker frame, floor y = 0 with
   * the marker on the floor). Built in the worker (tens of ms on a laptop,
   * more on a phone: ask every few seconds, not every frame). Null before a map, on error/timeout, or after reset/stop.
   */
  roomGeometry(o?: { floorY?: number | null }): Promise<RoomGeometry | null>;
  /**
   * How much of the room the map covers (viewing directions × near/far, see
   * scan-coverage.ts) and what to ask the user next from the current pose
   * ('turn-left' / 'turn-right' / 'step-back' / 'step-closer' / 'keep-looking' / 'done').
   * For the first scan of a room, so the room is found again from any side. Cheap; ask about once a second.
   * Null on error/timeout or after reset/stop.
   */
  scanCoverage(): Promise<{ coverage: ScanCoverage | null; hint: ScanHint | null } | null>;
  /** Frame/query errors and fatal worker errors. Queries settle null on error/timeout; fatal errors stop the runtime. */
  onError(cb: (message: string) => void): () => void;
  /** Frame timing and drop counters since start. */
  stats(): FrameLoopStats;
  /** Forget the map; the next marker view starts a new one. */
  reset(): void;
  /** Stops the loop, the worker, the IMU and (when the runtime opened it) the camera. Idempotent. */
  stop(): void;
}

/**
 * One gyroscope reading as the render filter wants it: camera clock and
 * camera graphics axes (x right, y up, z back), bias removed.
 * `Rcd` = cameraFromDevice(screen angle); offsetMs = IMU − camera clock;
 * biasDevice in rad/s, device frame.
 */
export function cameraGyro(x: ImuSample, Rcd: Mat3, offsetMs: number, biasDevice: Vec3 | null): { tMs: number; omega: Vec3 } {
  const b = biasDevice ?? [0, 0, 0];
  const w = mvec(Rcd, [x.gyro[0] - b[0], x.gyro[1] - b[1], x.gyro[2] - b[2]]);
  return { tMs: x.tMs - offsetMs, omega: [w[0], -w[1], -w[2]] };
}

export async function startVoTracking(o: VoTrackingOptions): Promise<VoTracking> {
  const markerless = o.markerless ?? !o.marker;
  if (!o.marker && !markerless) throw new RangeError('a marker is needed unless markerless is on');
  const { id, sizeM } = o.marker ?? { id: -1, sizeM: 0.15 };
  if (o.marker && !(Number.isInteger(id) && id >= 0 && id < 250)) throw new RangeError('marker id must be 0..249');
  if (o.marker && !(sizeM > 0.02 && sizeM < 2)) throw new RangeError('marker size must be 0.02..2 m');
  if (!o.stream && !navigator.mediaDevices?.getUserMedia) throw new Error('camera API unavailable (https or localhost needed)');

  let pendingImu: ImuSample[] = [];
  const gyros = new Set<(tMs: number, omega: Vec3) => void>();
  const Rcd = cameraFromDevice(screen.orientation?.angle ?? 0);
  // From the tracker's latest frame: IMU − camera clock and gyroscope bias.
  let imuOffsetMs: number | null = null;
  let gyroBias: Vec3 | null = null;
  const imu: ImuSource | null =
    o.imu === false
      ? null
      : await startImu((x) => {
          pendingImu.push(x);
          if (pendingImu.length > 600) pendingImu.shift();
          if (imuOffsetMs === null || !gyros.size) return;
          const g = cameraGyro(x, Rcd, imuOffsetMs, gyroBias);
          for (const cb of gyros) cb(g.tMs, g.omega);
        });
  const ownStream = !o.stream;
  let stream: MediaStream;
  try {
    stream =
      o.stream ??
      (await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 }, frameRate: { ideal: 30 } },
      }));
  } catch (e) {
    imu?.stop();
    throw e;
  }
  const video = o.video;
  let activeWorker: Worker | null = null;
  const releaseResources = () => {
    // The camera passed in by the caller remains caller-owned.
    try { activeWorker?.terminate(); } catch { /* continue cleaning up */ }
    activeWorker = null;
    try { imu?.stop(); } catch { /* continue cleaning up */ }
    if (ownStream) {
      for (const track of stream.getTracks()) {
        try { track.stop(); } catch { /* try every owned track */ }
      }
      try { if (video.srcObject === stream) video.srcObject = null; } catch { /* camera tracks already stopped */ }
    }
  };
  try {
    if (video.srcObject !== stream) video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    await video.play();
    if (!video.videoWidth) await new Promise<void>((r) => video.addEventListener('loadedmetadata', () => r(), { once: true }));
    const W = Math.round(o.width ?? 480);
    const H = Math.round((W * video.videoHeight) / video.videoWidth / 2) * 2;
    const st = stream.getVideoTracks()[0]?.getSettings();

    const worker = o.createWorker ? o.createWorker() : new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'ar-map-vo' });
    activeWorker = worker;
    const frames = new Set<(f: VoFrame) => void>();
    const errors = new Set<(m: string) => void>();
    const grab: OffscreenCanvas | HTMLCanvasElement =
      typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), { width: W, height: H });
    const g = grab.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
    if (!g) throw new Error('camera capture canvas unavailable');
    const spares: ArrayBuffer[] = [];
    const notify = (message: string, recipients = [...errors]) => {
      for (const cb of recipients) {
        try { cb(message); } catch { /* an observer cannot prevent other subscribers from receiving the error */ }
      }
    };
    const geoWaiting = new PendingVoRequests<RoomGeometry>(WORKER_REQUEST_TIMEOUT_MS, notify);
    const covWaiting = new PendingVoRequests<{ coverage: ScanCoverage | null; hint: ScanHint | null }>(WORKER_REQUEST_TIMEOUT_MS, notify);
    let geoId = 0;
    let seq = 0;
    const post = (m: ToWorker, transfer: Transferable[] = []) => worker.postMessage(m, transfer);

    // The bundled worker supports bitmap readback. Injected workers opt in
    // via their first reply, so legacy factories keep receiving RGBA.
    let bitmapMode = !o.createWorker;
    let bitmapDisabled = typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined';
    /** Bitmap captures not finished yet, with their timeouts. Reset, stop and a failure empty it. */
    const captures = new Map<symbol, ReturnType<typeof setTimeout>>();
    let lastSentT = -Infinity;
    const sendFrame = (t: number, buf: ArrayBuffer, bitmap?: ImageBitmap) => {
      post({ type: 'frame', seq: ++seq, tMs: t, width: W, height: H, buffer: buf, imu: pendingImu,
        ...(bitmap ? { bitmap } : {}) }, bitmap ? [buf, bitmap] : [buf]);
      pendingImu = [];
      lastSentT = t;
    };

    const loop = new FrameLoop((t) => {
      if (bitmapMode && !bitmapDisabled) {
        // Keep the slot until the worker replies. Reset/stop invalidate this
        // capture even if a subsequent capture starts before it resolves.
        const capture = Symbol();
        const settle = () => {
          clearTimeout(captures.get(capture));
          return captures.delete(capture);
        };
        const fallback = () => {
          if (!settle()) return;
          bitmapDisabled = true;
          loop.cancel();
          notify('bitmap capture failed, switching to canvas');
        };
        captures.set(capture, setTimeout(fallback, 1000));
        try {
          void createImageBitmap(video, { resizeWidth: W, resizeHeight: H, resizeQuality: 'low' }).then((bitmap) => {
            if (!captures.has(capture)) {
              bitmap.close();
              return;
            }
            if (t <= lastSentT) {
              // A newer frame overtook this one: the tracker takes frames in order.
              settle();
              bitmap.close();
              loop.cancel(false);
              return;
            }
            try {
              sendFrame(t, spares.pop() ?? new ArrayBuffer(0), bitmap);
              settle();
            } catch {
              bitmap.close();
              fallback();
            }
          }, fallback);
        } catch { fallback(); }
        return;
      }
      g.drawImage(video, 0, 0, W, H);
      sendFrame(t, g.getImageData(0, 0, W, H).data.buffer as ArrayBuffer);
    });

    const cancelCapture = () => {
      for (const timer of captures.values()) {
        clearTimeout(timer);
        loop.cancel();
      }
      captures.clear();
    };

    let running = true;
    let cancelScheduled: (() => void) | null = null;
    const stopRuntime = () => {
      if (!running) return;
      running = false;
      cancelCapture();
      try { cancelScheduled?.(); } catch { /* continue cleaning up */ }
      cancelScheduled = null;
      frames.clear();
      gyros.clear();
      geoWaiting.cancelAll();
      covWaiting.cancelAll();
      errors.clear();
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      releaseResources();
    };
    const failRuntime = (message: string) => {
      if (!running) return;
      const recipients = [...errors];
      stopRuntime();
      notify(message, recipients);
    };

    worker.onmessage = (ev: MessageEvent<FromWorker>) => {
      if (!running) return;
      const r = ev.data;
      if (r.type === 'snapshot') return;
      if (r.type === 'coverage') {
        covWaiting.complete(r.id, { coverage: r.coverage, hint: r.hint }, r.error);
        return;
      }
      if (r.type === 'geometry') {
        geoWaiting.complete(r.id, r.geometry, r.error);
        return;
      }
      if (r.type === 'draft') return;  // not requested by the runtime
      if (r.buffer && spares.length < MAX_IN_FLIGHT) spares.push(r.buffer);
      if (r.type === 'error') {
        if (r.message.startsWith('bitmap read failed')) bitmapDisabled = true;
        loop.done(null);
        notify(r.message);
        return;
      }
      if (r.bitmapSupported) bitmapMode = true;
      loop.done(r.workerMs);
      imuOffsetMs = r.out.imu?.offsetMs ?? imuOffsetMs;
      gyroBias = r.out.imu?.gyroBias ?? gyroBias;
      const f: VoFrame = { out: r.out, K: r.K, intrinsics: r.intrinsics, workerMs: r.workerMs, perf: r.perf, core: { ba: r.ba.impl, vision: r.vision.impl } };
      for (const cb of frames) cb(f);
    };
    worker.onerror = (ev) => { failRuntime(ev.message || 'worker error'); };
    worker.onmessageerror = () => { failRuntime('worker message could not be decoded'); };
    const start: StartMsg = {
      type: 'start',
      cfg: { markerId: id, markerSizeM: sizeM, imu: !!imu && imu.info.api !== 'none', screenAngleDeg: screen.orientation?.angle ?? 0, outdoor: !!o.outdoor, markerless },
      hfovDeg: o.hfovDeg ?? null,
      focalTimeoutMs: 8000,
      detectEvery: Math.max(1, Math.round(o.detectEvery ?? 1)),
      recordGray: false,
      adaptive: o.adaptive === undefined ? { targetFps: 24, startLevel: 1 } : o.adaptive,
      ba: o.core === 'ts' ? 'ts' : 'wasm',
      vision: o.core === 'ts' ? 'ts' : 'wasm',
    };
    post(start);

    const schedule = () => {
      if (!running) return;
      const v = video as HTMLVideoElement & { requestVideoFrameCallback?: (cb: (now: number, meta: { captureTime?: number }) => void) => number };
      if (v.requestVideoFrameCallback) {
        const handle = v.requestVideoFrameCallback((now, meta) => tick(meta?.captureTime ?? now));
        cancelScheduled = () => v.cancelVideoFrameCallback?.(handle);
      } else {
        const handle = requestAnimationFrame(() => tick(performance.now()));
        cancelScheduled = () => cancelAnimationFrame(handle);
      }
    };
    const tick = (tCapture: number) => {
      cancelScheduled = null;
      if (!running) return;
      const now = performance.now();
      try {
        loop.offer(tCapture > 0 && tCapture <= now + 1 ? tCapture : now);
        schedule();
      } catch { failRuntime('camera frame could not be sent'); }
    };
    schedule();

    return {
      info: { width: W, height: H, camera: { width: video.videoWidth, height: video.videoHeight, fps: st?.frameRate ?? null }, imu: imu?.info.api ?? 'none' },
      onFrame(cb) {
        if (running) frames.add(cb);
        return () => frames.delete(cb);
      },
      roomGeometry(go) {
        if (!running) return Promise.resolve(null);
        const id = ++geoId;
        return geoWaiting.request(id, () => post({ type: 'geometry', id, ...(go && 'floorY' in go ? { floorY: go.floorY } : {}) }));
      },
      scanCoverage() {
        if (!running) return Promise.resolve(null);
        const id = ++geoId;
        return covWaiting.request(id, () => post({ type: 'coverage', id }));
      },
      onGyro(cb) {
        if (running) gyros.add(cb);
        return () => gyros.delete(cb);
      },
      onError(cb) {
        if (running) errors.add(cb);
        return () => errors.delete(cb);
      },
      stats: () => loop.stats(),
      reset: () => {
        if (!running) return;
        cancelCapture();
        pendingImu = [];
        geoWaiting.cancelAll();
        covWaiting.cancelAll();
        try { post({ type: 'reset' }); }
        catch { failRuntime('tracking reset could not be sent'); }
      },
      stop: stopRuntime,
    };
  } catch (e) {
    releaseResources();
    throw e;
  }
}
