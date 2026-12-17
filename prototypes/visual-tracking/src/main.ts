/**
 * DOM glue of the P0-07 demo: getUserMedia → downscaled RGBA → tracking worker
 * (marker + visual odometry) → overlay. At most one frame is in flight: when
 * the worker is busy the newest frame wins and the dropped one is counted.
 */
import { markerSvg } from '../../marker-core/src/detector.ts';
import { hfovDeg } from '../../marker-core/src/intrinsics.ts';
import type { Intrinsics } from './camera.ts';
import { sceneSegments } from './overlay.ts';
import type { FrameReply, FromWorker, LiteOutput, StartMsg, ToWorker } from './protocol.ts';
import { Recorder } from './recording.ts';
import { RateMeter, startImu, type ImuSource } from './sensors.ts';
import type { ImuSample } from './imu.ts';

const APP_VERSION = '0.1.0';
const $ = <T extends HTMLElement>(id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing`);
  return el as T;
};
const logEl = $<HTMLPreElement>('log');
const log = (m: string) => (logEl.textContent = `${new Date().toLocaleTimeString()} ${m}\n${logEl.textContent ?? ''}`.slice(0, 20_000));

const video = $<HTMLVideoElement>('video');
const canvas = $<HTMLCanvasElement>('overlay');
const statusEl = $<HTMLDivElement>('status');
const ctx2d = canvas.getContext('2d')!;

let stream: MediaStream | null = null;
let worker: Worker | null = null;
let running = false;
let busy = false;
let seq = 0;
let W = 480;
let H = 360;
let grab: OffscreenCanvas | HTMLCanvasElement | null = null;
let grabCtx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null = null;
let spare: ArrayBuffer | null = null;
let recorder: Recorder | null = null;
let markerCm = 17;
let markerId = 0;
let last: { out: LiteOutput; K: Intrinsics; intrinsics: FrameReply['intrinsics'] } | null = null;
const frameMs: number[] = [];
const detectMs: number[] = [];
let sent = 0;
let dropped = 0;
let replies = 0;
let lastFpsT = performance.now();
let fps = 0;
let fpsCount = 0;
/** IMU readings since the last frame sent to the worker (kept while the worker is busy). */
let pendingImu: ImuSample[] = [];
let imuSource: ImuSource | null = null;
const imuRate = new RateMeter();

interface LogFrame {
  t: number;
  state: string;
  source: string | null;
  consistency: string;
  pose: { t: number[]; q: number[] } | null;
  inliers: number;
  landmarks: number;
  relStd: number;
  workerMs: number;
  vio?: string;
  events?: string[];
}
const session = {
  format: 'ar-map/p0-07-session',
  version: 1,
  appVersion: APP_VERSION,
  startedAt: '',
  userAgent: navigator.userAgent,
  config: {} as Record<string, unknown>,
  intrinsics: null as null | { K: Intrinsics; source: string; hfovDeg: number },
  frames: [] as LogFrame[],
  drift: [] as unknown[],
  events: [] as { t: number; events: string[]; reasons: string[] }[],
  stats: {} as Record<string, unknown>,
  /** Local BA implementation in the worker (C++/WASM or TS) and calls so far. */
  localBa: null as null | { impl: 'ts' | 'wasm'; runs: number },
  vision: null as null | 'ts' | 'wasm',
};
const MAX_LOG_FRAMES = 30_000;

function updateMarkerLink(): void {
  const id = parseInt($<HTMLInputElement>('markerId').value, 10);
  if (!(id >= 0 && id < 250)) return;
  const a = $<HTMLAnchorElement>('markerLink');
  a.href = URL.createObjectURL(new Blob([markerSvg(id)], { type: 'image/svg+xml' }));
  a.download = `aruco-36h12-${id}.svg`;
}
$<HTMLInputElement>('markerId').addEventListener('change', updateMarkerLink);
updateMarkerLink();

function onMotion(e: DeviceMotionEvent): void {
  const a = e.accelerationIncludingGravity;
  const r = e.rotationRate;
  recorder?.addImu({ tMs: performance.now(), kind: 'motion', v: [a?.x ?? NaN, a?.y ?? NaN, a?.z ?? NaN, r?.alpha ?? NaN, r?.beta ?? NaN, r?.gamma ?? NaN], interval: e.interval });
}
function onOrientation(e: DeviceOrientationEvent): void {
  recorder?.addImu({ tMs: performance.now(), kind: 'orientation', v: [e.alpha ?? NaN, e.beta ?? NaN, e.gamma ?? NaN] });
}

async function start(): Promise<void> {
  markerId = parseInt($<HTMLInputElement>('markerId').value, 10);
  markerCm = parseFloat($<HTMLInputElement>('markerCm').value);
  if (!(markerId >= 0 && markerId < 250) || !(markerCm > 2 && markerCm < 200)) {
    log('проверьте номер и размер маркера');
    return;
  }
  W = parseInt($<HTMLSelectElement>('width').value, 10);
  const hfovStr = $<HTMLInputElement>('hfov').value.trim();
  const hfov = hfovStr ? parseFloat(hfovStr) : null;
  const recFrames = $<HTMLInputElement>('recFrames').checked;
  const recImu = $<HTMLInputElement>('recImu').checked;
  if (!navigator.mediaDevices?.getUserMedia) {
    log('getUserMedia недоступен (нужен https или localhost)');
    return;
  }
  if (recImu) {
    const DM = DeviceMotionEvent as unknown as { requestPermission?: () => Promise<string> };
    if (DM.requestPermission) await DM.requestPermission().catch(() => 'denied');
    window.addEventListener('devicemotion', onMotion);
    window.addEventListener('deviceorientation', onOrientation);
  }
  pendingImu = [];
  if ($<HTMLInputElement>('useImu').checked) {
    imuSource = await startImu((x) => {
      pendingImu.push(x);
      if (pendingImu.length > 600) pendingImu.shift();
      imuRate.add(x.tMs);
    });
    log(`IMU: ${imuSource.info.api}${imuSource.info.notes.length ? ' (' + imuSource.info.notes.join('; ') + ')' : ''}`);
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 }, frameRate: { ideal: 30 } },
    });
  } catch (e) {
    log(`камера недоступна: ${String(e)}`);
    return;
  }
  video.srcObject = stream;
  await video.play();
  const st = stream.getVideoTracks()[0]?.getSettings();
  H = Math.round((W * video.videoHeight) / video.videoWidth / 2) * 2;
  log(`камера ${video.videoWidth}×${video.videoHeight} @ ${st?.frameRate ?? '?'} fps → обработка ${W}×${H}`);
  grab = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), { width: W, height: H });
  grabCtx = grab.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
  recorder = recFrames || recImu ? new Recorder(recFrames ? Math.min(600, Math.floor(60e6 / (W * H))) : 0) : null;
  $<HTMLButtonElement>('saveRec').disabled = !recorder;

  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'visual-tracking' });
  worker.onmessage = (ev: MessageEvent<FromWorker>) => onReply(ev.data);
  worker.onerror = (ev) => log(`ошибка воркера: ${ev.message}`);
  const cfg: StartMsg = {
    type: 'start',
    cfg: {
      markerId,
      markerSizeM: markerCm / 100,
      correction: $<HTMLSelectElement>('correction').value as 'smooth' | 'reset',
      imu: !!imuSource && imuSource.info.api !== 'none',
      screenAngleDeg: screen.orientation?.angle ?? 0,
    },
    hfovDeg: hfov,
    focalTimeoutMs: 8000,
    detectEvery: parseInt($<HTMLSelectElement>('detectEvery').value, 10),
    recordGray: recFrames,
    // Local BA and KLT/PnP/detector: C++/WASM by default; ?ba=ts / ?vision=ts for the TypeScript reference.
    ba: new URLSearchParams(location.search).get('ba') === 'ts' ? 'ts' : 'wasm',
    vision: new URLSearchParams(location.search).get('vision') === 'ts' ? 'ts' : 'wasm',
  };
  post(cfg);
  session.startedAt = new Date().toISOString();
  session.config = { ...cfg, width: W, height: H, camera: { w: video.videoWidth, h: video.videoHeight, fps: st?.frameRate ?? null } };
  session.frames = [];
  session.drift = [];
  session.events = [];
  running = true;
  $('setup').style.display = 'none';
  $('cam').style.display = 'block';
  scheduleNext();
}

function post(m: ToWorker, transfer: Transferable[] = []): void {
  worker?.postMessage(m, transfer);
}

function scheduleNext(): void {
  if (!running) return;
  const v = video as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number };
  if (v.requestVideoFrameCallback)
    v.requestVideoFrameCallback((now, meta) => step((meta as { captureTime?: number } | undefined)?.captureTime ?? now));
  else requestAnimationFrame(() => step(performance.now()));
}

/** tCapture: camera capture time where the browser gives it (rVFC captureTime), else the callback time. */
function step(tCapture: number): void {
  if (!running || !grabCtx) return;
  const t = tCapture > 0 && tCapture <= performance.now() + 1 ? tCapture : performance.now();
  if (busy) {
    dropped++;
    recorder?.dropped.push(t);
  } else {
    grabCtx.drawImage(video, 0, 0, W, H);
    const img = grabCtx.getImageData(0, 0, W, H);
    let buf = img.data.buffer as ArrayBuffer;
    if (spare && spare.byteLength === buf.byteLength) {
      new Uint8ClampedArray(spare).set(img.data);
      buf = spare;
      spare = null;
    }
    busy = true;
    sent++;
    const imu = pendingImu;
    pendingImu = [];
    post({ type: 'frame', seq: ++seq, tMs: t, width: W, height: H, buffer: buf, imu }, [buf]);
  }
  scheduleNext();
}

function onReply(r: FromWorker): void {
  if (r.type === 'snapshot' || r.type === 'geometry' || r.type === 'coverage' || r.type === 'draft') return;
  busy = false;
  if (r.buffer) spare = r.buffer;
  if (r.type === 'error') {
    log(`ошибка: ${r.message}`);
    return;
  }
  replies++;
  frameMs.push(r.workerMs);
  if (r.detectorRan) detectMs.push(r.detectMs);
  if (frameMs.length > 300) frameMs.shift();
  if (detectMs.length > 300) detectMs.shift();
  fpsCount++;
  const now = performance.now();
  if (now - lastFpsT > 1000) {
    fps = (fpsCount * 1000) / (now - lastFpsT);
    fpsCount = 0;
    lastFpsT = now;
  }
  last = { out: r.out, K: r.K, intrinsics: r.intrinsics };
  session.localBa = { impl: r.ba.impl, runs: r.ba.runs };
  session.vision = r.vision.impl;
  if (!session.intrinsics && r.intrinsics !== 'calibrating') {
    session.intrinsics = { K: r.K, source: r.intrinsics, hfovDeg: hfovDeg(r.K) };
    log(`интринсики: ${r.intrinsics}, угол обзора ${hfovDeg(r.K).toFixed(1)}°`);
  }
  if (recorder && r.gray) recorder.addFrame(r.out.tMs, r.gray);
  const o = r.out;
  if (session.frames.length < MAX_LOG_FRAMES) {
    session.frames.push({
      t: Math.round(o.tMs * 10) / 10,
      state: o.state,
      source: o.source,
      consistency: o.consistency,
      pose: o.pose ? { t: o.pose.t.map((x) => +x.toFixed(4)), q: o.pose.q.map((x) => +x.toFixed(5)) } : null,
      inliers: o.stats.inliers,
      landmarks: o.stats.landmarks,
      relStd: +o.stats.relStd.toFixed(4),
      workerMs: +r.workerMs.toFixed(1),
      ...(o.imu.vio !== 'off' ? { vio: o.imu.vio } : {}),
      ...(o.events.length ? { events: o.events } : {}),
    });
  }
  if (o.events.length) {
    session.events.push({ t: o.tMs, events: o.events, reasons: o.reasons });
    log(o.events.join(', ') + (o.drift ? ` · дрейф ${(o.drift.driftM * 100).toFixed(1)} см за ${o.drift.pathM.toFixed(2)} м${o.drift.accepted ? '' : ' (конфликт, не принят)'}` : ''));
  }
  if (o.drift) session.drift.push(o.drift);
  draw();
}

const pct = (xs: number[], p: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!;
};

const STATE_RU: Record<string, string> = { initializing: 'ожидание маркера', tracking: 'трекинг', limited: 'ограничен', lost: 'потерян' };
const SOURCE_RU: Record<string, string> = { marker: 'маркер', 'marker+map': 'маркер + карта', map: 'карта (без маркера)', relocalization: 'релокализация', inertial: 'только IMU (кратко)' };
const VIO_RU: Record<string, string> = { off: 'выкл', syncing: 'синхронизация (поворачивайте телефон)', running: 'работает' };

function draw(): void {
  if (!last) return;
  const { out: o, K } = last;
  const cw = canvas.clientWidth;
  const ch = canvas.clientHeight;
  if (canvas.width !== cw * devicePixelRatio) {
    canvas.width = cw * devicePixelRatio;
    canvas.height = ch * devicePixelRatio;
  }
  const s = Math.min(cw / W, ch / H) * devicePixelRatio;
  const ox = (canvas.width - W * s) / 2;
  const oy = (canvas.height - H * s) / 2;
  const P = (p: { x: number; y: number }) => [ox + (p.x + 0.5) * s, oy + (p.y + 0.5) * s] as const;
  ctx2d.clearRect(0, 0, canvas.width, canvas.height);
  for (const t of o.tracks) {
    const [x, y] = P(t);
    ctx2d.fillStyle = t.inlier ? '#22c55e' : t.mapped ? '#ef4444' : '#eab308';
    ctx2d.fillRect(x - 2, y - 2, 4, 4);
  }
  if (o.markerCorners) {
    ctx2d.strokeStyle = '#38bdf8';
    ctx2d.lineWidth = 3;
    ctx2d.beginPath();
    o.markerCorners.forEach((c, i) => (i ? ctx2d.lineTo(...P(c)) : ctx2d.moveTo(...P(c))));
    ctx2d.closePath();
    ctx2d.stroke();
  }
  const pose = o.pose ?? o.hold;
  if (pose) {
    const colors: Record<string, string> = { cube: '#f472b6', x: '#ef4444', y: '#22c55e', z: '#3b82f6', grid: 'rgba(255,255,255,0.35)' };
    ctx2d.globalAlpha = o.pose ? (o.state === 'limited' ? 0.5 : 1) : 0.25;
    for (const seg of sceneSegments(K, pose, markerCm / 100)) {
      ctx2d.strokeStyle = colors[seg.kind]!;
      ctx2d.lineWidth = seg.kind === 'grid' ? 1 : 3;
      ctx2d.beginPath();
      ctx2d.moveTo(...P(seg.a));
      ctx2d.lineTo(...P(seg.b));
      ctx2d.stroke();
    }
    ctx2d.globalAlpha = 1;
  }
  const st = o.stats;
  const lines = [
    `${STATE_RU[o.state] ?? o.state}${o.source ? ' · ' + (SOURCE_RU[o.source] ?? o.source) : ''}${o.consistency === 'conflict' ? ' · КОНФЛИКТ с маркером' : ''}`,
    `точки ${st.tracks} (на карте ${st.mapped}, совпало ${st.inliers}) · карта ${st.landmarks} т. · σ≈${Number.isFinite(st.relStd) ? (st.relStd * 100).toFixed(1) + ' %' : '—'} (не калибр.)`,
    o.markerVisible ? 'маркер в кадре' : `без маркера: ${(o.sinceMarker.ms / 1000).toFixed(1)} с, путь ${o.sinceMarker.pathM.toFixed(2)} м`,
    `${fps.toFixed(1)} кадр/с · воркер p50 ${pct(frameMs, 50).toFixed(0)} / p95 ${pct(frameMs, 95).toFixed(0)} мс · маркер p95 ${pct(detectMs, 95).toFixed(0)} мс · пропущено ${dropped}/${sent + dropped}`,
    `камера: ${last.intrinsics === 'calibrating' ? 'калибровка угла обзора: покачайте телефон вокруг маркера' : `${hfovDeg(K).toFixed(1)}° (${last.intrinsics})`}`,
    imuSource
      ? `IMU ${imuSource.info.api} ${imuRate.hz.toFixed(0)} Гц · VIO ${VIO_RU[o.imu.vio] ?? o.imu.vio}${o.imu.offsetMs !== null ? ` · сдвиг ${o.imu.offsetMs.toFixed(0)} мс` : ''}${o.imu.sigmaM !== null ? ` · σ ${(o.imu.sigmaM * 100).toFixed(1)} см` : ''}`
      : '',
    o.reasons.length ? `причины: ${o.reasons.join(', ')}` : '',
    recorder ? `запись: ${recorder.frames.length}/${recorder.maxFrames} кадров, IMU ${recorder.imu.length}` : '',
  ];
  statusEl.textContent = lines.filter(Boolean).join('\n');
}

function stop(): void {
  running = false;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  worker?.terminate();
  worker = null;
  busy = false;
  window.removeEventListener('devicemotion', onMotion);
  window.removeEventListener('deviceorientation', onOrientation);
  imuSource?.stop();
  imuSource = null;
  session.stats = { sent, dropped, replies, workerMsP50: pct(frameMs, 50), workerMsP95: pct(frameMs, 95), detectMsP95: pct(detectMs, 95) };
  $('cam').style.display = 'none';
  $('setup').style.display = 'block';
  log(`остановлено: обработано ${replies}, пропущено ${dropped}`);
}

function download(name: string, parts: BlobPart[], type: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(parts, { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

$('start').addEventListener('click', () => void start());
$('stop').addEventListener('click', stop);
$('reset').addEventListener('click', () => {
  post({ type: 'reset' });
  log('карта сброшена');
});
$('saveLog').addEventListener('click', () => {
  session.stats = { sent, dropped, replies, workerMsP50: pct(frameMs, 50), workerMsP95: pct(frameMs, 95), detectMsP95: pct(detectMs, 95) };
  download(`p0-07-session-${session.startedAt.replace(/[:.]/g, '-')}.json`, [JSON.stringify(session)], 'application/json');
});
$('saveRec').addEventListener('click', () => {
  if (!recorder || !last) return;
  const parts = recorder.encode({
    createdAt: new Date().toISOString(),
    width: W,
    height: H,
    K: last.intrinsics === 'calibrating' ? null : last.K,
    intrinsicsSource: last.intrinsics,
    marker: { id: markerId, sizeM: markerCm / 100 },
    orientation: screen.orientation?.type ?? 'unknown',
    userAgent: navigator.userAgent,
  });
  download(`p0-07-recording-${Date.now()}.vtrec`, parts as BlobPart[], 'application/octet-stream');
});
window.addEventListener('resize', draw);
