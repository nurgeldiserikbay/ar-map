/**
 * AR Map demo without a phone: a synthetic furnished room is "filmed" by a
 * walking camera (the same renderer and path as the benchmarks), and every
 * frame goes through the real AR Map pipeline in this browser tab:
 * marker → visual tracking → map points → room geometry → navigation,
 * plus light estimation and shadows. A virtual gift box stands on the real
 * floor behind the real table: it is hidden by the table where it should be
 * (occlusion by the room geometry AR Map found, not by the scene's truth),
 * lit by the estimated light and casts a shadow on the floor.
 *
 * Right: the room seen from above as AR Map knows it (walls, furniture,
 * free floor), the camera's path, and a walking route to the gift.
 *
 * SYNTHETIC only: nothing here proves anything on a phone.
 */
import { MarkerDetector } from '../../marker-core/src/detector.ts';
import { scaleIntrinsics, scalePx, type Intrinsics } from './camera.ts';
import { cameraCenter, mT, mvec, rtApply, vnorm, vsub, type Rt, type Vec3 } from './geometry.ts';
import { downsample, makeGray, type Gray } from './image.ts';
import { LightEstimator } from './light-estimate.ts';
import { shEvaluate, shIrradiance } from './light-sh.ts';
import { boxCorners, floorShadow, shadowSettings } from './light-shadow.ts';
import { refineMarkerCorners } from './marker.ts';
import { buildRoomGeometry, type RoomGeometry } from './room-geometry.ts';
import { buildNavGrid, findPath, type NavPath } from './room-nav.ts';
import { VisualTracker, type MarkerInput } from './tracker.ts';
import { floorMarker, grayToRgba, movingBox, renderGray, room } from '../sim/scene.ts';
import { MARKER_ID, MARKER_SIZE_M, scenario } from '../sim/scenarios.ts';

const W = 640;
const H = 480;
const FPS = 20;
const f = W / 2 / Math.tan((65 * Math.PI) / 360);
const Kfull: Intrinsics = { fx: f, fy: f, cx: (W - 1) / 2, cy: (H - 1) / 2, width: W, height: H };
const K = scaleIntrinsics(Kfull, W / 2, H / 2);

// The room of the geometry bench: a sofa on the left, a table at the back.
const FURNITURE: { min: Vec3; size: Vec3 }[] = [
  { min: [-2.8, 0, -2.6], size: [0.7, 0.45, 1.6] },
  { min: [0.3, 0, -3.4], size: [0.8, 0.7, 0.5] },
];
const base = scenario('room-scan');
const scene = {
  quads: [floorMarker(MARKER_ID, MARKER_SIZE_M), ...room({ seed: 3 }), ...FURNITURE.flatMap((b, i) => movingBox(b.min, b.size, 40 + i, () => [0, 0, 0] as Vec3))],
  background: 128,
};
const traj = base.traj;

// The virtual gift: on the floor beside the back of the table (map frame = marker frame, floor y = 0).
const GIFT_MIN: Vec3 = [1.35, 0, -3.8];
const GIFT_MAX: Vec3 = [1.7, 0.35, -3.45];

const $ = (id: string) => document.getElementById(id)!;
const camCanvas = $('cam') as HTMLCanvasElement;
const planCanvas = $('plan') as HTMLCanvasElement;
const statusEl = $('status');
const cctx = camCanvas.getContext('2d')!;
const pctx = planCanvas.getContext('2d')!;

let tracker: VisualTracker;
let det: MarkerDetector;
let light: LightEstimator;
let full: Gray;
let half: Gray | undefined;
let frame = 0;
let geometry: RoomGeometry | null = null;
let geomAtFrame = -100;
let path: NavPath | null = null;
let trail: [number, number][] = [];
let errs: number[] = [];
let running = false;
let lastSource: string | null = null;
let seed = 1;

function reset(): void {
  tracker = new VisualTracker({ markerId: MARKER_ID, markerSizeM: MARKER_SIZE_M, seed });
  det = new MarkerDetector();
  light = new LightEstimator();
  full = makeGray(W, H);
  half = undefined;
  frame = 0;
  geometry = null;
  geomAtFrame = -100;
  path = null;
  trail = [];
  errs = [];
  lastSource = null;
}

function rng(s: number): () => number {
  let a = s >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const noise = rng(7);

// ---------------------------------------------------------------- ray tests

interface Hit { t: number; n: Vec3 }
function rayBox(o: Vec3, d: Vec3, min: Vec3, max: Vec3): Hit | null {
  let t0 = 0;
  let t1 = Infinity;
  let axis = -1;
  let sign = 1;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(d[k]!) < 1e-12) {
      if (o[k]! < min[k]! || o[k]! > max[k]!) return null;
      continue;
    }
    let a = (min[k]! - o[k]!) / d[k]!;
    let b = (max[k]! - o[k]!) / d[k]!;
    let s = -1;
    if (a > b) {
      [a, b] = [b, a];
      s = 1;
    }
    if (a > t0) {
      t0 = a;
      axis = k;
      sign = s;
    }
    t1 = Math.min(t1, b);
    if (t0 > t1) return null;
  }
  if (axis < 0) return null;
  const n: Vec3 = [0, 0, 0];
  n[axis] = sign;
  return { t: t0, n };
}

/** Nearest hit with what AR Map knows of the real room: walls and furniture boxes. */
function roomHit(g: RoomGeometry, o: Vec3, d: Vec3): number {
  let best = Infinity;
  for (const ob of g.obstacles) {
    const h = rayBox(o, d, ob.min, ob.max);
    if (h && h.t < best) best = h.t;
  }
  for (const w of g.walls) {
    const den = w.normal[0] * d[0] + w.normal[1] * d[2];
    if (Math.abs(den) < 1e-9) continue;
    // Walls a few cm further back, as the SDK's occluder does.
    const t = (w.d - 0.06 - (w.normal[0] * o[0] + w.normal[1] * o[2])) / den;
    if (t > 0 && t < best) best = t;
  }
  return best;
}

const inPoly = (p: [number, number], poly: [number, number][]) => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i]!;
    const [xj, zj] = poly[j]!;
    if (zi > p[1] !== zj > p[1] && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
};

// ---------------------------------------------------------------- one frame

function step(): void {
  const t = frame / FPS;
  if (t > traj.duration) {
    running = false;
    ($('run') as HTMLButtonElement).textContent = 'Заново';
    return;
  }
  const gt = traj.at(t);
  const img = renderGray(Kfull, gt, scene, { t, noise: 2, rng: noise });
  for (let k = 0; k < img.length; k++) full.d[k] = img[k]!;
  half = downsample(full, half);
  let markers: MarkerInput[] | null = null;
  // As on the phone: skip the detector (2 of 3 frames) only while the map carries the pose.
  if (!(tracker.trackingState === 'tracking' && (lastSource === 'map' || lastSource === 'marker+map')) || frame % 3 === 0) {
    markers = det.detect(W, H, grayToRgba(img)).map((m) => {
      const ref = refineMarkerCorners(full, m.corners);
      return { id: m.id, corners: (ref ?? m.corners).map((p) => scalePx(p, 0.5)), refined: !!ref };
    });
  }
  const out = tracker.process({ tMs: Math.round(t * 1000), gray: half, K, markers });
  lastSource = out.source;
  const T = out.camFromMap;
  light.push(grayToRgba(img), W, H, t * 1000, T, 65);
  if (T) {
    const c = cameraCenter(T);
    trail.push([c[0], c[2]]);
    errs.push(vnorm(vsub(c, cameraCenter(gt))));
  }
  // Room geometry, the route to the gift: every 2 s.
  if (frame - geomAtFrame >= 2 * FPS) {
    geomAtFrame = frame;
    const pts = tracker.mapPoints();
    geometry = pts.length > 50 ? buildRoomGeometry(pts, { floorY: 0 }) : null;
    const nav = geometry ? buildNavGrid(geometry) : null;
    const me = trail[trail.length - 1];
    path = nav && me ? findPath(nav, me, [(GIFT_MIN[0] + GIFT_MAX[0]) / 2, GIFT_MAX[2] + 0.35], 0.6) : null;
  }
  drawCamera(img, T);
  drawPlan(gt);
  const st = tracker.trackingState;
  const e = light.estimate();
  const ss = shadowSettings(e);
  const err = errs.length ? errs[errs.length - 1]! * 100 : NaN;
  statusEl.textContent =
    `Время ${t.toFixed(1)} с · трекинг: ${st === 'tracking' ? 'есть' : st === 'limited' ? 'по обстановке' : 'потерян'}` +
    (T ? ` · ошибка позиции ${err.toFixed(1)} см (по правде симуляции)` : '') +
    `\nТочек карты ${tracker.mapPoints().length} · стен ${geometry?.walls.length ?? 0} · мебели ${geometry?.obstacles.length ?? 0}` +
    ` · свет ${(e.intensity * 100).toFixed(0)} %, тень ${ss.directional ? 'от источника' : 'мягкая, вниз'}` +
    (path ? ` · путь до подарка ${path.lengthM.toFixed(1)} м` : '');
  frame++;
}

function drawCamera(img: Uint8ClampedArray, T: Rt | null): void {
  // Camera picture (grey).
  const id = cctx.createImageData(W, H);
  for (let i = 0, j = 0; i < img.length; i++, j += 4) {
    id.data[j] = id.data[j + 1] = id.data[j + 2] = img[i]!;
    id.data[j + 3] = 255;
  }
  if (T && geometry) {
    // Virtual content, rendered per pixel at half resolution against AR Map's own room model.
    const e = light.estimate();
    const ss = shadowSettings(e);
    const irr = shIrradiance(e.environment);
    const shadow = floorShadow(boxCorners(GIFT_MIN, GIFT_MAX), ss.shineDir, 0, 0.05 + 0.1 * ss.softness);
    const Rwc = mT(T.R);
    const o = cameraCenter(T);
    const S = 2;
    for (let y = 0; y < H; y += S)
      for (let x = 0; x < W; x += S) {
        const d0 = mvec(Rwc, [(x - Kfull.cx) / Kfull.fx, (y - Kfull.cy) / Kfull.fy, 1]);
        const n0 = vnorm(d0);
        const d: Vec3 = [d0[0] / n0, d0[1] / n0, d0[2] / n0];
        const gift = rayBox(o, d, GIFT_MIN, GIFT_MAX);
        const real = roomHit(geometry, o, d);
        let r = -1, g = 0, b = 0, a = 0;
        if (gift && gift.t < real) {
          // Lit: environment SH (diffuse) + the main light when there is one.
          const amb = shEvaluate(irr, gift.n);
          const sun = ss.directional ? Math.max(0, -(gift.n[0] * ss.shineDir[0] + gift.n[1] * ss.shineDir[1] + gift.n[2] * ss.shineDir[2])) * 0.6 : 0;
          const k = Math.min(1.6, (amb[0] + amb[1] + amb[2]) / (3 * Math.PI) * 1.4 + sun);
          const top = gift.n[1] > 0.5;
          r = (top ? 220 : 200) * k;
          g = (top ? 60 : 40) * k;
          b = (top ? 70 : 60) * k;
          a = 1;
          // A ribbon.
          const p = [o[0] + gift.t * d[0], o[1] + gift.t * d[1], o[2] + gift.t * d[2]];
          const cx = (GIFT_MIN[0] + GIFT_MAX[0]) / 2;
          const cz = (GIFT_MIN[2] + GIFT_MAX[2]) / 2;
          if (Math.abs(p[0]! - cx) < 0.025 || Math.abs(p[2]! - cz) < 0.025) {
            r = 240 * k;
            g = 210 * k;
            b = 80 * k;
          }
        } else if (shadow.length && d[1] < 0) {
          const tf = -o[1] / d[1];
          if (tf > 0 && tf < real) {
            const p: [number, number] = [o[0] + tf * d[0], o[2] + tf * d[2]];
            if (inPoly(p, shadow)) {
              r = 0;
              a = ss.strength * 0.7;
            }
          }
        }
        if (a <= 0) continue;
        for (let yy = y; yy < Math.min(H, y + S); yy++)
          for (let xx = x; xx < Math.min(W, x + S); xx++) {
            const j = 4 * (yy * W + xx);
            if (r < 0 || r === 0) {
              id.data[j] = id.data[j]! * (1 - a);
              id.data[j + 1] = id.data[j + 1]! * (1 - a);
              id.data[j + 2] = id.data[j + 2]! * (1 - a);
            } else {
              id.data[j] = Math.min(255, r);
              id.data[j + 1] = Math.min(255, g);
              id.data[j + 2] = Math.min(255, b);
            }
          }
      }
  }
  cctx.putImageData(id, 0, 0);
  if (T && ($('showPts') as HTMLInputElement).checked) {
    cctx.fillStyle = '#22d3ee';
    for (const p of tracker.mapPoints()) {
      const c = rtApply(T, p.X);
      if (c[2] < 0.1) continue;
      const u = (Kfull.fx * c[0]) / c[2] + Kfull.cx;
      const v = (Kfull.fy * c[1]) / c[2] + Kfull.cy;
      if (u >= 0 && v >= 0 && u < W && v < H) cctx.fillRect(u - 1, v - 1, 2, 2);
    }
  }
}

function drawPlan(gt: Rt): void {
  const PW = planCanvas.width;
  const PH = planCanvas.height;
  // Room x −3.5..3.5, z −4.5..3.5 → canvas.
  const s = Math.min(PW / 7, PH / 8);
  const X = (x: number) => PW / 2 + x * s;
  const Z = (z: number) => PH / 2 + (z + 0.5) * s;
  pctx.fillStyle = '#0b1020';
  pctx.fillRect(0, 0, PW, PH);
  const g = geometry;
  if (g?.grid) {
    const gr = g.grid;
    for (let r = 0; r < gr.rows; r++)
      for (let c = 0; c < gr.cols; c++) {
        const v = gr.cells[r * gr.cols + c]!;
        if (v !== 1 && v !== 2) continue;
        pctx.fillStyle = v === 1 ? '#14532d' : '#7c2d12';
        pctx.fillRect(X(gr.x0 + c * gr.cellM), Z(gr.z0 + r * gr.cellM), gr.cellM * s + 0.5, gr.cellM * s + 0.5);
      }
  }
  if (g) {
    pctx.strokeStyle = '#e5e7eb';
    pctx.lineWidth = 3;
    for (const w of g.walls) {
      pctx.beginPath();
      pctx.moveTo(X(w.from[0]), Z(w.from[1]));
      pctx.lineTo(X(w.to[0]), Z(w.to[1]));
      pctx.stroke();
    }
    pctx.strokeStyle = '#fb923c';
    pctx.lineWidth = 2;
    for (const ob of g.obstacles) pctx.strokeRect(X(ob.min[0]), Z(ob.min[2]), (ob.max[0] - ob.min[0]) * s, (ob.max[2] - ob.min[2]) * s);
  }
  // Truth of the simulation, faint: real furniture.
  pctx.strokeStyle = 'rgba(255,255,255,0.25)';
  pctx.setLineDash([4, 4]);
  pctx.lineWidth = 1;
  for (const b of FURNITURE) pctx.strokeRect(X(b.min[0]), Z(b.min[2]), b.size[0] * s, b.size[2] * s);
  pctx.strokeRect(X(-3), Z(-4), 6 * s, 7 * s);
  pctx.setLineDash([]);
  // Gift.
  pctx.fillStyle = '#dc2626';
  pctx.fillRect(X(GIFT_MIN[0]), Z(GIFT_MIN[2]), (GIFT_MAX[0] - GIFT_MIN[0]) * s, (GIFT_MAX[2] - GIFT_MIN[2]) * s);
  // Route.
  if (path) {
    pctx.strokeStyle = '#facc15';
    pctx.lineWidth = 2;
    pctx.beginPath();
    path.points.forEach((p, i) => (i ? pctx.lineTo(X(p[0]), Z(p[1])) : pctx.moveTo(X(p[0]), Z(p[1]))));
    pctx.stroke();
  }
  // Camera path and the camera (tracked; truth as a ring).
  pctx.strokeStyle = '#60a5fa';
  pctx.lineWidth = 1.5;
  pctx.beginPath();
  trail.forEach((p, i) => (i ? pctx.lineTo(X(p[0]), Z(p[1])) : pctx.moveTo(X(p[0]), Z(p[1]))));
  pctx.stroke();
  const tc = cameraCenter(gt);
  pctx.strokeStyle = '#fff';
  pctx.beginPath();
  pctx.arc(X(tc[0]), Z(tc[2]), 5, 0, 2 * Math.PI);
  pctx.stroke();
  const me = trail[trail.length - 1];
  if (me) {
    pctx.fillStyle = '#60a5fa';
    pctx.beginPath();
    pctx.arc(X(me[0]), Z(me[1]), 4, 0, 2 * Math.PI);
    pctx.fill();
  }
}

function loop(): void {
  if (!running) return;
  const t0 = performance.now();
  step();
  const speed = Number(($('speed') as HTMLSelectElement).value);
  const wait = Math.max(0, 1000 / FPS / speed - (performance.now() - t0));
  setTimeout(() => requestAnimationFrame(loop), wait);
}

$('run').addEventListener('click', () => {
  if (!running && frame / FPS > traj.duration) reset();
  running = !running;
  ($('run') as HTMLButtonElement).textContent = running ? 'Пауза' : 'Продолжить';
  if (running) loop();
});
$('restart').addEventListener('click', () => {
  seed++;
  reset();
  if (!running) {
    running = true;
    ($('run') as HTMLButtonElement).textContent = 'Пауза';
    loop();
  }
});
reset();
step();
