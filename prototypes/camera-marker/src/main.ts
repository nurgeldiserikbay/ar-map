/**
 * DOM glue of the plain-camera prototype: getUserMedia → worker detector →
 * CameraMarkerPipeline (unit-tested) → canvas overlay; DeviceMotion for
 * gravity; bench records (run, marker-range, perf) exported as JSONL.
 *
 * Privacy: camera frames go only to a worker of this page; nothing is sent
 * anywhere or stored except numeric bench records and room bindings.
 */
import type { Lighting } from '../../../bench/src/schema.ts';
import { percentile } from '../../../bench/src/stats.ts';
import { DetectorClient, createDetectorWorker } from '../../marker-core/src/client.ts';
import { markerSvg } from '../../marker-core/src/detector.ts';
import { GravityFilter, type GravityReading } from '../../marker-core/src/gravity.ts';
import { hfovDeg } from '../../marker-core/src/intrinsics.ts';
import { apply, qRotate, type Pose, type Vec3 } from '../../marker-core/src/math.ts';
import type { Intrinsics } from '../../marker-core/src/pose.ts';
import type { DetectReply } from '../../marker-core/src/protocol.ts';
import { SURFACES, type Surface } from '../../marker-core/src/surface.ts';
import type { MarkerSpec } from '../../marker-core/src/tracker.ts';
import { deviceInfo, type DeviceInfo } from '../../room-anchor/src/capabilities.ts';
import { FrameTimer } from '../../room-anchor/src/measure.ts';
import { Recorder, isoNow, makeRunRecord, newId } from '../../room-anchor/src/recorder.ts';
import { MemoryKV, RoomStore, isValidId, parseRoom, type KV, type StoredRoom } from '../../room-anchor/src/store.ts';
import { CameraMarkerPipeline, type FrameResult } from './pipeline.ts';
import { RangeHold } from './range.ts';

const APP_VERSION = '0.1.0';
const METHOD = 'marker-camera-only';
const BENCH_KEY = 'ar-map.proto.camera-marker.bench.v1';

const $ = <T extends HTMLElement>(id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing`);
  return el as T;
};

function storage(): KV {
  try {
    const k = '__ar_map_probe__';
    localStorage.setItem(k, '1');
    localStorage.removeItem(k);
    return localStorage;
  } catch {
    return new MemoryKV();
  }
}

const logEl = $<HTMLPreElement>('log');
function log(msg: string): void {
  logEl.textContent = `${new Date().toLocaleTimeString()} ${msg}\n${logEl.textContent ?? ''}`.slice(0, 20_000);
}

const kv = storage();
const recorder = new Recorder(kv, BENCH_KEY);
const store = new RoomStore(kv);
const runId = newId('cam-');
let runRecorded = false;
let device: DeviceInfo = { model: 'unknown' };

const markerId = () => parseInt($<HTMLInputElement>('markerId').value, 10);
const markerSizeM = () => parseFloat($<HTMLInputElement>('markerCm').value) / 100;
const surface = (): Surface => {
  const v = $<HTMLSelectElement>('surface').value as Surface;
  return SURFACES.includes(v) ? v : 'floor';
};

let room: StoredRoom | null = null;
function specFor(id: number): MarkerSpec | null {
  const b = room?.markers.find((m) => m.markerId === id && m.status !== 'retired');
  if (b) return { sizeM: b.sizeM, surface: b.surface };
  return id === markerId() ? { sizeM: markerSizeM(), surface: surface() } : null;
}

const pipeline = new CameraMarkerPipeline(specFor);
let gravity = new GravityFilter();
let invertG = false;
let client: DetectorClient | null = null;
let stream: MediaStream | null = null;
let running = false;
let bitmapPath = typeof createImageBitmap === 'function';
let latest: { res: FrameResult; reply: DetectReply; g: GravityReading | null } | null = null;
let hold: RangeHold | null = null;
const frameTimer = new FrameTimer(5000);
let readMs: number[] = [];
let detectMs: number[] = [];
const stats = { frames: 0, detected: 0 };

const video = $<HTMLVideoElement>('video');
const canvas = $<HTMLCanvasElement>('overlay');
const ctx = canvas.getContext('2d')!;
const statusEl = $<HTMLDivElement>('status');
const fallbackCanvas = document.createElement('canvas');
const fallbackCtx = fallbackCanvas.getContext('2d', { willReadFrequently: true });

function screenAngle(): number {
  const a = screen.orientation?.angle;
  if (typeof a === 'number') return a;
  const w = (window as Window & { orientation?: number }).orientation;
  return typeof w === 'number' ? w : 0;
}

function onMotion(e: DeviceMotionEvent): void {
  const a = e.accelerationIncludingGravity;
  if (!a || a.x === null || a.y === null || a.z === null) return;
  gravity.push([a.x, a.y, a.z], e.timeStamp);
}

async function requestMotion(): Promise<void> {
  const DM = (window as Window & { DeviceMotionEvent?: { requestPermission?: () => Promise<string> } }).DeviceMotionEvent;
  try {
    if (DM?.requestPermission) {
      const r = await DM.requestPermission();
      if (r !== 'granted') log('motion sensor permission denied: poses will use the marker alone (noisier tilt)');
    }
  } catch (e) {
    log(`motion permission: ${String(e)}`);
  }
  window.addEventListener('devicemotion', onMotion);
}

// ---- detection loop
function scheduleNext(): void {
  if (!running) return;
  const v = video as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number };
  if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(() => void step());
  else requestAnimationFrame(() => void step());
}

async function step(): Promise<void> {
  scheduleNext();
  if (!client || client.busy || video.readyState < 2 || !video.videoWidth) return;
  const maxSide = parseInt($<HTMLSelectElement>('maxSide').value, 10) || 960;
  const t0 = performance.now();
  let p: Promise<DetectReply> | null = null;
  if (bitmapPath) {
    let bmp: ImageBitmap;
    try {
      bmp = await createImageBitmap(video);
    } catch {
      bitmapPath = false;
      return;
    }
    readMs.push(performance.now() - t0);
    p = client.detectBitmap(bmp, maxSide);
  } else if (fallbackCtx) {
    const s = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
    const w = Math.round(video.videoWidth * s);
    const h = Math.round(video.videoHeight * s);
    if (fallbackCanvas.width !== w || fallbackCanvas.height !== h) {
      fallbackCanvas.width = w;
      fallbackCanvas.height = h;
    }
    fallbackCtx.drawImage(video, 0, 0, w, h);
    const img = fallbackCtx.getImageData(0, 0, w, h);
    const buf = client.takeBuffer(img.data.length);
    new Uint8ClampedArray(buf).set(img.data);
    readMs.push(performance.now() - t0);
    p = client.detectRgba(w, h, buf);
  }
  p?.then(onReply).catch((e: unknown) => log(`detector: ${String(e)}`));
}

function onReply(r: DetectReply): void {
  if (r.error) {
    if (bitmapPath && /OffscreenCanvas/.test(r.error)) {
      bitmapPath = false;
      log('worker has no OffscreenCanvas: falling back to main-thread pixel copy');
    } else log(`detector: ${r.error}`);
    return;
  }
  detectMs.push(r.detectMs);
  stats.frames++;
  const g = gravity.read(screenAngle());
  const res = pipeline.process(r.detections, r.width, r.height, g?.steady ? g.upInView : null);
  latest = { res, reply: r, g };
  const mine = res.markers.find((m) => m.id === markerId());
  if (mine) stats.detected++;
  if (hold) {
    try {
      hold.push({ width: r.width, height: r.height, found: !!r.detections.find((d) => d.id === markerId()), ...(mine ? { distanceEstM: mine.distanceM } : {}), detectMs: r.detectMs, intrinsics: res.intrinsics });
    } catch (e) {
      log(`range hold aborted: ${String(e)}`);
      hold = null;
      return;
    }
    if (hold.done) {
      const rec = hold.record(isoNow());
      recorder.add(rec);
      log(`range: ${rec.detectedFrames}/${rec.frames} at ${(rec.distanceM * 100).toFixed(0)} cm${rec.distanceEstP50M ? `, estimated ${(rec.distanceEstP50M * 100).toFixed(0)} cm` : ''}`);
      hold = null;
    }
  }
}

// ---- drawing
function project(K: Intrinsics, p: Vec3): { x: number; y: number } | null {
  if (p[2] > -0.01) return null;
  return { x: K.cx + (K.fx * p[0]) / -p[2], y: K.cy - (K.fy * p[1]) / -p[2] };
}

function draw(): void {
  if (!running) return;
  requestAnimationFrame(draw);
  const now = performance.now();
  const w = frameTimer.tick(now);
  if (w) recordPerf(w);
  const cw = canvas.clientWidth;
  const ch = canvas.clientHeight;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!latest || !video.videoWidth) return updateStatus();
  const { res, reply, g } = latest;
  // object-fit: contain mapping from detector image to canvas pixels.
  const s = Math.min(canvas.width / reply.width, canvas.height / reply.height);
  const ox = (canvas.width - reply.width * s) / 2;
  const oy = (canvas.height - reply.height * s) / 2;
  ctx.setTransform(s, 0, 0, s, ox, oy);
  ctx.lineWidth = 2 / s;
  const K = res.K;
  const line = (pts: ({ x: number; y: number } | null)[], color: string, close = false) => {
    const ok = pts.filter((p): p is { x: number; y: number } => !!p);
    if (ok.length < 2) return;
    ctx.strokeStyle = color;
    ctx.beginPath();
    ok.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    if (close) ctx.closePath();
    ctx.stroke();
  };
  // Horizon from gravity: lets a person see at a glance whether the sensor axes are right.
  if (res.frameFromView) {
    const viewFromF = { t: [0, 0, 0] as Vec3, q: [-res.frameFromView.q[0], -res.frameFromView.q[1], -res.frameFromView.q[2], res.frameFromView.q[3]] as Pose['q'] };
    const pts = [];
    for (let a = -80; a <= 80; a += 10) {
      const r = (a * Math.PI) / 180;
      pts.push(project(K, qRotate(viewFromF.q, [Math.sin(r) * 100, 0, -Math.cos(r) * 100])));
    }
    line(pts, 'rgba(255,255,0,.7)');
  }
  for (const m of res.markers) {
    line(m.corners, m.id === markerId() ? '#22c55e' : '#60a5fa', true);
    const P = (p: Vec3) => project(K, apply(m.viewFromMarker, p));
    const L = m.sizeM / 2;
    line([P([0, 0, 0]), P([L, 0, 0])], '#ef4444');
    line([P([0, 0, 0]), P([0, L, 0])], '#22c55e');
    line([P([0, 0, 0]), P([0, 0, L])], '#3b82f6');
    // A cube standing on the marker: the AR check that a person can judge by eye.
    const c = m.sizeM / 4;
    const base: Vec3[] = [[-c, -c, 0], [c, -c, 0], [c, c, 0], [-c, c, 0]];
    const top = base.map(([x, y]) => [x, y, 2 * c] as Vec3);
    line(base.map(P), '#fbbf24', true);
    line(top.map(P), '#fbbf24', true);
    base.forEach((b, i) => line([P(b), P(top[i]!)], '#fbbf24'));
    const lbl = P([0, 0, 0]);
    if (lbl) {
      ctx.fillStyle = '#fff';
      ctx.font = `${14 / s}px system-ui`;
      ctx.fillText(`#${m.id} ${m.distanceM.toFixed(2)} m ${m.source === 'gravity' ? '' : '(без гравитации)'}`, lbl.x + 6 / s, lbl.y - 6 / s);
    }
  }
  if (res.room && 'viewFromRoom' in res.room && room) {
    for (const a of room.anchors) {
      const p = project(K, apply(res.room.viewFromRoom, a.poseRoom.t));
      if (!p) continue;
      ctx.fillStyle = res.room.verified ? '#22c55e' : '#f59e0b';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 8 / s, 0, 2 * Math.PI);
      ctx.fill();
      ctx.fillText(a.targetId, p.x + 10 / s, p.y);
    }
  }
  void g;
  updateStatus();
}

let lastStatus = '';
function updateStatus(): void {
  const r = latest?.res;
  const g = latest?.g;
  const e = pipeline.focal.estimate();
  const K = r?.K;
  const parts = [
    `camera ${video.videoWidth}×${video.videoHeight}, detect ${latest ? `${latest.reply.width}×${latest.reply.height}` : '—'} (${bitmapPath ? 'bitmap' : 'copy'}) · frames ${stats.frames}, marker #${markerId()} seen ${stats.detected}`,
    `focal: ${pipeline.fixedHfovDeg ? `fixed ${pipeline.fixedHfovDeg}°` : e.fromPrior ? `prior ${K ? hfovDeg(K).toFixed(1) : '?'}° (tilt the phone around the marker to calibrate, ${(Math.min(1, e.information) * 100).toFixed(0)}%)` : `${K ? hfovDeg(K).toFixed(1) : '?'}° ±${((e.relSigma ?? 0) * 100).toFixed(1)}% from ${e.frames} views`}`,
    `gravity: ${g ? (g.steady ? 'steady' : `moving (${g.dynamicMs2.toFixed(1)} m/s²)`) : 'no sensor data'}${invertG ? ' · inverted' : ''} · detect ${latest ? latest.reply.detectMs.toFixed(0) : '—'} ms, dropped ${client?.stats.dropped ?? 0}`,
    room ? `room ${room.roomId}: ${r?.room ? ('conflict' in r.room ? `markers ${r.room.used.join(',')} disagree` : `${r.room.verified ? 'confirmed by' : 'one marker'} #${r.room.used.join(', #')}${r.room.outliers.length ? `, moved: #${r.room.outliers.join(', #')}` : ''}`) : 'no bound marker in view'}` : '',
    hold ? `range hold: ${hold.progress.detected}/${hold.progress.frames} of ${hold.cfg.frames}` : '',
    r?.errors.length ? r.errors.join('; ') : '',
  ].filter(Boolean);
  const text = parts.join('\n');
  if (text !== lastStatus) {
    statusEl.textContent = text;
    lastStatus = text;
  }
}

function recordPerf(w: { windowMs: number; frames: number; frameMsP50: number; frameMsP95: number }): void {
  const rd = readMs;
  const dt = detectMs;
  readMs = [];
  detectMs = [];
  if (!runRecorded) return;
  const mem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  recorder.add({
    kind: 'perf',
    v: 1,
    runId,
    t: isoNow(),
    ...w,
    ...(mem ? { jsHeapMB: mem.usedJSHeapSize / 2 ** 20 } : {}),
    ...(dt.length
      ? {
          cameraPath: 'video' as const,
          ...(rd.length ? { cameraReadMsP50: percentile(rd, 50), cameraReadMsP95: percentile(rd, 95) } : {}),
          detectMsP50: percentile(dt, 50),
          detectMsP95: percentile(dt, 95),
          detectFrames: dt.length,
        }
      : {}),
  });
}

// ---- start / stop
async function start(): Promise<void> {
  const id = markerId();
  if (!(id >= 0 && id < 250) || !(markerSizeM() > 0.02 && markerSizeM() < 2)) {
    log('marker id must be 0–249 and size 2–200 cm');
    return;
  }
  const roomId = $<HTMLInputElement>('roomId').value.trim();
  if (!isValidId(roomId)) {
    log('invalid room id');
    return;
  }
  const hf = parseFloat($<HTMLInputElement>('hfov').value);
  pipeline.fixedHfovDeg = hf > 30 && hf < 120 ? hf : null;
  if (!navigator.mediaDevices?.getUserMedia) {
    log('getUserMedia is unavailable (needs https or localhost)');
    return;
  }
  await requestMotion();
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 }, frameRate: { ideal: 30 } },
    });
  } catch (e) {
    log(`camera: ${String(e)}`);
    return;
  }
  video.srcObject = stream;
  await video.play();
  const track = stream.getVideoTracks()[0];
  const st = track?.getSettings();
  log(`camera ${st?.width}×${st?.height} @ ${st?.frameRate ?? '?'} fps, facing ${st?.facingMode ?? '?'}`);
  if (!runRecorded) {
    const notes = $<HTMLInputElement>('notes').value.trim().slice(0, 500);
    recorder.add(
      makeRunRecord({
        runId,
        appVersion: APP_VERSION,
        model: device.model,
        ...(device.os ? { os: device.os } : {}),
        ...(device.browser ? { browser: device.browser } : {}),
        roomId,
        method: METHOD,
        lighting: $<HTMLSelectElement>('lighting').value as Lighting,
        ...(notes ? { notes } : {}),
      }),
    );
    runRecorded = true;
  }
  client ??= new DetectorClient(createDetectorWorker());
  $<HTMLElement>('setup').style.display = 'none';
  $<HTMLElement>('cam').style.display = 'block';
  running = true;
  frameTimer.reset();
  scheduleNext();
  requestAnimationFrame(draw);
}

function stop(): void {
  running = false;
  hold = null;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  video.srcObject = null;
  window.removeEventListener('devicemotion', onMotion);
  $<HTMLElement>('cam').style.display = 'none';
  $<HTMLElement>('setup').style.display = 'block';
  log(`camera stopped; ${recorder.count()} records stored`);
}

function onClick(id: string, fn: () => void | Promise<void>): void {
  $<HTMLButtonElement>(id).addEventListener('click', () => {
    Promise.resolve()
      .then(fn)
      .catch((e: unknown) => log(String(e)));
  });
}

onClick('start', start);
onClick('stop', stop);
onClick('hold', () => {
  const d = parseFloat($<HTMLInputElement>('distCm').value) / 100;
  const ang = parseFloat($<HTMLInputElement>('angleDeg').value);
  const frames = parseInt($<HTMLInputElement>('holdFrames').value, 10);
  hold = new RangeHold({
    runId,
    markerId: markerId(),
    sizeM: markerSizeM(),
    surface: surface(),
    distanceM: d,
    ...(ang >= 0 && ang <= 90 ? { viewAngleDeg: ang } : {}),
    frames,
  });
  log(`range hold started at ${(d * 100).toFixed(0)} cm: hold the phone still`);
});
onClick('invertG', () => {
  invertG = !invertG;
  gravity = new GravityFilter(0.25, 1.5, invertG);
});
onClick('resetFocal', () => {
  pipeline.focal.reset();
  log('focal estimate reset');
});
onClick('markerSvg', () => {
  const id = markerId();
  if (!(id >= 0 && id < 250)) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([markerSvg(id)], { type: 'image/svg+xml' }));
  a.download = `ar-map-marker-${id}.svg`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
});
onClick('export', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([recorder.toJsonl()], { type: 'application/x-ndjson' }));
  a.download = `ar-map-bench-camera-${device.model}-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  log(`exported ${recorder.count()} records`);
});
onClick('clearBench', () => {
  recorder.clear();
  runRecorded = false;
  log('bench records cleared');
});
$<HTMLInputElement>('roomFile').addEventListener('change', (ev) => {
  const f = (ev.target as HTMLInputElement).files?.[0];
  if (!f) return;
  if (f.size > 256 * 1024) {
    log('room file too large');
    return;
  }
  void f.text().then((txt) => {
    const r = parseRoom(txt);
    if (!r) {
      log('not a valid room file');
      return;
    }
    room = r;
    pipeline.bindings = r.markers;
    pipeline.evalPointsRoom = r.anchors.map((a) => a.poseRoom.t);
    store.save(r);
    $<HTMLInputElement>('roomId').value = r.roomId;
    log(`room ${r.roomId}: ${r.markers.filter((m) => m.status !== 'retired').length} marker(s), ${r.anchors.length} anchor(s) — unsigned file: untrusted until you confirm it is yours`);
  });
});

void (async () => {
  device = await deviceInfo();
  const xr = (navigator as Navigator & { xr?: XRSystemLike }).xr;
  let immersiveAr: boolean | string = 'n/a';
  try {
    immersiveAr = xr ? await xr.isSessionSupported('immersive-ar') : false;
  } catch (e) {
    immersiveAr = String(e);
  }
  const caps = {
    secureContext: window.isSecureContext,
    getUserMedia: !!navigator.mediaDevices?.getUserMedia,
    deviceMotion: 'DeviceMotionEvent' in window,
    createImageBitmap: typeof createImageBitmap === 'function',
    offscreenCanvas: typeof OffscreenCanvas !== 'undefined',
    requestVideoFrameCallback: 'requestVideoFrameCallback' in HTMLVideoElement.prototype,
    webxrImmersiveAr: immersiveAr,
    device,
  };
  $<HTMLPreElement>('caps').textContent = JSON.stringify(caps, null, 2);
  if (immersiveAr === true) log('this phone supports WebXR AR: the room-anchor prototype gives full tracking; this page tests the camera-only fallback');
  log(`stored records: ${recorder.count()}`);
})();

interface XRSystemLike {
  isSessionSupported(mode: string): Promise<boolean>;
}
