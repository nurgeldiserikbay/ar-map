/**
 * Device test bench (lab.html) for Galaxy A51 / Redmi Note 13 Pro 4G:
 * the same worker and tracker as the demo page, plus guided test protocols,
 * live metrics and a JSON report that can be compared with the synthetic
 * bench (`npm run bench`). Numbers from here are DEVICE measurements; they
 * are never mixed with synthetic ones (uncertainty-v1).
 *
 * Privacy: camera frames stay in the worker; the report has numbers, poses
 * and settings only — no images, no map points.
 */
import { floorResult, isFloorTest } from './floor-result.ts';
import { markerSvg } from '../../marker-core/src/detector.ts';
import { hfovDeg } from '../../marker-core/src/intrinsics.ts';
import { DEVICE_PROFILES, PERF_LEVELS, profileById, type DeviceProfile } from './adaptive.ts';
import type { Intrinsics } from './camera.ts';
import type { ImuSample } from './imu.ts';
import { sceneSegments } from './overlay.ts';
import type { FromWorker, LiteOutput, StartMsg, ToWorker } from './protocol.ts';
import { RateMeter, startImu, type ImuSource } from './sensors.ts';
import { PAGE_BUILD, isStale, liveBuild } from './build-check.ts';
import { FREE, OBSTACLE, type RoomGeometry } from './room-geometry.ts';
import { roomLine, summarizeRoom, type RoomSummary } from './room-summary.ts';
import { priorFromDraft, type MapDraftV1 } from './mapping.ts';
import { MarkerWatch, markerHintRu } from './marker-watch.ts';
import { Recorder } from './recording.ts';
import type { StartHint } from './tracker.ts';

const VERSION = '1';
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const logEl = $<HTMLPreElement>('log');
const log = (m: string): void => {
  logEl.textContent = `${new Date().toLocaleTimeString()} ${m}\n${logEl.textContent ?? ''}`.slice(0, 20_000);
};

interface TestDef {
  id: string;
  label: string;
  note: string;
  /** Auto-stop after this many seconds (null = manual). */
  seconds: number | null;
  hints: { at: number; text: string }[];
}

const TESTS: TestDef[] = [
  {
    id: 'perf',
    label: 'Производительность, 60 с',
    note: 'Маркер на полу. Наведите, пройдите вбок 30–50 см, затем медленно осматривайте комнату. Итог: кадры/с, время обработки, задержка, пропуски, память, уровень адаптации.',
    seconds: 60,
    hints: [
      { at: 0, text: 'Наведите на маркер и пройдите вбок 30–50 см' },
      { at: 8, text: 'Медленно осматривайте комнату, маркер может уйти из кадра' },
      { at: 50, text: 'Вернитесь к маркеру' },
    ],
  },
  {
    id: 'drift-1m',
    label: 'Дрейф: отойти на 1 м и вернуться',
    note: 'Рулеткой отметьте точку в 1 м от маркера. Начните у маркера, отойдите к отметке не глядя на маркер, нажмите «Метка», вернитесь и наведите на маркер. Дрейф при возвращении меряется автоматически; «Метка» сохраняет позу для сравнения с рулеткой. Повторите 5–10 раз.',
    seconds: null,
    hints: [
      { at: 0, text: 'У маркера: пройдите вбок 30–50 см, пока строится карта' },
      { at: 6, text: 'Отойдите к отметке 1 м, не глядя на маркер, нажмите «Метка»' },
    ],
  },
  {
    id: 'drift-3m',
    label: 'Дрейф: петля 3 м',
    note: 'Как предыдущий, но пройдите петлю около 3 м по комнате и вернитесь к тому месту, откуда начинали смотреть без маркера (loop closure), затем к маркеру.',
    seconds: null,
    hints: [
      { at: 0, text: 'У маркера: пройдите вбок 30–50 см' },
      { at: 6, text: 'Пройдите петлю ~3 м, вернитесь к началу, потом к маркеру' },
    ],
  },
  {
    id: 'loss',
    label: 'Потеря и восстановление',
    note: 'После построения карты закройте камеру пальцем на 1–2 с, продолжая медленно двигаться, затем откройте. Повторите 5 раз. Также: резко поверните телефон на 90° и обратно. Итог: число потерь и время восстановления.',
    seconds: null,
    hints: [
      { at: 0, text: 'Постройте карту у маркера (вбок 30–50 см)' },
      { at: 8, text: 'Закройте камеру пальцем на 1–2 с, двигаясь, затем откройте' },
    ],
  },
  {
    id: 'reloc',
    label: 'Релокализация по карте без маркера',
    note: 'Постройте карту у маркера, нажмите «Запомнить карту». Отойдите, уберите маркер (или отвернитесь), нажмите «Релокализация» и наведите на ту же область. Итог: время до первой позы. Повторите 5 раз.',
    seconds: null,
    hints: [
      { at: 0, text: 'Постройте карту у маркера, затем «Запомнить карту»' },
      { at: 10, text: 'Отвернитесь, нажмите «Релокализация», снова наведите на ту же область' },
    ],
  },
  {
    id: 'room',
    label: 'Геометрия комнаты',
    note: 'Рулеткой измерьте расстояние между двумя противоположными стенами, высоту потолка и размеры одного предмета мебели, впишите их в поле ниже. Маркер на полу. Постройте карту у маркера, затем медленно обойдите комнату, глядя на стены, углы и мебель с разных сторон. Каждые 20–30 с нажимайте «Комната»: справа сверху появится план (зелёный пол, красные предметы, белые стены), в журнал — размеры. Итог: сравнение с рулеткой.',
    seconds: null,
    hints: [
      { at: 0, text: 'У маркера: пройдите вбок 30–50 см, пока строится карта' },
      { at: 8, text: 'Медленно обходите комнату: стены, углы, мебель. Иногда жмите «Комната»' },
    ],
  },
  {
    id: 'floor-start',
    label: 'Старт без метки (по полу), 60 с',
    note: 'Положите напечатанную метку на пол: она здесь только проверяет точность, карта начнётся без неё. Встаньте в 1,5 м от метки, наведите телефон на пол рядом с ней и водите телефоном влево-вправо на 20–30 см, пока не появится «готово». Потом медленно обойдите метку по кругу радиусом около 1,5 м, глядя на неё. Повторите 3 раза на полу с рисунком при дневном свете. Затем выберите тест «Однотонный пол».',
    seconds: 60,
    hints: [],
  },
  {
    id: 'floor-blank',
    label: 'Однотонный пол без метки, 60 с',
    note: 'Уберите метку. При дневном свете направьте камеру на однотонный пол без узоров, мебели и краёв стен. Плавно двигайте телефон влево-вправо на 20–30 см всю минуту. Ожидается, что «готово» не появится.',
    seconds: 60,
    hints: [],
  },
  {
    id: 'room-markerless',
    label: 'Геометрия комнаты без метки',
    note: 'Как «Геометрия комнаты», но метка не нужна. Впишите размеры по рулетке в поле ниже. Наведите телефон на пол с рисунком и водите влево-вправо на 20–30 см, пока не появится «готово». Затем медленно обойдите комнату, глядя на стены, углы и мебель. Каждые 20–30 с нажимайте «Комната». Через 2–3 минуты нажмите «Стоп».',
    seconds: null,
    hints: [
      { at: 0, text: 'Наведите на пол и водите телефоном влево-вправо, пока не появится «готово»' },
      { at: 10, text: 'Медленно обходите комнату: стены, углы, мебель. Иногда жмите «Комната»' },
    ],
  },
];

// ------------------------------------------------------------------ setup UI

const profileSel = $<HTMLSelectElement>('profile');
for (const p of DEVICE_PROFILES) profileSel.add(new Option(p.label, p.id));
const ua = navigator.userAgent;
if (/SM-A515/i.test(ua)) profileSel.value = 'galaxy-a51';
else if (/Android/i.test(ua)) profileSel.value = 'default';
else profileSel.value = 'desktop';
const showProfile = (): void => void ($('profileNote').textContent = `${profileById(profileSel.value).note} Ширина обработки ${profileById(profileSel.value).width} px, начальный уровень ${profileById(profileSel.value).startLevel}.`);
profileSel.addEventListener('change', showProfile);
showProfile();

const testSel = $<HTMLSelectElement>('test');
for (const t of TESTS) testSel.add(new Option(t.label, t.id));
const showTest = () => ($('testNote').textContent = TESTS.find((t) => t.id === testSel.value)!.note);
testSel.addEventListener('change', showTest);
showTest();

function updateMarkerLink(): void {
  const id = parseInt($<HTMLInputElement>('markerId').value, 10);
  if (!(id >= 0 && id < 250)) return;
  const a = $<HTMLAnchorElement>('markerLink');
  a.href = URL.createObjectURL(new Blob([markerSvg(id)], { type: 'image/svg+xml' }));
  a.download = `aruco-36h12-${id}.svg`;
}
$('markerId').addEventListener('change', updateMarkerLink);
updateMarkerLink();

interface Caps {
  userAgent: string;
  cores: number | null;
  memoryGB: number | null;
  webxrAR: boolean | null;
  genericSensor: boolean;
  deviceMotion: boolean;
  rvfc: boolean;
  screen: string;
}
const caps: Caps = {
  userAgent: ua,
  cores: navigator.hardwareConcurrency ?? null,
  memoryGB: (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? null,
  webxrAR: null,
  genericSensor: 'Gyroscope' in globalThis && 'Accelerometer' in globalThis,
  deviceMotion: typeof DeviceMotionEvent !== 'undefined',
  rvfc: 'requestVideoFrameCallback' in HTMLVideoElement.prototype,
  screen: `${screen.width}×${screen.height} @${devicePixelRatio}`,
};
async function checkCaps(): Promise<void> {
  const xr = (navigator as Navigator & { xr?: { isSessionSupported(m: string): Promise<boolean> } }).xr;
  caps.webxrAR = xr ? await xr.isSessionSupported('immersive-ar').catch(() => false) : false;
  const y = (b: boolean | null, t: string, f: string) => (b ? `<span class="ok">${t}</span>` : `<span class="warn">${f}</span>`);
  $('caps').innerHTML = [
    `<b>Возможности этого телефона</b>`,
    `Ядер: ${caps.cores ?? '?'} · память: ${caps.memoryGB ?? '?'} ГБ · экран ${caps.screen}`,
    `WebXR AR (ARCore): ${y(caps.webxrAR, 'есть', 'нет — используется трекинг без ARCore')}`,
    `IMU: ${y(caps.genericSensor, 'Generic Sensor API', 'нет Generic Sensor')} · ${y(caps.deviceMotion, 'devicemotion', 'нет devicemotion')}`,
    `Время кадра камеры: ${y(caps.rvfc, 'requestVideoFrameCallback', 'только requestAnimationFrame (менее точно)')}`,
  ].join('<br>');
}
void checkCaps();

// ------------------------------------------------------------------ stale page (build-check.ts)

/** Loads the page again when the site has a newer build; true when it is reloading. */
async function reloadIfStale(): Promise<boolean> {
  if (running) return false;
  const live = await liveBuild();
  if (!isStale(PAGE_BUILD, live)) return false;
  log(`на сайте новая версия (${live}), страница обновляется…`);
  location.reload();
  return true;
}
void reloadIfStale();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void reloadIfStale();
});
window.addEventListener('pageshow', (e) => {
  if ((e as PageTransitionEvent).persisted) void reloadIfStale();
});

// ------------------------------------------------------------------ session

const video = $<HTMLVideoElement>('video');
const canvas = $<HTMLCanvasElement>('overlay');
const ctx2d = canvas.getContext('2d')!;
let stream: MediaStream | null = null;
let worker: Worker | null = null;
let running = false;
/** Frames posted to the worker and not answered yet. Two in flight: the next frame is grabbed while the worker runs. */
let inFlight = 0;
const MAX_IN_FLIGHT = 2;
let seq = 0;
let W = 320;
let H = 240;
let grabCtx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null = null;
const spares: ArrayBuffer[] = [];
/** Main-thread time to copy one camera frame (drawImage + getImageData), ms. */
const grabMs: number[] = [];
let watch: MarkerWatch | null = null;
let everPosed = false;
let pendingImu: ImuSample[] = [];
let imuSource: ImuSource | null = null;
let imuRate = new RateMeter();
let profile: DeviceProfile = profileById('default');
let test: TestDef = TESTS[0]!;
let variant = 'after';
/**
 * What runs in the C++ core (WASM): 'wasm' = local BA + KLT/templates/detector/PnP (default),
 * 'ba-only' = local BA only (the state before KLT/PnP moved), 'ts' = everything in TypeScript.
 * Chosen on the setup screen; ?core=… preselects it (?ba=ts = 'ts', as before).
 */
type CoreChoice = 'wasm' | 'ba-only' | 'ts';
const qs = new URLSearchParams(location.search);
const coreQuery = (qs.get('core') ?? (qs.get('ba') === 'ts' ? 'ts' : null)) as CoreChoice | null;
if (coreQuery && ['wasm', 'ba-only', 'ts'].includes(coreQuery)) $<HTMLSelectElement>('core').value = coreQuery;
let coreChoice: CoreChoice = 'wasm';
let baImpl: 'ts' | 'wasm' | null = null;
let visionImpl: 'ts' | 'wasm' | null = null;
const baMs: number[] = [];
/** Tracker stage times per frame (FrameOutput.timings), for the before/after comparison. */
const stageMs = { klt: [] as number[], pose: [] as number[], map: [] as number[], total: [] as number[] };
let markerCm = 15;
/** IMU API used in the last test (kept for the report: imuSource is cleared on stop). */
let imuApi = 'off';
// The printable marker (armap-marker-id0-15cm.pdf) is id 0, 15 cm; the last values typed on this phone are kept.
const MARKER_STORE = 'armap-lab-marker';
try {
  const m = JSON.parse(localStorage.getItem(MARKER_STORE) ?? 'null') as { id?: number; cm?: number } | null;
  if (m && typeof m.id === 'number') ($('markerId') as HTMLInputElement).value = String(m.id);
  if (m && typeof m.cm === 'number') ($('markerCm') as HTMLInputElement).value = String(m.cm);
} catch {
  /* no storage */
}
let t0 = 0;
let stopTimer: number | null = null;
let checkpointTimer: number | null = null;
/** Local grey-frame recording (consent checkbox «Записать серые кадры»); never uploaded. */
let recorder: Recorder | null = null;
let recStart: StartMsg | null = null;
let recFullSaid = false;
const imuBySeq = new Map<number, ImuSample[]>();
/** About 100 MB of frames: ~730 frames at 320×426 (≈40 s at 17 fps). */
const REC_BYTES = 100e6;
let last: { out: LiteOutput; K: Intrinsics } | null = null;
let savedMap: { X: [number, number, number]; desc: Uint32Array }[] | null = null;
let relocStart: number | null = null;

/** Raw per-frame samples for the report (bounded). */
interface Sample {
  t: number;
  workerMs: number;
  latencyMs: number;
  state: string;
  source: string | null;
  landmarks: number;
  level: number | null;
  vio: string;
}
const samples: Sample[] = [];
const sentTimes = new Map<number, number>();
let sent = 0;
let dropped = 0;
let heapMaxMB = 0;
let landmarksMax = 0;
const drift: { t: number; driftM: number; driftDeg: number; pathM: number; gapMs: number; accepted: boolean }[] = [];
const loops: { t: number; correctionM: number; correctionDeg: number; inliers: number; pathM: number; accepted: boolean; reason?: string }[] = [];
const recoveries: { lostAt: number; recoveredAt: number; ms: number; how: string }[] = [];
const relocTimes: number[] = [];
const marks: { t: number; pose: { t: number[]; q: number[] } | null; sinceMarker: { pathM: number; ms: number }; state: string }[] = [];
const eventCounts: Record<string, number> = {};
let lostAt: number | null = null;
let intrinsics: { hfovDeg: number; source: string } | null = null;
let camInfo: { w: number; h: number; fps: number | null } | null = null;

function resetStats(): void {
  samples.length = 0;
  baMs.length = 0;
  baImpl = null;
  visionImpl = null;
  for (const a of Object.values(stageMs)) a.length = 0;
  sentTimes.clear();
  sent = dropped = 0;
  grabMs.length = 0;
  readMs.length = 0;
  lastPostedT = -Infinity;
  grabMode = pickGrabMode();
  spares.length = 0;
  inFlight = 0;
  everPosed = false;
  heapMaxMB = landmarksMax = 0;
  drift.length = loops.length = recoveries.length = relocTimes.length = marks.length = roomScans.length = scanChecks.length = 0;
  $('plan').style.display = "none";
  for (const k of Object.keys(eventCounts)) delete eventCounts[k];
  lostAt = null;
  intrinsics = null;
  resetStartLog();
  resetClockLog();
}

async function start(): Promise<void> {
  if (await reloadIfStale()) return;
  const markerId = parseInt($<HTMLInputElement>('markerId').value, 10);
  markerCm = parseFloat($<HTMLInputElement>('markerCm').value);
  if (!(markerId >= 0 && markerId < 250) || !(markerCm > 2 && markerCm < 200)) return log('проверьте номер и размер маркера');
  try {
    localStorage.setItem(MARKER_STORE, JSON.stringify({ id: markerId, cm: markerCm }));
  } catch {
    /* no storage */
  }
  profile = profileById(profileSel.value);
  test = TESTS.find((t) => t.id === testSel.value)!;
  variant = $<HTMLSelectElement>('variant').value;
  coreChoice = $<HTMLSelectElement>('core').value as CoreChoice;
  const hfovStr = $<HTMLInputElement>('hfov').value.trim();
  W = profile.width;
  resetStats();
  if ((isFloorTest(test.id) || test.id === 'room-markerless') && variant === 'before') return log('Для теста без метки выберите вариант «После» с датчиками движения.');
  imuRate = new RateMeter();
  const useImu = variant !== 'before';
  pendingImu = [];
  imuApi = 'off';
  if (useImu) {
    imuSource = await startImu((x) => {
      pendingImu.push(x);
      if (pendingImu.length > 600) pendingImu.shift();
      imuRate.add(x.tMs);
      if (clockLog.imuAge.length < 5000) clockLog.imuAge.push(performance.now() - x.tMs);
    }, profile.imuHz);
    imuApi = imuSource.info.api;
    log(`IMU: ${imuSource.info.api}${imuSource.info.notes.length ? ' (' + imuSource.info.notes.join('; ') + ')' : ''}`);
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 }, frameRate: { ideal: 30 } } });
  } catch (e) {
    return log(`камера недоступна: ${String(e)}`);
  }
  video.srcObject = stream;
  await video.play();
  const st = stream.getVideoTracks()[0]?.getSettings();
  camInfo = { w: video.videoWidth, h: video.videoHeight, fps: st?.frameRate ?? null };
  H = Math.round((W * video.videoHeight) / video.videoWidth / 2) * 2;
  const grab = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), { width: W, height: H });
  grabCtx = grab.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'tracking-lab' });
  worker.onmessage = (ev: MessageEvent<FromWorker>) => onReply(ev.data);
  worker.onerror = (ev) => {
    noteError(`worker: ${ev.message}`);
    log(`ошибка воркера: ${ev.message}`);
  };
  const cfg: StartMsg = {
    type: 'start',
    cfg: {
      markerId,
      markerSizeM: markerCm / 100,
      imu: useImu && !!imuSource && imuSource.info.api !== 'none',
      screenAngleDeg: screen.orientation?.angle ?? 0,
      loopClosure: variant === 'after',
      bridgeMs: useImu ? 600 : 0,
      // ?outdoor=1: street mode (floor holds the scale; docs/outdoor.md).
      outdoor: qs.get('outdoor') === '1',
      // Markerless start test: the map starts from the floor; the marker lying there only checks it.
      ...(isFloorTest(test.id) ? { markerless: true, floorOnly: true, floorMarkerScale: false } : {}),
      // Room geometry without the marker: floor start; a marker, if one is seen, gives the scale.
      ...(test.id === 'room-markerless' ? { markerless: true } : {}),
    },
    hfovDeg: hfovStr ? parseFloat(hfovStr) : null,
    focalTimeoutMs: 8000,
    detectEvery: 2,
    recordGray: $<HTMLInputElement>('recFrames').checked,
    adaptive: variant === 'after' ? { targetFps: profile.targetFps, startLevel: profile.startLevel } : null,
    ba: coreChoice === 'ts' ? 'ts' : 'wasm',
    vision: coreChoice === 'wasm' ? 'wasm' : 'ts',
  };
  post(cfg);
  recorder = cfg.recordGray ? new Recorder(Math.floor(REC_BYTES / (W * H))) : null;
  recStart = cfg;
  recFullSaid = false;
  imuBySeq.clear();
  running = true;
  t0 = performance.now();
  watch = new MarkerWatch(markerId, t0);
  $('setup').style.display = 'none';
  $('cam').style.display = 'block';
  if (test.seconds) stopTimer = window.setTimeout(stop, test.seconds * 1000);
  lastReport = null;
  pageErrors.length = 0;
  checkpointTimer = window.setInterval(() => {
    try {
      const r = report();
      savePending({ ...r, incomplete: true, timeline: r.timeline.slice(-3000) });
    } catch (e) {
      noteError(`checkpoint: ${String(e)}`);
    }
  }, 5000);
  log(`тест «${test.label}», вариант ${variant}, профиль ${profile.label}, ${W}×${H}`);
  scheduleNext();
}

function post(m: ToWorker, transfer: Transferable[] = []): void {
  worker?.postMessage(m, transfer);
}

function scheduleNext(): void {
  if (!running) return;
  const v = video as HTMLVideoElement & { requestVideoFrameCallback?: (cb: (now: number, meta: { captureTime?: number }) => void) => number };
  if (v.requestVideoFrameCallback)
    v.requestVideoFrameCallback((now, meta) => {
      clockLog.frames++;
      if (meta?.captureTime !== undefined) {
        clockLog.withCaptureTime++;
        if (clockLog.presentMinusCapture.length < 5000) clockLog.presentMinusCapture.push(now - meta.captureTime);
      }
      step(meta?.captureTime ?? now);
    });
  else requestAnimationFrame(() => step(performance.now()));
}

/**
 * How a camera frame becomes pixels for the worker.
 * 'bitmap' (default where supported): createImageBitmap scales the video frame to W×H first (on the GPU
 * where the browser can) and the small bitmap goes to the worker, which reads it; the main thread does
 * not block on the readback. 'canvas': drawImage + getImageData of the full video on the main thread
 * (the 2026-12-18 phone runs: 80–110 ms per frame on A51 / Note 13 Pro). ?grab=canvas forces the old path.
 */
let grabMode: 'bitmap' | 'canvas' = 'canvas';
const readMs: number[] = [];
let lastPostedT = -Infinity;

function pickGrabMode(): 'bitmap' | 'canvas' {
  if (qs.get('grab') === 'canvas') return 'canvas';
  return typeof createImageBitmap === 'function' && typeof OffscreenCanvas !== 'undefined' ? 'bitmap' : 'canvas';
}

function sendFrame(t: number, buf: ArrayBuffer, bitmap: ImageBitmap | null): void {
  if (!running || t <= lastPostedT) {
    bitmap?.close();
    inFlight = Math.max(0, inFlight - 1);
    return;
  }
  lastPostedT = t;
  sent++;
  const imu = pendingImu;
  pendingImu = [];
  sentTimes.set(++seq, t);
  const recording = !!recorder && !recorder.full;
  if (recording) imuBySeq.set(seq, imu);
  const transfer: Transferable[] = [buf];
  if (bitmap) transfer.push(bitmap);
  post({ type: 'frame', seq, tMs: t, width: W, height: H, buffer: buf, imu, ...(recording ? {} : { noGray: true }), ...(bitmap ? { bitmap } : {}) }, transfer);
}

function step(tCapture: number): void {
  if (!running || !grabCtx) return;
  const now = performance.now();
  const t = tCapture > 0 && tCapture <= now + 1 ? tCapture : now;
  if (inFlight >= MAX_IN_FLIGHT) dropped++;
  else if (grabMode === 'bitmap') {
    const tg = performance.now();
    inFlight++;
    const buf = spares.pop() ?? new ArrayBuffer(0);
    createImageBitmap(video, { resizeWidth: W, resizeHeight: H, resizeQuality: 'low' }).then(
      (bmp) => {
        if (grabMs.length < 20_000) grabMs.push(+(performance.now() - tg).toFixed(1));
        sendFrame(t, buf, bmp);
      },
      (e: unknown) => {
        inFlight = Math.max(0, inFlight - 1);
        grabMode = 'canvas';
        noteError(`createImageBitmap: ${String(e)}`);
        log(`быстрое копирование кадра не сработало (${String(e)}), обычное`);
      },
    );
  } else {
    const tg = performance.now();
    grabCtx.drawImage(video, 0, 0, W, H);
    const img = grabCtx.getImageData(0, 0, W, H);
    let buf = img.data.buffer as ArrayBuffer;
    const spare = spares.pop();
    if (spare && spare.byteLength === buf.byteLength) {
      new Uint8ClampedArray(spare).set(img.data);
      buf = spare;
    }
    if (grabMs.length < 20_000) grabMs.push(+(performance.now() - tg).toFixed(1));
    inFlight++;
    sendFrame(t, buf, null);
  }
  scheduleNext();
}

// Room capture (AR Map Studio): the last map draft is kept in this browser only (localStorage) and can be downloaded;
// it holds map points with descriptors, no camera images. «Релокализация» then works after a reload too.
const DRAFT_KEY = 'armap-lab-draft';

function useDraft(d: MapDraftV1, from: string): void {
  savedMap = priorFromDraft(d).map((l) => ({ X: l.X as [number, number, number], desc: l.desc }));
  log(`карта ${from}: ${savedMap.length} точек; «Релокализация» ищет себя по ней`);
}

function restoreDraft(): void {
  try {
    const t = localStorage.getItem(DRAFT_KEY);
    if (t) useDraft(JSON.parse(t) as MapDraftV1, 'из прошлой съёмки (этот браузер)');
  } catch (e) {
    log(`сохранённая карта не читается: ${e instanceof Error ? e.message : e}`);
  }
}

function onReply(r: FromWorker): void {
  if (r.type === 'draft') {
    if (!r.draft) return log(`черновик карты пока не из чего делать: ${r.error ?? ''} (снимите комнату дольше, начиная у метки)`);
    const text = JSON.stringify(r.draft);
    try {
      localStorage.setItem(DRAFT_KEY, text);
    } catch {
      log('браузер не дал сохранить карту у себя, только файл');
    }
    useDraft(r.draft, 'сохранена');
    const f = r.stats?.filtered;
    log(`черновик карты: ${r.draft.landmarks.length} точек (${(text.length / 1024).toFixed(0)} КБ, без фото)` + (f ? `; отброшено: мало наблюдений ${f.fewObservations}, неточные ${f.sigmaTooLarge + f.sigmaUnknown}, без метки ${f.notAnchored}` : ''));
    download(`armap-map-${r.draft.mapId}.json`, text);
    return;
  }
  if (r.type === 'snapshot') {
    savedMap = r.landmarks;
    log(`карта запомнена: ${r.landmarks.length} точек (≈${((r.landmarks.length * 56) / 1024).toFixed(0)} КБ: позиция + дескриптор)`);
    return;
  }
  if (r.type === 'coverage') {
    if (!r.coverage) return log('скан: карты ещё нет');
    const said = { 'turn-left': 'повернитесь влево', 'turn-right': 'повернитесь вправо', 'step-back': 'отойдите назад', 'step-closer': 'подойдите ближе', 'keep-looking': 'смотрите сюда ещё', done: 'готово, комната снята со всех сторон' } as const;
    const h = r.hint ? said[r.hint.kind] + (r.hint.turnDeg ? ` (${Math.abs(r.hint.turnDeg).toFixed(0)}°)` : '') : 'нет позы';
    scanChecks.push({ t: Math.round((last?.out.tMs ?? t0) - t0), score: +r.coverage.score.toFixed(2), hint: r.hint?.kind ?? null });
    log(`скан: покрыто ${(r.coverage.score * 100).toFixed(0)}%, ${h}`);
    return;
  }
  if (r.type === 'geometry') {
    if (!r.geometry) return log('комната: карты ещё нет');
    const summary = summarizeRoom(r.geometry, r.ms);
    roomScans.push({ t: Math.round((last?.out.tMs ?? t0) - t0), summary });
    log(roomLine(summary));
    drawPlan(r.geometry);
    return;
  }
  inFlight = Math.max(0, inFlight - 1);
  if (r.buffer && spares.length < MAX_IN_FLIGHT) spares.push(r.buffer);
  if (r.type === 'error') {
    noteError(`worker reply: ${r.message}`);
    if (grabMode === 'bitmap' && r.message.startsWith('bitmap read failed')) {
      grabMode = 'canvas';
      return log(`воркер не прочитал кадр (${r.message}), переключаюсь на обычное копирование`);
    }
    return log(`ошибка: ${r.message}`);
  }
  if (r.readMs !== undefined && readMs.length < 20_000) readMs.push(r.readMs);
  const now = performance.now();
  const o = r.out;
  const tCap = sentTimes.get(r.seq) ?? o.tMs;
  sentTimes.delete(r.seq);
  if (!intrinsics && r.intrinsics !== 'calibrating') {
    intrinsics = { hfovDeg: hfovDeg(r.K), source: r.intrinsics };
    log(`угол обзора ${intrinsics.hfovDeg.toFixed(1)}° (${r.intrinsics})`);
  }
  const mem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  if (mem) heapMaxMB = Math.max(heapMaxMB, mem.usedJSHeapSize / 2 ** 20);
  landmarksMax = Math.max(landmarksMax, o.stats.landmarks);
  if (samples.length < 20_000)
    samples.push({ t: Math.round(o.tMs - t0), workerMs: +r.workerMs.toFixed(1), latencyMs: +(now - tCap).toFixed(1), state: o.state, source: o.source, landmarks: o.stats.landmarks, level: r.perf?.level ?? null, vio: o.imu.vio });
  if (r.ba.impl !== baImpl) {
    baImpl = r.ba.impl;
    log(`локальный BA: ${baImpl === 'wasm' ? 'C++/WASM' : 'TypeScript'}`);
  }
  if (r.ba.ms !== null && baMs.length < 20_000) baMs.push(+r.ba.ms.toFixed(2));
  if (r.vision.impl !== visionImpl) {
    visionImpl = r.vision.impl;
    log(`KLT, PnP, детектор: ${visionImpl === 'wasm' ? 'C++/WASM' : 'TypeScript'}`);
  }
  if (stageMs.total.length < 20_000 && o.state !== 'initializing') {
    stageMs.klt.push(+o.timings.kltMs.toFixed(2));
    stageMs.pose.push(+o.timings.poseMs.toFixed(2));
    stageMs.map.push(+o.timings.mapMs.toFixed(2));
    stageMs.total.push(+o.timings.totalMs.toFixed(2));
  }
  for (const e of o.events) eventCounts[e] = (eventCounts[e] ?? 0) + 1;
  if (o.events.length) log(o.events.join(', '));
  noteStart(o);
  if (o.drift) drift.push({ t: Math.round(o.tMs - t0), ...pick(o.drift, ['driftM', 'driftDeg', 'pathM', 'gapMs', 'accepted']) });
  if (o.loop) loops.push({ t: Math.round(o.tMs - t0), ...o.loop });
  // Loss → recovery (time without a published pose).
  const posed = !!o.pose && o.state !== 'initializing';
  if (!posed && o.state === 'lost' && lostAt === null && samples.some((s) => s.state === 'tracking')) lostAt = o.tMs;
  if (posed && lostAt !== null) {
    recoveries.push({ lostAt: Math.round(lostAt - t0), recoveredAt: Math.round(o.tMs - t0), ms: Math.round(o.tMs - lostAt), how: o.source ?? '' });
    lostAt = null;
  }
  if (relocStart !== null && posed) {
    relocTimes.push(Math.round(o.tMs - relocStart));
    log(`релокализация за ${((o.tMs - relocStart) / 1000).toFixed(2)} с`);
    relocStart = null;
  }
  watch?.add(o.tMs, r.seen);
  if (recorder && r.gray) {
    if (recorder.addFrame(o.tMs, r.gray)) {
      recorder.frameImu.push(imuBySeq.get(r.seq) ?? []);
      recorder.levels.push(r.perf?.level ?? null);
    }
    if (recorder.full && !recFullSaid) {
      recFullSaid = true;
      log(`запись заполнена: ${recorder.frames.length} кадров; тест продолжается без записи`);
    }
  }
  imuBySeq.delete(r.seq);
  if (posed) everPosed = true;
  last = { out: o, K: r.K };
  draw(r.perf);
}

function pick<T extends object, K extends keyof T>(o: T, ks: K[]): Pick<T, K> {
  const r = {} as Pick<T, K>;
  for (const k of ks) r[k] = o[k];
  return r;
}

const pct = (xs: number[], p: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]!;
};

function summary() {
  const dur = samples.length ? (samples[samples.length - 1]!.t - samples[0]!.t) / 1000 : 0;
  const wm = samples.map((s) => s.workerMs);
  const lat = samples.map((s) => s.latencyMs);
  const posed = samples.filter((s) => s.state === 'tracking' || s.state === 'limited').length;
  return {
    seconds: +dur.toFixed(1),
    frames: samples.length,
    fps: dur > 0 ? +(samples.length / dur).toFixed(1) : null,
    dropped,
    droppedShare: sent + dropped ? +(dropped / (sent + dropped)).toFixed(3) : 0,
    grabMsP50: pct(grabMs, 50),
    grabMsP95: pct(grabMs, 95),
    grab: { mode: grabMode, mainMsP50: pct(grabMs, 50), mainMsP95: pct(grabMs, 95), workerReadMsP50: readMs.length ? pct(readMs, 50) : null, workerReadMsP95: readMs.length ? pct(readMs, 95) : null },
    markers: watch?.summary() ?? null,
    workerMsP50: pct(wm, 50),
    workerMsP95: pct(wm, 95),
    latencyMsP50: pct(lat, 50),
    latencyMsP95: pct(lat, 95),
    heapMaxMB: heapMaxMB ? +heapMaxMB.toFixed(1) : null,
    landmarksMax,
    mapKBEst: +((landmarksMax * 216) / 1024).toFixed(0),
    coverage: samples.length ? +(posed / samples.length).toFixed(3) : 0,
    losses: recoveries.length + (lostAt !== null ? 1 : 0),
    recoveryMs: recoveries.map((r) => r.ms),
    relocalizationMs: relocTimes,
    driftAtReacquisition: drift,
    loops,
    marks,
    events: { ...eventCounts },
    compute: { requested: coreChoice, ba: baImpl, vision: visionImpl },
    trackerStagesMs: Object.fromEntries(Object.entries(stageMs).map(([k, v]) => [k, { p50: pct(v, 50), p95: pct(v, 95) }])),
    localBa: { impl: baImpl, requested: coreChoice === 'ts' ? 'ts' : 'wasm', runs: baMs.length, msP50: pct(baMs, 50), msP95: pct(baMs, 95), msMax: baMs.length ? Math.max(...baMs) : null },
    perfLevels: [...new Set(samples.map((s) => s.level).filter((x) => x !== null))],
    imu: last ? { ...last.out.imu, api: imuSource?.info.api ?? imuApi, measuredHz: +imuRate.hz.toFixed(0) } : null,
  };
}

const STATE_RU: Record<string, string> = { initializing: 'ожидание маркера', tracking: 'трекинг', limited: 'ограничен', lost: 'потерян' };

function draw(perf: { level: number; avgMs: number | null; budgetMs: number } | null): void {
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
  const sm = summary();
  const el = (performance.now() - t0) / 1000;
  const st = o.start;
  $('hud').textContent = [
    `${test.label} · ${variant} · ${el.toFixed(0)} с${test.seconds ? ` / ${test.seconds}` : ''}`,
    `${STATE_RU[o.state] ?? o.state}${o.source ? ' · ' + o.source : ''}${o.consistency === 'conflict' ? ' · КОНФЛИКТ' : ''} · ${o.markerVisible ? 'маркер в кадре' : `без маркера ${(o.sinceMarker.ms / 1000).toFixed(0)} с, ${o.sinceMarker.pathM.toFixed(2)} м`}`,
    `${sm.fps ?? '—'} кадр/с · обработка p50/p95 ${sm.workerMsP50.toFixed(0)}/${sm.workerMsP95.toFixed(0)} мс · задержка p50/p95 ${sm.latencyMsP50.toFixed(0)}/${sm.latencyMsP95.toFixed(0)} мс · копия кадра (${sm.grab.mode}) p95 ${f1(sm.grabMsP95)} мс · пропуски ${(sm.droppedShare * 100).toFixed(0)} % · BA ${sm.localBa.impl ?? '—'} ${sm.localBa.runs ? `p95 ${sm.localBa.msP95.toFixed(1)} мс` : ''}`,
    `карта ${o.stats.landmarks} т. (≈${((o.stats.landmarks * 216) / 1024).toFixed(0)} КБ) · память ${sm.heapMaxMB ?? '—'} МБ${perf ? ` · уровень ${perf.level}/${PERF_LEVELS.length - 1} (${perf.avgMs?.toFixed(0) ?? '—'} из ${perf.budgetMs.toFixed(0)} мс)` : ''}`,
    `IMU ${imuSource?.info.api ?? 'выкл'} ${imuRate.hz.toFixed(0)} Гц · VIO ${o.imu.vio}${o.imu.offsetMs !== null ? ` · сдвиг ${o.imu.offsetMs.toFixed(0)} мс` : ''}`,
    `потери ${sm.losses}${sm.recoveryMs.length ? `, восстановление ${(pct(sm.recoveryMs, 50) / 1000).toFixed(2)} с (медиана)` : ''} · петли ${loops.filter((l) => l.accepted).length}/${loops.length} · дрейф: ${drift.filter((d) => d.accepted).map((d) => (d.driftM * 100).toFixed(1) + ' см').join(', ') || '—'}`,
    st?.mode === 'floor'
      ? `старт по полу: ${st.phase === 'ready' ? 'ГОТОВО' : st.phase === 'measuring' ? 'измеряю масштаб' : 'ищу пол'}${st.scaleSigma !== null ? ` · масштаб ±${(st.scaleSigma * 100).toFixed(1)} %` : ''}${st.markerCheck ? ` · метка: масштаб ${((st.markerCheck.scale - 1) * 100).toFixed(1)} %` : ''}`
      : '',
    relocTimes.length ? `релокализация: ${relocTimes.map((x) => (x / 1000).toFixed(2) + ' с').join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  // Until the first pose, say why nothing starts (no marker / another id / too small); then the test's own hints.
  // Markerless start: the tracker's own hint until the map is ready.
  const floorHint = st?.mode === 'floor' ? (st.phase === 'ready' ? null : st.hint ? START_HINT_RU[st.hint] : 'ищу пол…') : null;
  const markerHint = floorHint ?? (watch && st?.mode !== 'floor' ? markerHintRu(watch.hint(o.tMs, everPosed), watch.markerId, markerCm) : null);
  const hint = markerHint ?? [...test.hints].reverse().find((h) => el >= h.at)?.text;
  const hEl = $('hint');
  hEl.style.display = hint ? 'block' : 'none';
  hEl.textContent = hint ?? '';
}

const roomScans: { t: number; summary: RoomSummary }[] = [];
const scanChecks: { t: number; score: number; hint: string | null }[] = [];
let geoId = 0;

/** Top view of the room geometry, map x right, map −z up (as the phone looks from the marker). */
function drawPlan(g: RoomGeometry): void {
  const c = $<HTMLCanvasElement>('plan');
  c.style.display = 'block';
  const px = c.clientWidth * devicePixelRatio;
  c.width = px;
  c.height = px;
  const k = c.getContext('2d')!;
  k.clearRect(0, 0, px, px);
  const gr = g.grid;
  if (!gr) return;
  const span = Math.max(gr.cols, gr.rows) * gr.cellM;
  const s = px / span;
  const X = (x: number) => (x - gr.x0) * s;
  const Y = (z: number) => px - (z - gr.z0) * s;
  for (let r = 0; r < gr.rows; r++)
    for (let q = 0; q < gr.cols; q++) {
      const v = gr.cells[r * gr.cols + q];
      if (v !== FREE && v !== OBSTACLE) continue;
      k.fillStyle = v === FREE ? 'rgba(34,197,94,.55)' : 'rgba(239,68,68,.85)';
      k.fillRect(X(gr.x0 + q * gr.cellM), Y(gr.z0 + (r + 1) * gr.cellM), gr.cellM * s + 0.5, gr.cellM * s + 0.5);
    }
  k.strokeStyle = '#fff';
  k.lineWidth = 2 * devicePixelRatio;
  for (const w of g.walls) {
    k.beginPath();
    k.moveTo(X(w.from[0]), Y(w.from[1]));
    k.lineTo(X(w.to[0]), Y(w.to[1]));
    k.stroke();
  }
  // Marker (origin) and the phone.
  k.fillStyle = '#60a5fa';
  k.fillRect(X(0) - 3 * devicePixelRatio, Y(0) - 3 * devicePixelRatio, 6 * devicePixelRatio, 6 * devicePixelRatio);
  const p = last?.out.pose?.t;
  if (p) {
    k.fillStyle = '#facc15';
    k.beginPath();
    k.arc(X(p[0]), Y(p[2]), 4 * devicePixelRatio, 0, 2 * Math.PI);
    k.fill();
  }
}

// ------------------------------------------------------------------ markerless start (#318)

const START_HINT_RU: Record<StartHint, string> = {
  'find-marker': 'наведите на метку',
  'point-at-floor': 'наведите телефон на пол',
  'move-sideways': 'водите телефоном влево-вправо на 20–30 см',
  'keep-moving': 'продолжайте водить телефоном',
  'low-texture': 'мало деталей: нужен пол с рисунком',
  'too-dark': 'темно: включите свет',
  'hold-steady': 'держите телефон ровнее',
  'no-motion-sensors': 'нет датчиков движения: разрешите их или откройте в другом браузере',
};

interface StartLog {
  firstMs: number | null;
  floorStartMs: number | null;
  readyMs: number | null;
  restarts: number;
  sigmaAtReady: number | null;
  scaleApplied: number | null;
  hints: Record<string, number>;
  /** Marker checks after ready (every 3rd frame): scale (metric per map unit), floor point. */
  checks: { t: number; scale: number; x: number; z: number; sidePx: number }[];
  /** Once a second: what the scale measurement sees (IMU time offset, motion, windows). */
  diag: { t: number; hint: string | null; offsetMs: number | null; from: string | null; exc: number | null; windows: number; scale: number | null; sigma: number | null }[];
}
const startLog: StartLog = { firstMs: null, floorStartMs: null, readyMs: null, restarts: 0, sigmaAtReady: null, scaleApplied: null, hints: {}, checks: [], diag: [] };
let startTick = 0;
let lastDiagMs = -Infinity;

function resetStartLog(): void {
  Object.assign(startLog, { firstMs: null, floorStartMs: null, readyMs: null, restarts: 0, sigmaAtReady: null, scaleApplied: null, hints: {}, checks: [], diag: [] });
  startTick = 0;
  lastDiagMs = -Infinity;
}

/**
 * Clocks of camera frames and motion samples (2026-12-20: the gyro/accel time sync never
 * succeeded on a phone, so the report says how the frame and sensor times relate).
 */
const clockLog = { frames: 0, withCaptureTime: 0, presentMinusCapture: [] as number[], imuAge: [] as number[] };

function resetClockLog(): void {
  Object.assign(clockLog, { frames: 0, withCaptureTime: 0, presentMinusCapture: [], imuAge: [] });
}

function clockSummary() {
  const med = (v: number[]) => (v.length ? +[...v].sort((a, b) => a - b)[v.length >> 1]!.toFixed(1) : null);
  const p = (v: number[], q: number) => (v.length ? +[...v].sort((a, b) => a - b)[Math.floor(q * (v.length - 1))]!.toFixed(1) : null);
  return {
    frames: clockLog.frames,
    /** Sensor timestamps moved into the page clock by this much (sensors.ts SensorClock); null = not needed. */
    imuShiftMs: imuSource?.info.clockShiftMs ?? null,
    captureTimeShare: clockLog.frames ? +(clockLog.withCaptureTime / clockLog.frames).toFixed(3) : null,
    presentMinusCaptureMsP50: med(clockLog.presentMinusCapture),
    imuAgeMsP10: p(clockLog.imuAge, 0.1),
    imuAgeMsP50: med(clockLog.imuAge),
    imuAgeMsP90: p(clockLog.imuAge, 0.9),
  };
}

function noteStart(o: LiteOutput): void {
  const st = o.start;
  if (!st || st.mode !== 'floor') return;
  startLog.firstMs ??= o.tMs;
  const rel = (t: number) => Math.round(t - t0);
  if (o.events.includes('floor-start') && startLog.floorStartMs === null) startLog.floorStartMs = rel(o.tMs);
  if (o.events.includes('floor-restart')) startLog.restarts++;
  if (st.hint) startLog.hints[st.hint] = (startLog.hints[st.hint] ?? 0) + 1;
  if (st.diag && o.tMs - lastDiagMs >= 1000 && startLog.diag.length < 600) {
    lastDiagMs = o.tMs;
    const d = st.diag;
    const r = (x: number | null, k: number) => (x === null ? null : +x.toFixed(k));
    startLog.diag.push({ t: rel(o.tMs), hint: st.hint, offsetMs: r(d.offsetMs, 0), from: d.offsetFrom, exc: r(d.excitation, 2), windows: d.windows, scale: r(d.scale, 3), sigma: r(st.scaleSigma, 3) });
  }
  if (st.phase === 'ready' && startLog.readyMs === null) {
    startLog.readyMs = rel(o.tMs);
    startLog.sigmaAtReady = st.scaleSigma;
    startLog.scaleApplied = st.scaleApplied;
    log(`готово: ${(startLog.readyMs / 1000).toFixed(1)} с, масштаб ×${st.scaleApplied.toFixed(3)} ± ${((st.scaleSigma ?? NaN) * 100).toFixed(1)} %`);
  }
  const m = st.markerCheck;
  if (st.phase === 'ready' && m && ++startTick % 3 === 0 && startLog.checks.length < 2000) {
    startLog.checks.push({ t: rel(o.tMs), scale: +m.scale.toFixed(4), x: +m.x.toFixed(4), z: +m.z.toFixed(4), sidePx: +m.sidePx.toFixed(0) });
  }
}

/** Marker check summary: scale error (median) and how far the marker's floor point wandered (max from the median point). */
function startSummary() {
  if (startLog.firstMs === null) return null;
  const c = startLog.checks.filter((x) => x.sidePx >= 25);
  const med = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1]!;
  let check = null;
  if (c.length >= 5) {
    const mx = med(c.map((x) => x.x));
    const mz = med(c.map((x) => x.z));
    check = { spanS: (c[c.length - 1]!.t - c[0]!.t) / 1000, frames: c.length, scaleErrPct: +((med(c.map((x) => x.scale)) - 1) * 100).toFixed(2), wanderMaxCm: +(Math.max(...c.map((x) => Math.hypot(x.x - mx, x.z - mz))) * 100).toFixed(1) };
  }
  return { readyS: startLog.readyMs === null ? null : startLog.readyMs / 1000, floorStartS: startLog.floorStartMs === null ? null : startLog.floorStartMs / 1000, restarts: startLog.restarts, sigmaAtReady: startLog.sigmaAtReady, scaleApplied: startLog.scaleApplied, hints: startLog.hints, check };
}

function report() {
  const sm = summary();
  const start = startSummary();
  return {
    format: 'ar-map/tracking-lab-report',
    version: VERSION,
    /** Site build the page came from (build-check.ts); 'dev' for local runs. */
    build: PAGE_BUILD,
    synthetic: false,
    createdAt: new Date().toISOString(),
    test: test.id,
    variant,
    profile: profile.id,
    device: caps,
    camera: camInfo,
    processing: { width: W, height: H },
    marker: { id: watch?.markerId ?? null, sizeCm: markerCm },
    intrinsics,
    summary: sm,
    start: start ? { summary: start, checks: startLog.checks, diag: startLog.diag } : null,
    clock: clockSummary(),
    ...(isFloorTest(test.id) && !running ? { floorResult: floorResult(test.id, start, sm, pageErrors.length) } : {}),
    scan: scanChecks.length ? scanChecks : null,
    room: roomScans.length ? { tape: $<HTMLInputElement>('roomTape').value.trim() || null, scans: roomScans } : null,
    errors: [...pageErrors],
    timeline: samples,
  };
}

// ------------------------------------------------------------------ upload

const KEY_STORE = 'ar-map-lab-upload-key';
const keyInput = $<HTMLInputElement>('uploadKey');
{
  // The password is typed once per phone (or set by a #key=… link, removed from the address right away).
  const m = /(?:^|[#&])key=([\w-]{8,128})/.exec(location.hash);
  if (m) {
    localStorage.setItem(KEY_STORE, m[1]!);
    history.replaceState(null, '', location.pathname + location.search);
  }
  keyInput.value = localStorage.getItem(KEY_STORE) ?? '';
}
const uploadState = (t: string): void => void ($('uploadState').textContent = t);
async function checkKey(): Promise<void> {
  const key = keyInput.value.trim().toLowerCase();
  if (!key) return uploadState('Пароля нет: отчёт нужно сохранить кнопкой и отправить самому.');
  const r = await fetch('/api/reports', { headers: { 'x-upload-key': key } }).catch(() => null);
  uploadState(r?.ok ? 'Пароль принят: отчёт отправится сам после «Стоп и итог».' : r?.status === 401 ? 'Пароль не подошёл.' : 'Сервер отчётов недоступен, отчёт можно сохранить кнопкой.');
}
keyInput.addEventListener('change', () => {
  localStorage.setItem(KEY_STORE, keyInput.value.trim().toLowerCase());
  void checkKey();
});
void checkKey().then(() => sendPending());

async function upload(rep: object): Promise<boolean> {
  const key = keyInput.value.trim().toLowerCase();
  if (!key) {
    uploadState('Пароля нет: отчёт не отправлен. Сохраните его кнопкой «Сохранить отчёт JSON».');
    return false;
  }
  let said: string;
  let ok = false;
  try {
    const r = await fetch('/api/reports', { method: 'POST', headers: { 'content-type': 'application/json', 'x-upload-key': key }, body: JSON.stringify(rep) });
    const b = (await r.json().catch(() => ({}))) as { id?: string; error?: string };
    ok = r.ok;
    said = r.ok ? `Отчёт отправлен (${b.id}).` : `Отчёт не отправлен: ${b.error ?? r.status}. Сохраните его кнопкой.`;
  } catch (e) {
    said = `Отчёт не отправлен: нет сети (${e instanceof Error ? e.message : String(e)}). Он отправится сам при следующем открытии страницы.`;
  }
  log(said);
  uploadState(said);
  return ok;
}

// A report that was not sent (no network, page closed or crashed mid-test) is kept in this browser and
// sent on the next visit. While a test runs, a partial report is saved every few seconds, so a test the
// browser killed still leaves a report (incomplete: true) with the errors the page saw.
const PENDING_KEY = 'armap-lab-pending-report';
const pageErrors: string[] = [];
const noteError = (m: string): void => {
  if (pageErrors.length < 30) pageErrors.push(`${Math.round(performance.now() - t0)} мс: ${m}`.slice(0, 300));
};
window.addEventListener('error', (e) => noteError(`${e.message} ${e.filename ?? ''}:${e.lineno ?? ''}`));
window.addEventListener('unhandledrejection', (e) => noteError(`promise: ${String((e as PromiseRejectionEvent).reason)}`));

function savePending(rep: object): void {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify(rep));
  } catch {
    /* storage full: the report stays only in memory */
  }
}

async function sendPending(): Promise<void> {
  const text = localStorage.getItem(PENDING_KEY);
  if (!text || !keyInput.value.trim()) return;
  try {
    if (await upload(JSON.parse(text))) {
      localStorage.removeItem(PENDING_KEY);
      log('отправлен отчёт прошлого теста, который тогда не ушёл');
    }
  } catch {
    localStorage.removeItem(PENDING_KEY);
  }
}

function download(name: string, text: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

function stop(): void {
  if (!running) return;
  running = false;
  if (stopTimer !== null) clearTimeout(stopTimer);
  stopTimer = null;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  worker?.terminate();
  worker = null;
  inFlight = 0;
  imuSource?.stop();
  imuSource = null;
  if (checkpointTimer !== null) clearInterval(checkpointTimer);
  checkpointTimer = null;
  $('cam').style.display = 'none';
  $('setup').style.display = 'block';
  // Build and send the report first: a failure in the summary line below must not lose it.
  try {
    lastReport = report();
  } catch (e) {
    noteError(`report: ${String(e)}`);
  }
  if (lastReport) {
    savePending(lastReport);
    const rep = lastReport;
    void upload(rep).then((ok) => ok && localStorage.removeItem(PENDING_KEY));
  }
  if (recorder?.frames.length) saveRecording();
  try {
    logSummary();
    if (lastReport?.floorResult) {
      const c = lastReport.start?.summary.check;
      log(lastReport.floorResult.message + (c ? ` Ошибка масштаба ${c.scaleErrPct} %, смещение до ${c.wanderMaxCm} см.` : ''));
    }
  } catch (e) {
    log(`итог не посчитан: ${String(e)}`);
  }
  $<HTMLButtonElement>('start').textContent = 'Начать тест заново';
  if (!document.getElementById('saveReport')) {
    const b = document.createElement('button');
    b.id = 'saveReport';
    b.textContent = 'Сохранить отчёт JSON';
    b.addEventListener('click', () => lastReport && download(`tracking-lab-${lastReport.profile}-${lastReport.test}-${lastReport.variant}-${lastReport.summary.compute.requested}-${Date.now()}.json`, JSON.stringify(lastReport)));
    $('start').after(b);
  }
}

function logSummary(): void {
  const sm = summary();
  log(
    `ИТОГ «${test.label}» (${variant}): ${sm.fps ?? '—'} кадр/с, обработка p50/p95 ${sm.workerMsP50.toFixed(0)}/${sm.workerMsP95.toFixed(0)} мс, задержка p50/p95 ${sm.latencyMsP50.toFixed(0)}/${sm.latencyMsP95.toFixed(0)} мс, ` +
      `вычисления ${coreLabel(sm.compute)}, этапы трекера p95: KLT ${f1(sm.trackerStagesMs.klt!.p95)}, PnP ${f1(sm.trackerStagesMs.pose!.p95)}, карта ${f1(sm.trackerStagesMs.map!.p95)}, всего ${f1(sm.trackerStagesMs.total!.p95)} мс, ` +
      `пропуски ${(sm.droppedShare * 100).toFixed(0)} %, локальный BA ${sm.localBa.impl ?? '—'} (${sm.localBa.runs} выз., p95 ${sm.localBa.runs ? sm.localBa.msP95.toFixed(1) : '—'} мс), память ${sm.heapMaxMB ?? '—'} МБ, карта ${sm.landmarksMax} т., потери ${sm.losses}, восстановление ${sm.recoveryMs.join(', ') || '—'} мс, ` +
      `релокализация ${sm.relocalizationMs.join(', ') || '—'} мс, петли ${loops.filter((l) => l.accepted).length}, дрейф ${drift.map((d) => (d.driftM * 100).toFixed(1)).join(', ') || '—'} см. Метка: ${markerLine(sm.markers)}.`,
  );
}
let lastReport: ReturnType<typeof report> | null = null;

/** Saves the grey-frame recording to the phone's downloads (VTREC1, recording.ts). Not uploaded. */
function saveRecording(): void {
  const rec = recorder;
  if (!rec || !rec.frames.length) return;
  const parts = rec.encode({
    createdAt: new Date().toISOString(),
    width: W,
    height: H,
    K: last ? { fx: last.K.fx, fy: last.K.fy, cx: last.K.cx, cy: last.K.cy, width: last.K.width, height: last.K.height } : null,
    intrinsicsSource: intrinsics?.source ?? 'calibrating',
    marker: { id: watch?.markerId ?? 0, sizeM: markerCm / 100 },
    orientation: screen.orientation?.type ?? 'unknown',
    userAgent: navigator.userAgent,
    start: { ...(recStart ?? {}) } as Record<string, unknown>,
  });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(parts as BlobPart[], { type: 'application/octet-stream' }));
  a.download = `armap-lab-${profile.id}-${test.id}-${new Date().toISOString().replace(/[:.]/g, '-')}.vtrec`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  log(`запись сохранена в «Загрузки»: ${rec.frames.length} кадров, ${(rec.bytes() / 2 ** 20).toFixed(0)} МБ. Она только на телефоне; пришлите файл, если хотите.`);
  recorder = null;
}

function markerLine(m: ReturnType<typeof summary>['markers']): string {
  if (!m || !m.detectorRuns) return 'не искалась';
  const ids = Object.entries(m.ids).map(([id, n]) => `№${id}: ${n}`).join(', ');
  return m.anyMarker ? `видна на ${m.configured} из ${m.detectorRuns} кадров (${ids})` : `ни одной метки за ${m.detectorRuns} кадров`;
}
const f1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : '—');
const coreLabel = (c: { ba: string | null; vision: string | null }) => `BA ${c.ba === 'wasm' ? 'C++/WASM' : c.ba ? 'TS' : '—'}, KLT/PnP/детектор ${c.vision === 'wasm' ? 'C++/WASM' : c.vision ? 'TS' : '—'}`;

$('start').addEventListener('click', () => void start());
$('stop').addEventListener('click', stop);
$('report').addEventListener('click', () => download(`tracking-lab-${profile.id}-${test.id}-${variant}-${Date.now()}.json`, JSON.stringify(report())));
$('mark').addEventListener('click', () => {
  if (!last) return;
  const o = last.out;
  marks.push({ t: Math.round(o.tMs - t0), pose: o.pose ? { t: o.pose.t.map((x) => +x.toFixed(4)), q: o.pose.q.map((x) => +x.toFixed(5)) } : null, sinceMarker: o.sinceMarker, state: o.state });
  log(`метка ${marks.length}: ${o.pose ? o.pose.t.map((x) => x.toFixed(3)).join(', ') + ' м' : 'нет позы'}`);
});
$('saveMap').addEventListener('click', () => post({ type: 'snapshot' }));
$('draft').addEventListener('click', () => {
  const stamp = new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14);
  post({ type: 'draft', id: ++geoId, spaceId: 'lab', mapId: `room-${stamp}`, frameId: `frame-${stamp}` });
});
$('openMap').addEventListener('click', () => ($('mapFile') as HTMLInputElement).click());
$('mapFile').addEventListener('change', async (ev) => {
  const file = (ev.target as HTMLInputElement).files?.[0];
  if (!file) return;
  try {
    useDraft(JSON.parse(await file.text()) as MapDraftV1, `из файла ${file.name}`);
  } catch (e) {
    log(`карта не читается: ${e instanceof Error ? e.message : e}`);
  }
});
restoreDraft();
$('room').addEventListener('click', () => post({ type: 'geometry', id: ++geoId, floorY: 0 }));
$('scan').addEventListener('click', () => post({ type: 'coverage', id: ++geoId }));
$('reloc').addEventListener('click', () => {
  if (!savedMap?.length) return log('сначала «Запомнить карту»');
  post({ type: 'prior', landmarks: savedMap });
  relocStart = last?.out.tMs ?? performance.now();
  log('карта загружена, наведите на ту же область');
});
window.addEventListener('resize', () => last && draw(null));
