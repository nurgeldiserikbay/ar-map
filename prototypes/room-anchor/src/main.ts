/**
 * WebXR + three.js glue for the P0-02 prototype. All decisions and records are
 * made in RoomController (unit-tested); this file only wires the XR frame loop,
 * the DOM overlay and rendering.
 *
 * Target: Chrome on ARCore-certified Android phones. iOS Safari has no WebXR;
 * the page reports that instead of failing silently.
 */
import {
  AxesHelper,
  ConeGeometry,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type Object3D,
  PerspectiveCamera,
  RingGeometry,
  Scene,
  SphereGeometry,
  WebGLRenderer,
} from 'three';
import type { Lighting } from '../../../bench/src/schema.ts';
import {
  OPTIONAL_FEATURES,
  REQUIRED_FEATURES,
  probeCapabilities,
  recordSessionFeatures,
  type CapabilityReport,
} from './capabilities.ts';
import { RoomController, type Result } from './controller.ts';
import type { Vec3 } from '../../marker-core/src/math.ts';
import { FrameTimer } from './measure.ts';
import { CameraReader } from './camera.ts';
import { markerSvg } from '../../marker-core/src/detector.ts';
import { intrinsicsFromProjection } from '../../marker-core/src/pose.ts';
import type { Pose } from '../../marker-core/src/math.ts';
import { DetectorClient, createDetectorWorker } from '../../marker-core/src/client.ts';
import type { DetectReply } from '../../marker-core/src/protocol.ts';
import { MultiMarkerTracker, type MarkerSpec } from '../../marker-core/src/tracker.ts';
import { activeBindings } from '../../marker-core/src/bindings.ts';
import { SURFACES, type Surface } from '../../marker-core/src/surface.ts';
import { percentile } from '../../../bench/src/stats.ts';
import { Recorder, isoNow, makeRunRecord, newId } from './recorder.ts';
import { MemoryKV, RELOC_METHODS, RoomStore, exportRoom, isValidId, type KV, type RelocMethod } from './store.ts';

const APP_VERSION = '0.2.0';
/** A hit older than this is not used for a measurement (the user may have moved). */
const MAX_HIT_AGE_MS = 250;
/** Marker detection rate while searching, ms between camera reads. */
const MARKER_PERIOD_MS = 150;
/** Slower rate while only watching bound markers for displacement. */
const WATCH_PERIOD_MS = 600;
/** After the first marker converges, wait this long for others before relocalizing by one marker only. */
const MULTI_MARKER_WAIT_MS = 2000;
/** A converged marker estimate older than this is not attached. */
const MAX_MARKER_AGE_MS = 1000;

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
    log('localStorage unavailable: data will be lost on reload');
    return new MemoryKV();
  }
}

const logEl = $<HTMLPreElement>('log');
function log(msg: string): void {
  logEl.textContent = `${new Date().toLocaleTimeString()} ${msg}\n${logEl.textContent ?? ''}`.slice(0, 20_000);
}

const kv = storage();
const store = new RoomStore(kv);
const recorder = new Recorder(kv);
const runId = newId('run-');
let caps: CapabilityReport | null = null;
let controller: RoomController | null = null;
let runRecorded = false;

// ---- rendering
const renderer = new WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
renderer.domElement.style.display = 'none';
document.body.appendChild(renderer.domElement);

const scene = new Scene();
const camera = new PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.01, 50);
scene.add(new HemisphereLight(0xffffff, 0x444444, 2));

const reticle = new Mesh(
  new RingGeometry(0.03, 0.04, 32).rotateX(-Math.PI / 2),
  new MeshBasicMaterial({ color: 0xffffff }),
);
reticle.matrixAutoUpdate = false;
reticle.visible = false;
scene.add(reticle);

const markMeshes = {
  R1: new Mesh(new SphereGeometry(0.02), new MeshBasicMaterial({ color: 0xff4444 })),
  R2: new Mesh(new SphereGeometry(0.02), new MeshBasicMaterial({ color: 0x44aaff })),
};
for (const m of Object.values(markMeshes)) {
  m.visible = false;
  scene.add(m);
}

/** Anchor marker: a thin cone whose tip touches the anchor point, plus an axis showing room +X. */
function makeAnchorMesh(): Object3D {
  const g = new Group();
  const cone = new Mesh(new ConeGeometry(0.03, 0.15, 16), new MeshStandardMaterial({ color: 0x22c55e }));
  cone.rotation.x = Math.PI; // tip down
  cone.position.y = 0.075;
  g.add(cone);
  g.add(new AxesHelper(0.1));
  return g;
}
const anchorMeshes = new Map<string, Object3D>();

// ---- XR state
let session: XRSession | null = null;
let hitSource: XRHitTestSource | null = null;
let lastHit: { p: Vec3; t: number; result: XRHitTestResult } | null = null;
const xrAnchors: { R1?: XRAnchor; R2?: XRAnchor } = {};
let trackingOk = false;
let sessionStartReported = false;
const frameTimer = new FrameTimer(5000);

// ---- marker state
let glBinding: XRWebGLBinding | null = null;
let cameraReader: CameraReader | null = null;
let detClient: DetectorClient | null = null;
const tracker = new MultiMarkerTracker(10);
let lastMarkerRead = 0;
/** null = unknown; true = image rows must be flipped to read top → bottom. */
let flipCamera: boolean | null = null;
let triesInOrientation = 0;
let firstConvergedAt: number | null = null;
let markerStats = { reads: 0, detections: 0, lastDetectMs: 0 };
/** Per perf window: main-thread ms to get a camera image to the worker, and worker detect ms. */
let readMs: number[] = [];
let detectMs: number[] = [];

const method = (): RelocMethod => $<HTMLSelectElement>('method').value as RelocMethod;
const markerId = () => parseInt($<HTMLInputElement>('markerId').value, 10);
const markerSizeM = () => parseFloat($<HTMLInputElement>('markerCm').value) / 100;
const surface = (): Surface => {
  const v = $<HTMLSelectElement>('surface').value as Surface;
  return SURFACES.includes(v) ? v : 'floor';
};
const readback = (): 'xr-async' | 'xr-sync' => ($<HTMLSelectElement>('readback').value === 'sync' ? 'xr-sync' : 'xr-async');
const attachArmed = () => $<HTMLButtonElement>('attachMarker').dataset['armed'] === '1';

/** Size and surface for a detected id: the bound one, or the one typed in the UI for the id being attached/created. */
function specFor(id: number): MarkerSpec | null {
  if (id === markerId() && (attachArmed() || !controller?.hasRoom)) return { sizeM: markerSizeM(), surface: surface() };
  const b = controller?.room?.markers.find((m) => m.markerId === id && m.status !== 'retired');
  return b ? { sizeM: b.sizeM, surface: b.surface } : null;
}

interface ReadMeta {
  sessionFromView: Pose;
  projection: Float32Array;
}

function poseOf(t: XRRigidTransform): Pose {
  return { t: [t.position.x, t.position.y, t.position.z], q: [t.orientation.x, t.orientation.y, t.orientation.z, t.orientation.w] };
}

function dispatch(width: number, height: number, buffer: ArrayBuffer, meta: ReadMeta): void {
  if (!detClient) return;
  const flip = flipCamera ?? triesInOrientation % 40 < 20;
  const p = detClient.detectRgba(width, height, buffer, flip);
  p?.then((r) => onDetections(r, meta, flip)).catch((e: unknown) => log(`detector: ${String(e)}`));
}

function onDetections(r: DetectReply, meta: ReadMeta, flip: boolean): void {
  markerStats.lastDetectMs = r.detectMs;
  detectMs.push(r.detectMs);
  if (r.error) {
    log(`detector: ${r.error}`);
    return;
  }
  const known = r.detections.filter((d) => specFor(d.id));
  if (!known.length) {
    if (flipCamera === null) triesInOrientation++;
    return;
  }
  if (flipCamera === null) {
    flipCamera = flip;
    log(`camera image orientation locked: ${flip ? 'flipped' : 'as read'}`);
  }
  markerStats.detections++;
  const K = intrinsicsFromProjection(meta.projection, r.width, r.height);
  const frameObs = tracker.push(known, meta.sessionFromView, K, specFor, performance.now());
  if (controller?.frame && frameObs.length) {
    const res = controller.checkMarkers(frameObs);
    if (res) show(res);
  }
}

/**
 * Camera → worker. Async path: collect the read started in an earlier frame
 * (if the GPU is done) and start a new one; the main thread never waits for
 * the GPU. Sync path kept for A/B measurements (perf record cameraPath).
 */
function scanMarker(frame: XRFrame, ref: XRReferenceSpace, now: number, periodMs: number): void {
  if (!glBinding || !cameraReader || !detClient) return;
  const mode = readback();
  if (mode === 'xr-async') {
    const t0 = performance.now();
    const got = cameraReader.poll<ReadMeta>((bytes) => new Uint8Array(detClient!.takeBuffer(bytes)));
    if (got) {
      readMs.push(performance.now() - t0);
      dispatch(got.width, got.height, got.rgba.buffer as ArrayBuffer, got.meta);
    }
  }
  if (now - lastMarkerRead < periodMs || detClient.busy || cameraReader.readPending) return;
  const viewerPose = frame.getViewerPose(ref);
  const view = viewerPose?.views[0];
  if (!view || viewerPose.emulatedPosition) return;
  lastMarkerRead = now;
  const meta: ReadMeta = { sessionFromView: poseOf(view.transform), projection: new Float32Array(view.projectionMatrix) };
  const t0 = performance.now();
  try {
    if (mode === 'xr-async') {
      if (cameraReader.request(glBinding, view, meta, now)) markerStats.reads++;
    } else {
      const img = cameraReader.read(glBinding, view);
      if (img) {
        const buf = detClient.takeBuffer(img.rgba.length);
        new Uint8Array(buf).set(img.rgba);
        markerStats.reads++;
        readMs.push(performance.now() - t0);
        dispatch(img.width, img.height, buf, meta);
      }
    }
  } finally {
    renderer.resetState();
  }
}
let lastStatus = '';

const statusEl = $<HTMLDivElement>('status');

function show(r: Result): void {
  log(`${r.ok ? '✓' : '✗'} ${r.message}`);
  statusEl.dataset['last'] = `${r.ok ? '✓' : '✗'} ${r.message}`;
}

function currentHit(): Vec3 | null {
  if (!lastHit || performance.now() - lastHit.t > MAX_HIT_AGE_MS) {
    show({ ok: false, message: 'no fresh floor hit under the crosshair: move the phone slowly' });
    return null;
  }
  return lastHit.p;
}

async function anchorFromHit(mark: 'R1' | 'R2'): Promise<void> {
  // Optional: let ARCore keep the mark updated as its map is refined.
  const res = lastHit?.result as (XRHitTestResult & { createAnchor?: () => Promise<XRAnchor> }) | undefined;
  if (!res?.createAnchor) return;
  try {
    xrAnchors[mark]?.delete();
    xrAnchors[mark] = await res.createAnchor();
  } catch (e) {
    log(`XRAnchor for ${mark} unavailable: ${String(e)}`);
  }
}

function updateStatus(): void {
  if (!controller) return;
  const c = controller;
  const parts = [
    `tracking: ${trackingOk ? 'ok' : 'limited'} · room: ${c.hasRoom ? c.roomId : 'new'} · frame: ${c.frame ? 'yes' : 'no'}`,
    `marks: ${c.marks.R1 ? 'R1 ' : ''}${c.marks.R2 ? 'R2' : ''} · anchors: ${c.room?.anchors.length ?? 0} · records: ${recorder.count()}`,
    c.currentAttempt && !c.currentAttempt.done ? `relocalizing (${c.currentAttempt.sessionKind})…` : '',
    c.loopInProgress ? 'loop in progress' : '',
    method() === 'marker-aruco' || markerStats.reads
      ? `marker (${readback()}): reads ${markerStats.reads}, seen ${markerStats.detections}, detect ${markerStats.lastDetectMs.toFixed(0)} ms, dropped ${detClient?.stats.dropped ?? 0} · bound ${activeBindings(c.room?.markers ?? []).length}${tracker.lastError ? ` · ${tracker.lastError}` : ''}`
      : '',
    statusEl.dataset['last'] ?? '',
  ].filter(Boolean);
  const text = parts.join('\n');
  if (text !== lastStatus) {
    statusEl.textContent = text;
    lastStatus = text;
  }
}

function onXRFrame(_time: number, frame?: XRFrame): void {
  if (!frame || !controller) {
    renderer.render(scene, camera);
    return;
  }
  const ref = renderer.xr.getReferenceSpace();
  if (!ref) return;
  const now = performance.now();

  const viewer = frame.getViewerPose(ref);
  trackingOk = !!viewer && !viewer.emulatedPosition;
  if (viewer && trackingOk) {
    const p = viewer.transform.position;
    controller.onViewerPosition([p.x, p.y, p.z]);
    if (!sessionStartReported) {
      // Relocalization time starts when the tracker first reports a real pose.
      sessionStartReported = true;
      controller.onSessionStart(now);
    }
  }

  if (hitSource) {
    const hits = frame.getHitTestResults(hitSource);
    const pose = hits[0]?.getPose(ref);
    if (hits[0] && pose) {
      reticle.visible = true;
      reticle.matrix.fromArray(pose.transform.matrix);
      const p = pose.transform.position;
      lastHit = { p: [p.x, p.y, p.z], t: now, result: hits[0] };
    } else {
      reticle.visible = false;
    }
  }

  const needMarker = method() === 'marker-aruco' && !controller.frame;
  const wantAttach = attachArmed();
  const watch = !!controller.frame && $<HTMLInputElement>('watchMarkers').checked && activeBindings(controller.room?.markers ?? []).length > 0;
  if (needMarker || wantAttach || watch) scanMarker(frame, ref, now, needMarker || wantAttach ? MARKER_PERIOD_MS : WATCH_PERIOD_MS);
  if (needMarker) {
    const bound = new Set(activeBindings(controller.room?.markers ?? []).map((m) => m.markerId));
    const conv = tracker.converged(now, MAX_MARKER_AGE_MS).filter((c) => !controller!.hasRoom || bound.has(c.obs.markerId));
    if (conv.length && firstConvergedAt === null) firstConvergedAt = now;
    const enough = conv.length >= 2 || (conv.length === 1 && (bound.size <= 1 || now - (firstConvergedAt ?? now) >= MULTI_MARKER_WAIT_MS));
    if (enough) {
      const r = controller.onMarkerObservations(
        conv.map((c) => c.obs),
        now,
        surface(),
      );
      if (r) {
        const e = conv.map((c) => `#${c.obs.markerId}: ${(c.est.spreadM * 100).toFixed(1)} cm, ${c.est.spreadYawDeg.toFixed(1)}°, n=${c.est.used}`).join('; ');
        show({ ok: r.ok, message: `${r.message} (${e})` });
      }
      tracker.reset();
      firstConvergedAt = null;
    }
  }
  if (wantAttach) {
    const c = tracker.converged(now, MAX_MARKER_AGE_MS).find((x) => x.obs.markerId === markerId());
    if (c) {
      show(controller.attachMarker(markerId(), markerSizeM(), surface(), c.obs.sessionFromMarker));
      $<HTMLButtonElement>('attachMarker').dataset['armed'] = '0';
      tracker.reset(markerId());
    }
  }

  // Follow ARCore map refinements of the reference marks.
  const r1 = xrAnchors.R1 && frame.trackedAnchors?.has(xrAnchors.R1) ? frame.getPose(xrAnchors.R1.anchorSpace, ref) : undefined;
  const r2 = xrAnchors.R2 && frame.trackedAnchors?.has(xrAnchors.R2) ? frame.getPose(xrAnchors.R2.anchorSpace, ref) : undefined;
  const v = (p?: XRPose | null): Vec3 | undefined =>
    p ? [p.transform.position.x, p.transform.position.y, p.transform.position.z] : undefined;
  controller.refineMarks(v(r1), v(r2));

  for (const k of ['R1', 'R2'] as const) {
    const m = controller.marks[k];
    markMeshes[k].visible = !!m;
    if (m) markMeshes[k].position.set(...m);
  }

  const seen = new Set<string>();
  for (const { anchor, pose } of controller.anchorsInSession()) {
    seen.add(anchor.anchorId);
    let mesh = anchorMeshes.get(anchor.anchorId);
    if (!mesh) {
      mesh = makeAnchorMesh();
      anchorMeshes.set(anchor.anchorId, mesh);
      scene.add(mesh);
    }
    mesh.visible = true;
    mesh.position.set(...pose.t);
    mesh.quaternion.set(...pose.q);
  }
  for (const [id, mesh] of anchorMeshes) if (!seen.has(id)) mesh.visible = false;

  const w = frameTimer.tick(now);
  if (w) void recordPerf(w);

  updateStatus();
  renderer.render(scene, camera);
}

async function recordPerf(w: { windowMs: number; frames: number; frameMsP50: number; frameMsP95: number }): Promise<void> {
  const camRead = readMs;
  const camDetect = detectMs;
  readMs = [];
  detectMs = [];
  const mem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  let battery: { level: number; charging: boolean } | null = null;
  try {
    const nav = navigator as Navigator & { getBattery?: () => Promise<{ level: number; charging: boolean }> };
    battery = nav.getBattery ? await nav.getBattery() : null;
  } catch {
    battery = null;
  }
  const tempRaw = parseFloat($<HTMLInputElement>('tempC').value);
  recorder.add({
    kind: 'perf',
    v: 1,
    runId,
    t: isoNow(),
    windowMs: w.windowMs,
    frames: w.frames,
    frameMsP50: w.frameMsP50,
    frameMsP95: w.frameMsP95,
    ...(mem ? { jsHeapMB: mem.usedJSHeapSize / 2 ** 20 } : {}),
    ...(battery ? { batteryLevel: battery.level, charging: battery.charging } : {}),
    ...(Number.isFinite(tempRaw) && tempRaw > -40 && tempRaw < 100 ? { batteryTempC: tempRaw } : {}),
    ...(camDetect.length
      ? {
          cameraPath: readback(),
          ...(camRead.length ? { cameraReadMsP50: percentile(camRead, 50), cameraReadMsP95: percentile(camRead, 95) } : {}),
          detectMsP50: percentile(camDetect, 50),
          detectMsP95: percentile(camDetect, 95),
          detectFrames: camDetect.length,
        }
      : {}),
  });
}

async function startAR(): Promise<void> {
  const roomId = $<HTMLInputElement>('roomId').value.trim();
  if (!isValidId(roomId)) {
    log('invalid room id');
    return;
  }
  if (!RELOC_METHODS.includes(method())) return;
  if (!(markerSizeM() > 0.02 && markerSizeM() < 2) || !(markerId() >= 0 && markerId() < 250)) {
    log('marker id must be 0–249 and size 2–200 cm');
    return;
  }
  const xr = navigator.xr;
  if (!xr || !caps?.immersiveAr) {
    log('immersive-ar is not supported here; see capabilities above');
    return;
  }
  if (!controller || controller.roomId !== roomId) controller = new RoomController(store, recorder, runId, roomId);
  if (!runRecorded) {
    const notes = $<HTMLInputElement>('notes').value.trim().slice(0, 500);
    recorder.add(
      makeRunRecord({
        runId,
        appVersion: APP_VERSION,
        model: caps.device.model,
        ...(caps.device.os ? { os: caps.device.os } : {}),
        ...(caps.device.browser ? { browser: caps.device.browser } : {}),
        roomId,
        method: method(),
        lighting: $<HTMLSelectElement>('lighting').value as Lighting,
        ...(notes ? { notes } : {}),
      }),
    );
    runRecorded = true;
  }

  const overlay = $<HTMLDivElement>('overlay');
  try {
    session = await xr.requestSession('immersive-ar', {
      requiredFeatures: [...REQUIRED_FEATURES],
      optionalFeatures: [...OPTIONAL_FEATURES],
      domOverlay: { root: overlay },
    } as XRSessionInit);
  } catch (e) {
    log(`requestSession failed: ${String(e)}`);
    return;
  }
  recordSessionFeatures(caps, session);
  $<HTMLPreElement>('caps').textContent = JSON.stringify(caps, null, 2);
  if (!caps.enabledFeatures?.includes('dom-overlay')) log('dom-overlay not enabled: buttons may be unavailable in AR');

  overlay.style.display = 'block';
  $<HTMLElement>('setup').style.display = 'none';
  renderer.domElement.style.display = 'block';
  // Taps on overlay buttons must not also trigger XR "select".
  overlay.addEventListener('beforexrselect', (ev) => ev.preventDefault());

  await renderer.xr.setSession(session);
  glBinding = null;
  cameraReader?.dispose();
  cameraReader = null;
  if (caps.enabledFeatures?.includes('camera-access') || caps.enabledFeatures === null) {
    try {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      glBinding = new XRWebGLBinding(session, gl);
      cameraReader = new CameraReader(gl);
      detClient ??= new DetectorClient(createDetectorWorker());
    } catch (e) {
      log(`camera access unavailable: ${String(e)}`);
    }
  }
  if (method() === 'marker-aruco' && !cameraReader) log('marker method needs camera-access; it is not available in this session');
  tracker.reset();
  firstConvergedAt = null;
  markerStats = { reads: 0, detections: 0, lastDetectMs: 0 };
  readMs = [];
  detectMs = [];
  const viewerSpace = await session.requestReferenceSpace('viewer');
  hitSource = (await session.requestHitTestSource?.({ space: viewerSpace })) ?? null;
  if (!hitSource) log('hit-test source unavailable');

  sessionStartReported = false;
  frameTimer.reset();
  session.addEventListener('end', onSessionEnd);
  renderer.setAnimationLoop(onXRFrame);
}

function onSessionEnd(): void {
  controller?.onSessionEnd();
  hitSource?.cancel();
  hitSource = null;
  xrAnchors.R1?.delete();
  xrAnchors.R2?.delete();
  delete xrAnchors.R1;
  delete xrAnchors.R2;
  lastHit = null;
  session = null;
  renderer.setAnimationLoop(null);
  renderer.domElement.style.display = 'none';
  $<HTMLDivElement>('overlay').style.display = 'none';
  $<HTMLElement>('setup').style.display = 'block';
  log(`AR session ended; ${recorder.count()} records stored`);
}

// ---- overlay actions
function onClick(id: string, fn: () => void | Promise<void>): void {
  $<HTMLButtonElement>(id).addEventListener('click', () => {
    try {
      void fn();
    } catch (e) {
      show({ ok: false, message: String(e) });
    }
  });
}

const target = () => $<HTMLInputElement>('target').value.trim();
const markId = () => $<HTMLInputElement>('markId').value.trim();

for (const mark of ['R1', 'R2'] as const) {
  onClick(`mark${mark}`, async () => {
    const p = currentHit();
    if (!p || !controller) return;
    show(controller.setMark(mark, p, performance.now()));
    await anchorFromHit(mark);
  });
}
onClick('reRegister', () => {
  if (!controller) return;
  xrAnchors.R1?.delete();
  xrAnchors.R2?.delete();
  delete xrAnchors.R1;
  delete xrAnchors.R2;
  tracker.reset();
  firstConvergedAt = null;
  show(controller.reRegister(performance.now()));
});
onClick('relocFail', () => {
  if (controller) show(controller.relocFailed(trackingOk ? 'marks-not-found' : 'tracking-limited'));
});
onClick('exitAr', () => void session?.end());
onClick('createAnchor', () => {
  const p = currentHit();
  if (p && controller) show(controller.createAnchor(target(), p));
});
onClick('measureTap', () => {
  const p = currentHit();
  if (p && controller) show(controller.measureTap(target(), p));
});
onClick('ruler', () => {
  if (!controller) return;
  show(controller.rulerError(target(), parseFloat($<HTMLInputElement>('rulerCm').value)));
});
onClick('tapSample', () => {
  const p = currentHit();
  if (p && controller) show(controller.tapRepeatSample(markId(), p));
});
onClick('tapSave', () => {
  if (controller) show(controller.saveTapRepeat());
});
onClick('loopStart', () => {
  const p = currentHit();
  if (p && controller) show(controller.loopStart(markId(), p, performance.now()));
});
onClick('loopEnd', () => {
  const p = currentHit();
  if (p && controller) show(controller.loopEnd(p, performance.now()));
});

onClick('attachMarker', () => {
  if (!controller?.frame) {
    show({ ok: false, message: 'register the room frame first' });
    return;
  }
  tracker.reset(markerId());
  $<HTMLButtonElement>('attachMarker').dataset['armed'] = '1';
  show({ ok: true, message: `looking for marker #${markerId()} (${surface()}): hold the phone still, marker fully in view` });
});

// ---- setup screen actions
onClick('markerSvg', () => {
  const id = markerId();
  if (!(id >= 0 && id < 250)) return;
  const blob = new Blob([markerSvg(id)], { type: 'image/svg+xml' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `ar-map-marker-${id}.svg`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
});
onClick('exportRoom', () => {
  const roomId = $<HTMLInputElement>('roomId').value.trim();
  const room = isValidId(roomId) ? store.load(roomId) : null;
  if (!room) {
    log(`no stored room "${roomId}"`);
    return;
  }
  // Only ids, sizes, poses and timestamps: no images, no location.
  const blob = new Blob([exportRoom(room)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `ar-map-room-${roomId}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  log(`room ${roomId} exported: ${room.markers.length} marker binding(s), ${room.anchors.length} anchor(s)`);
});
onClick('start', startAR);
onClick('export', () => {
  const blob = new Blob([recorder.toJsonl()], { type: 'application/x-ndjson' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `ar-map-bench-${caps?.device.model ?? 'device'}-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  log(`exported ${recorder.count()} records`);
});
onClick('clearBench', () => {
  recorder.clear();
  runRecorded = false;
  log('bench records cleared');
});
onClick('deleteRoom', () => {
  const roomId = $<HTMLInputElement>('roomId').value.trim();
  if (!isValidId(roomId)) return;
  store.deleteRoom(roomId);
  if (controller?.roomId === roomId) controller = null;
  log(`room ${roomId} deleted from this device`);
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  if (!session) renderer.setSize(window.innerWidth, window.innerHeight);
});

void (async () => {
  caps = await probeCapabilities();
  $<HTMLPreElement>('caps').textContent = JSON.stringify(caps, null, 2);
  const rooms = store.listRoomIds();
  log(`stored rooms: ${rooms.length ? rooms.join(', ') : 'none'}; stored records: ${recorder.count()}`);
  if (!caps.immersiveAr) $<HTMLButtonElement>('start').disabled = true;
})();
