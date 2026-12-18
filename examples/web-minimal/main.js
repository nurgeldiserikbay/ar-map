// The smallest complete AR Map web integration, engine-free (a game does the same with its renderer):
// camera → startVoTracking → MarkerSpatialSession (one tracking state for the game) → RenderPoseFilter
// (pose for every rendered frame, gyroscope prediction) → draw a 15 cm wire cube on the marker.
// The map frame is the printed marker: centre at the origin, lying in y = 0, metres, right-handed, Y up.
import {
  AR_MAP_WEB_BUNDLE,
  MarkerSpatialSession,
  RenderPoseFilter,
  WorldTrackingMonitor,
  profileById,
  voWorldTracking,
  markerSvg,
  qRotate,
  startVoTracking,
  voCameraPose,
  voFrameSample,
} from '@ar-map/sdk-web';

const q = new URLSearchParams(location.search);
const MARKER = { id: Number(q.get('id') ?? 0), sizeM: Number(q.get('size') ?? 0.15) };
const ui = document.getElementById('ui');
const video = document.getElementById('video');
const canvas = document.getElementById('overlay');
const ctx = canvas.getContext('2d');

// What a test (or a curious developer) can read: window.armap.
const status = (window.armap = { bundle: AR_MAP_WEB_BUNDLE, frames: 0, state: 'idle', freshState: 'initializing', source: null, drawn: 0, errors: [] });

document.getElementById('print').onclick = () => {
  const w = window.open('', '_blank');
  if (!w) return;
  // markerSvg(id): 10×10 modules, the black square is the middle 8; print it at 100 % scale.
  const svg = markerSvg(MARKER.id).replace('<svg ', '<svg style="width:100%;display:block" ');
  w.document.write(`<body style="margin:0;display:grid;place-items:center;height:100vh">
    <div style="width:${(MARKER.sizeM * 100 * 10) / 8}cm">${svg}</div></body>`);
};

let tracking = null;
document.getElementById('start').onclick = start;
if (q.has('autostart')) start();

async function start() {
  if (tracking) return;
  document.getElementById('start').disabled = true;
  const session = new MarkerSpatialSession({ mapId: 'example', mapRevision: '1', worldTracking: true });
  session.subscribeState((s) => (status.state = s));
  const filter = new RenderPoseFilter();
  // Arrival time on one monotonic clock, independent of the camera's capture clock.
  const freshness = new WorldTrackingMonitor(performance.now(), { maxSampleAgeMs: 700 });
  let K = null;
  let frameDetails = '';
  const showStatus = () => {
    ui.textContent = status.freshState === 'lost'
      ? 'Трекинг потерян. Наведите камеру на метку.'
      : `состояние: ${status.state}, кадры: ${status.freshState}\n${frameDetails}`;
  };
  try {
    // Field of view: estimated from the marker unless given (?hfov=, degrees; phones: a per-model table helps).
    const hfovDeg = q.has('hfov') ? Number(q.get('hfov')) : null;
    // Optional starting profile, not a device capability or accuracy guarantee.
    const profile = q.has('profile') ? profileById(q.get('profile')) : null;
    tracking = await startVoTracking({
      video, marker: MARKER, width: profile?.width ?? 640, hfovDeg,
      ...(profile ? { adaptive: { targetFps: profile.targetFps, startLevel: profile.startLevel } } : {}),
    });
  } catch (e) {
    status.errors.push(String(e));
    ui.textContent = 'Камера недоступна: ' + e;
    return;
  }
  tracking.onError((m) => status.errors.push(m));
  tracking.onGyro((t, w) => filter.pushGyro(t, w));
  tracking.onFrame((f) => {
    status.frames++;
    status.source = f.out.source;
    K = f.K;
    session.push(voFrameSample(f.out)); // the game's single tracking state: tracking / limited / lost
    const now = performance.now();
    freshness.update(now, voWorldTracking(f.out.state));
    filter.push(f.out.tMs, voCameraPose(f.out), now);
    frameDetails = `поза: ${f.out.source ?? 'нет'}, точек в кадре ${f.out.stats.inliers}\n` +
      `кадр трекера ${f.workerMs.toFixed(1)} мс, ядро ${f.core.vision}`;
    showStatus();
  });
  const draw = () => {
    requestAnimationFrame(draw);
    // Poll even when no worker frame arrives (camera pause, stalled worker, etc.).
    const now = performance.now();
    const freshState = freshness.state(now);
    if (status.freshState !== freshState) {
      status.freshState = freshState;
      if (freshState === 'lost' || freshState === 'initializing') filter.reset();
      showStatus();
    }
    if (!K) return;
    if (canvas.width !== K.width) [canvas.width, canvas.height] = [K.width, K.height];
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // Content is shown only while the session tracks (never world-locked content while lost).
    if (status.state !== 'tracking' && status.state !== 'limited') return;
    if (freshState !== 'tracking' && freshState !== 'limited') return;
    const pose = filter.at(now); // map ← camera, graphics axes (camera looks along −Z)
    if (!pose) return;
    drawCube(pose, K, MARKER.sizeM);
    status.drawn++;
  };
  requestAnimationFrame(draw);
}

/** A cube standing on the marker, projected with the tracker's intrinsics (processing pixels). */
function drawCube(mapFromCam, K, s) {
  const h = s / 2;
  const corners = [];
  for (const y of [0, s]) for (const [x, z] of [[-h, -h], [h, -h], [h, h], [-h, h]]) corners.push([x, y, z]);
  const inv = [-mapFromCam.q[0], -mapFromCam.q[1], -mapFromCam.q[2], mapFromCam.q[3]];
  const px = corners.map((p) => {
    const c = qRotate(inv, [p[0] - mapFromCam.t[0], p[1] - mapFromCam.t[1], p[2] - mapFromCam.t[2]]);
    if (c[2] > -0.01) return null; // behind the camera
    return [K.cx + (K.fx * c[0]) / -c[2], K.cy - (K.fy * c[1]) / -c[2]];
  });
  ctx.strokeStyle = '#3cf';
  ctx.lineWidth = 3;
  const edges = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
  ctx.beginPath();
  for (const [a, b] of edges) {
    if (!px[a] || !px[b]) continue;
    ctx.moveTo(px[a][0], px[a][1]);
    ctx.lineTo(px[b][0], px[b][1]);
  }
  ctx.stroke();
}
