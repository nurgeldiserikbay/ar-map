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
 * «Расставить предметы»: the player's items (a sample set) are arranged in the
 * room AR Map found (room-arrange), optionally with a style given as an AI
 * model's answer would be (fixed sample answers), or by Claude itself when the
 * person types a wish and pastes their own Anthropic API key (arrange-claude.ts;
 * the key stays in this tab), and drawn in the picture (hidden by the real room)
 * and on the plan.
 *
 * «Игра: светлячки»: a small game on the room AR Map found (room-game.ts). A
 * pet runs on the real floor around real furniture and the arranged items
 * (navigation), fireflies hover clear of real furniture (colliders), and
 * everything virtual is hidden behind the real room (occlusion). Tap the plan
 * or the camera picture to send the pet.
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
import { arrangeRoom, type ArrangeHint, type ArrangeItem, type ArrangePlacement, type ArrangeResult } from './room-arrange.ts';
import { claudeArrangeHints } from './arrange-claude.ts';
import { FireflyGame, type GameSolid } from './room-game.ts';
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
let seed = 1;
let arranged: ArrangeResult | null = null;
let last: { img: Uint8ClampedArray; T: Rt | null; gt: Rt } | null = null;
let lastStatus = '';
/** The camera picture with the room's virtual content, before the game's sprites. */
let baseImage: ImageData | null = null;

// ---------------------------------------------------------------- arranging the player's items

/** A sample of what a player owns: sizes width × height × depth, m; front = local +z. */
const ITEMS: (ArrangeItem & { name: string; color: [number, number, number] })[] = [
  { id: 'wardrobe', name: 'шкаф', size: [1.0, 1.9, 0.55], kind: 'wall', frontClearM: 0.6, color: [146, 102, 60] },
  { id: 'shelf', name: 'полка', size: [0.8, 1.6, 0.3], kind: 'wall', color: [180, 140, 90] },
  { id: 'armchair', name: 'кресло', size: [0.8, 0.85, 0.8], kind: 'floor', color: [59, 130, 246] },
  { id: 'plant', name: 'растение', size: [0.4, 1.1, 0.4], kind: 'corner', color: [34, 197, 94] },
  { id: 'lamp', name: 'торшер', size: [0.35, 1.5, 0.35], kind: 'corner', color: [250, 204, 21] },
  { id: 'petbed', name: 'лежанка', size: [0.7, 0.25, 0.55], kind: 'floor', color: [168, 85, 247] },
];

/** Styles as an AI model would answer arrangePrompt (fixed samples); 'claude' is filled by «Спросить ИИ». */
const STYLES: Record<string, ArrangeHint[]> = {
  claude: [],
  none: [],
  cosy: [
    { id: 'armchair', near: 'lamp' },
    { id: 'lamp', order: 0 },
    { id: 'petbed', near: 'armchair' },
  ],
  minimal: [
    { id: 'shelf', skip: true },
    { id: 'lamp', skip: true },
    { id: 'plant', kind: 'wall' },
  ],
};

/** What Claude said last time (shown under the arrangement). */
let aiNote = '';

/** The gift is virtual content already in the room: items keep off it. */
const roomWithGift = (g: RoomGeometry): RoomGeometry => ({ ...g, obstacles: [...g.obstacles, { min: GIFT_MIN, max: GIFT_MAX, points: 0 }] });

function arrange(): void {
  if (!geometry) {
    arranged = null;
    return;
  }
  const style = ($('style') as HTMLSelectElement).value;
  // The marker spot and the gift stay reachable.
  const withGift = roomWithGift(geometry);
  arranged = arrangeRoom(withGift, ITEMS, { hints: STYLES[style] ?? [], keepReachable: [[0, 0], [(GIFT_MIN[0] + GIFT_MAX[0]) / 2, GIFT_MAX[2] + 0.35]] });
  game?.setRoom(geometry, gameSolids());
}

const itemOf = (p: ArrangePlacement) => ITEMS.find((i) => i.id === p.id)!;

/** Ray against an arranged item (a box turned about +Y). */
function rayItem(o: Vec3, d: Vec3, p: ArrangePlacement): Hit | null {
  const it = itemOf(p);
  const c = Math.cos(p.yawRad);
  const sn = Math.sin(p.yawRad);
  // Local x = (c, 0, −s), local z = (s, 0, c).
  const rel: Vec3 = [o[0] - p.position[0], o[1] - p.position[1], o[2] - p.position[2]];
  const lo: Vec3 = [rel[0] * c - rel[2] * sn, rel[1], rel[0] * sn + rel[2] * c];
  const ld: Vec3 = [d[0] * c - d[2] * sn, d[1], d[0] * sn + d[2] * c];
  const h = rayBox(lo, ld, [-it.size[0] / 2, 0, -it.size[2] / 2], [it.size[0] / 2, it.size[1], it.size[2] / 2]);
  if (!h) return null;
  // Normal back to the map frame.
  return { t: h.t, n: [h.n[0] * c + h.n[2] * sn, h.n[1], -h.n[0] * sn + h.n[2] * c] };
}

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
  arranged = null;
  game = null;
  trail = [];
  errs = [];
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
  // As on the phone: skip the detector (2 of 3 frames) only while the map carries a well-supported pose.
  if (!tracker.detectorSkippable || frame % 3 === 0) {
    markers = det.detect(W, H, grayToRgba(img)).map((m) => {
      const ref = refineMarkerCorners(full, m.corners);
      return { id: m.id, corners: (ref ?? m.corners).map((p) => scalePx(p, 0.5)), refined: !!ref };
    });
  }
  const out = tracker.process({ tMs: Math.round(t * 1000), gray: half, K, markers });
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
    if (geometry) game?.setRoom(geometry, gameSolids());
  }
  last = { img, T, gt };
  drawCamera(img, T);
  drawPlan(gt);
  const st = tracker.trackingState;
  const e = light.estimate();
  const ss = shadowSettings(e);
  const err = errs.length ? errs[errs.length - 1]! * 100 : NaN;
  lastStatus =
    `Время ${t.toFixed(1)} с · трекинг: ${st === 'tracking' ? 'есть' : st === 'limited' ? 'по обстановке' : 'потерян'}` +
    (T ? ` · ошибка позиции ${err.toFixed(1)} см (по правде симуляции)` : '') +
    `\nТочек карты ${tracker.mapPoints().length} · стен ${geometry?.walls.length ?? 0} · мебели ${geometry?.obstacles.length ?? 0}` +
    ` · свет ${(e.intensity * 100).toFixed(0)} %, тень ${ss.directional ? 'от источника' : 'мягкая, вниз'}` +
    (path ? ` · путь до подарка ${path.lengthM.toFixed(1)} м` : '');
  statusEl.textContent = lastStatus + arrangedText() + gameText();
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
        let item: Hit | null = null;
        let itemColor: [number, number, number] = [0, 0, 0];
        for (const p of arranged?.placed ?? []) {
          const h = rayItem(o, d, p);
          if (h && (!item || h.t < item.t)) (item = h), (itemColor = itemOf(p).color);
        }
        if (item && item.t < real && (!gift || item.t < gift.t)) {
          const amb = shEvaluate(irr, item.n);
          const sun = ss.directional ? Math.max(0, -(item.n[0] * ss.shineDir[0] + item.n[1] * ss.shineDir[1] + item.n[2] * ss.shineDir[2])) * 0.6 : 0;
          const k = Math.min(1.6, ((amb[0] + amb[1] + amb[2]) / (3 * Math.PI)) * 1.4 + sun) * (item.n[1] > 0.5 ? 1.1 : 0.9);
          r = Math.max(1, itemColor[0] * k);
          g = itemColor[1] * k;
          b = itemColor[2] * k;
          a = 1;
        } else if (gift && gift.t < real) {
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
  baseImage = id;
  if (T) drawGameCamera(T);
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
  planScale = s;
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
  // Arranged items: footprint, front edge brighter, short name.
  pctx.font = '11px system-ui';
  for (const p of arranged?.placed ?? []) {
    const it = itemOf(p);
    const f = p.footprint;
    pctx.fillStyle = `rgba(${it.color.join(',')},0.75)`;
    pctx.beginPath();
    f.forEach((q, i) => (i ? pctx.lineTo(X(q[0]), Z(q[1])) : pctx.moveTo(X(q[0]), Z(q[1]))));
    pctx.closePath();
    pctx.fill();
    pctx.strokeStyle = '#fff';
    pctx.lineWidth = 2;
    pctx.beginPath();
    pctx.moveTo(X(f[2]![0]), Z(f[2]![1]));
    pctx.lineTo(X(f[3]![0]), Z(f[3]![1]));
    pctx.stroke();
    pctx.fillStyle = '#fff';
    pctx.fillText(it.name, X(p.position[0]) - 14, Z(p.position[2]) + 4);
  }
  drawGamePlan(X, Z, s);
  // Route.
  if (path && !game) {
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

function arrangedText(): string {
  if (!arranged) return '';
  const name = (id: string) => ITEMS.find((i) => i.id === id)?.name ?? id;
  const why = { 'no-floor': 'нет карты пола', 'no-space': 'нет места', walkway: 'перекрыл бы проход', skipped: 'не по стилю' } as const;
  const placed = arranged.placed.map((p) => name(p.id)).join(', ') || 'ничего';
  const left = arranged.skipped.map((q) => `${name(q.id)} (${why[q.reason]})`).join(', ');
  const ai = ($('style') as HTMLSelectElement).value === 'claude' && aiNote ? `\n${aiNote}` : '';
  return `\nРасставлено: ${placed}` + (left ? ` · не поставлены: ${left}` : '') + ` · свободного для прохода пола ${arranged.walkableM2.after.toFixed(1)} из ${arranged.walkableM2.before.toFixed(1)} м²` + ai;
}

// ---------------------------------------------------------------- the game «Светлячки»

let game: FireflyGame | null = null;
let gameSeed = 1;
let gameMsg = '';
let gameMsgUntil = 0;
let planScale = 1;

/** What the pet walks around besides the real room: the gift and the arranged items. */
function gameSolids(): GameSolid[] {
  const gift: GameSolid = { footprint: [[GIFT_MIN[0], GIFT_MIN[2]], [GIFT_MAX[0], GIFT_MIN[2]], [GIFT_MAX[0], GIFT_MAX[2]], [GIFT_MIN[0], GIFT_MAX[2]]], height: GIFT_MAX[1] };
  return [gift, ...(arranged?.placed ?? []).map((p) => ({ footprint: p.footprint, height: itemOf(p).size[1] }))];
}

function startGame(): void {
  if (!geometry) {
    gameMsg = 'Сначала запустите демо: игре нужна найденная комната (стены и мебель).';
    gameMsgUntil = performance.now() + 4000;
    statusEl.textContent = lastStatus + arrangedText() + gameText();
    return;
  }
  const me = trail[trail.length - 1];
  game = new FireflyGame(geometry, gameSolids(), { seed: gameSeed++, start: me ?? [0, 0] });
  gameMsg = 'Нажимайте на план или на картинку камеры: питомец побежит туда по полу.';
  gameMsgUntil = performance.now() + 5000;
  ($('game') as HTMLButtonElement).textContent = 'Новая игра';
  gameLoop();
}

function gameText(): string {
  if (!game) return gameMsg && performance.now() < gameMsgUntil ? `\n${gameMsg}` : '';
  const s = game.state();
  const head =
    s.status === 'won' ? `Победа! Все ${s.total} светлячков пойманы, осталось ${s.timeLeftS.toFixed(0)} с.` :
    s.status === 'lost' ? `Игра окончена: ${s.lives <= 0 ? 'робот-пылесос забрал все жизни' : 'время вышло'}. Поймано ${s.score} из ${s.total}.` :
    `Светлячки: ${s.score} из ${s.total} · жизни ${'♥'.repeat(Math.max(0, s.lives))} · осталось ${s.timeLeftS.toFixed(0)} с` + (s.robot?.chasing ? ' · робот гонится!' : '');
  return `\n${head}` + (gameMsg && performance.now() < gameMsgUntil ? ` · ${gameMsg}` : '');
}

let gameLast = 0;
function gameLoop(): void {
  gameLast = performance.now();
  const tick = () => {
    if (!game) return;
    const now = performance.now();
    const dt = (now - gameLast) / 1000;
    gameLast = now;
    for (const e of game.step(dt)) {
      gameMsg = e.type === 'caught' ? 'Пойман!' : e.type === 'fled' ? 'Светлячок испугался и улетел' : e.type === 'bump' ? 'Робот-пылесос толкнул питомца, минус жизнь' : '';
      gameMsgUntil = now + 1500;
    }
    if (!running && last) {
      // The scan is paused or over: only the game moves.
      if (baseImage) cctx.putImageData(baseImage, 0, 0);
      if (last.T) drawGameCamera(last.T);
      drawPlan(last.gt);
      statusEl.textContent = lastStatus + arrangedText() + gameText();
    }
    if (game.state().status === 'playing') requestAnimationFrame(tick);
    else if (!running) statusEl.textContent = lastStatus + arrangedText() + gameText();
  };
  requestAnimationFrame(tick);
}

/** Is the map point p hidden from the camera at o by the real room, the gift or an arranged item? */
function occluded(o: Vec3, p: Vec3): boolean {
  const v = vsub(p, o);
  const dist = vnorm(v);
  const d: Vec3 = [v[0] / dist, v[1] / dist, v[2] / dist];
  const near = dist - 0.03;
  if (geometry && roomHit(geometry, o, d) < near) return true;
  const gh = rayBox(o, d, GIFT_MIN, GIFT_MAX);
  if (gh && gh.t < near) return true;
  for (const q of arranged?.placed ?? []) {
    const h = rayItem(o, d, q);
    if (h && h.t < near) return true;
  }
  return false;
}

/** A round sprite at map point p (radius r m), cut where the room is in front of it. */
function sprite(T: Rt, p: Vec3, r: number, draw: (u: number, v: number, rp: number) => void): void {
  const c = rtApply(T, p);
  if (c[2] < 0.15) return;
  const u = (Kfull.fx * c[0]) / c[2] + Kfull.cx;
  const v = (Kfull.fy * c[1]) / c[2] + Kfull.cy;
  const rp = (Kfull.fx * r) / c[2];
  if (u + rp < 0 || v + rp < 0 || u - rp > W || v - rp > H) return;
  const o = cameraCenter(T);
  const Rwc = mT(T.R);
  const N = 6;
  const cell = (2 * rp) / N;
  cctx.save();
  cctx.beginPath();
  let any = false;
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const x = u - rp + (i + 0.5) * cell;
      const y = v - rp + (j + 0.5) * cell;
      // The ray through this pixel, at the sprite's depth.
      const dc = mvec(Rwc, [(x - Kfull.cx) / Kfull.fx, (y - Kfull.cy) / Kfull.fy, 1]);
      const q: Vec3 = [o[0] + dc[0] * c[2], o[1] + dc[1] * c[2], o[2] + dc[2] * c[2]];
      if (occluded(o, q)) continue;
      cctx.rect(x - cell / 2 - 0.5, y - cell / 2 - 0.5, cell + 1, cell + 1);
      any = true;
    }
  if (any) {
    cctx.clip();
    draw(u, v, rp);
  }
  cctx.restore();
}

function drawGameCamera(T: Rt): void {
  if (!game) return;
  const s = game.state();
  const blink = performance.now() / 1000;
  for (const f of s.fireflies) {
    if (f.caught) continue;
    sprite(T, f.position, 0.12, (u, v, rp) => {
      const a = 0.75 + 0.25 * Math.sin(blink * 6 + f.id);
      const gr = cctx.createRadialGradient(u, v, 0, u, v, rp);
      gr.addColorStop(0, `rgba(255,255,200,${a})`);
      gr.addColorStop(0.25, `rgba(220,255,90,${a})`);
      gr.addColorStop(1, 'rgba(160,255,60,0)');
      cctx.fillStyle = gr;
      cctx.fillRect(u - rp, v - rp, 2 * rp, 2 * rp);
    });
  }
  if (s.robot) {
    const rb = s.robot;
    sprite(T, [rb.position[0], 0.06, rb.position[2]], 0.17, (u, v, rp) => {
      cctx.fillStyle = '#374151';
      cctx.beginPath();
      cctx.ellipse(u, v, rp, rp * 0.55, 0, 0, 2 * Math.PI);
      cctx.fill();
      cctx.strokeStyle = '#9ca3af';
      cctx.lineWidth = Math.max(1, rp * 0.1);
      cctx.stroke();
      cctx.fillStyle = rb.chasing ? '#ef4444' : '#22c55e';
      cctx.beginPath();
      cctx.arc(u, v - rp * 0.2, Math.max(1.5, rp * 0.12), 0, 2 * Math.PI);
      cctx.fill();
    });
  }
  const pet = s.pet;
  sprite(T, [pet.position[0], 0.16, pet.position[2]], 0.16, (u, v, rp) => {
    cctx.globalAlpha = pet.stunnedS > 0 && Math.sin(blink * 20) > 0 ? 0.4 : 1;
    cctx.fillStyle = '#f97316';
    cctx.beginPath();
    cctx.moveTo(u - rp * 0.8, v - rp * 0.4);
    cctx.lineTo(u - rp * 0.55, v - rp * 1.05);
    cctx.lineTo(u - rp * 0.15, v - rp * 0.6);
    cctx.moveTo(u + rp * 0.8, v - rp * 0.4);
    cctx.lineTo(u + rp * 0.55, v - rp * 1.05);
    cctx.lineTo(u + rp * 0.15, v - rp * 0.6);
    cctx.fill();
    cctx.beginPath();
    cctx.arc(u, v, rp * 0.75, 0, 2 * Math.PI);
    cctx.fill();
    cctx.fillStyle = '#111';
    cctx.beginPath();
    cctx.arc(u - rp * 0.28, v - rp * 0.1, rp * 0.09, 0, 2 * Math.PI);
    cctx.arc(u + rp * 0.28, v - rp * 0.1, rp * 0.09, 0, 2 * Math.PI);
    cctx.fill();
  });
}

function drawGamePlan(X: (x: number) => number, Z: (z: number) => number, s: number): void {
  if (!game) return;
  const st = game.state();
  if (st.pet.path.length > 1) {
    pctx.strokeStyle = '#f97316';
    pctx.setLineDash([5, 4]);
    pctx.lineWidth = 2;
    pctx.beginPath();
    st.pet.path.forEach((p, i) => (i ? pctx.lineTo(X(p[0]), Z(p[1])) : pctx.moveTo(X(p[0]), Z(p[1]))));
    pctx.stroke();
    pctx.setLineDash([]);
  }
  for (const f of st.fireflies) {
    if (f.caught) continue;
    pctx.fillStyle = 'rgba(190,255,80,0.25)';
    pctx.beginPath();
    pctx.arc(X(f.position[0]), Z(f.position[2]), 0.18 * s, 0, 2 * Math.PI);
    pctx.fill();
    pctx.fillStyle = '#ecfccb';
    pctx.beginPath();
    pctx.arc(X(f.position[0]), Z(f.position[2]), 3, 0, 2 * Math.PI);
    pctx.fill();
  }
  if (st.robot) {
    pctx.fillStyle = st.robot.chasing ? '#ef4444' : '#9ca3af';
    pctx.beginPath();
    pctx.arc(X(st.robot.position[0]), Z(st.robot.position[2]), 0.17 * s, 0, 2 * Math.PI);
    pctx.fill();
  }
  pctx.fillStyle = '#f97316';
  pctx.beginPath();
  pctx.arc(X(st.pet.position[0]), Z(st.pet.position[2]), 0.15 * s, 0, 2 * Math.PI);
  pctx.fill();
}

/** Canvas pixel of a mouse/touch event. */
function canvasPx(cv: HTMLCanvasElement, e: MouseEvent): [number, number] {
  const r = cv.getBoundingClientRect();
  return [((e.clientX - r.left) / r.width) * cv.width, ((e.clientY - r.top) / r.height) * cv.height];
}

function sendPet(x: number, z: number): void {
  if (!game || game.state().status !== 'playing') return;
  if (!game.goTo(x, z)) {
    gameMsg = 'Туда не пройти';
    gameMsgUntil = performance.now() + 1200;
  }
}

planCanvas.addEventListener('click', (e) => {
  const [px, py] = canvasPx(planCanvas, e);
  sendPet((px - planCanvas.width / 2) / planScale, (py - planCanvas.height / 2) / planScale - 0.5);
});
camCanvas.addEventListener('click', (e) => {
  // A tap on the picture: the ray through that pixel down to the floor (y = 0), as on the phone.
  const T = last?.T;
  if (!T) return;
  const [x, y] = canvasPx(camCanvas, e);
  const d = mvec(mT(T.R), [(x - Kfull.cx) / Kfull.fx, (y - Kfull.cy) / Kfull.fy, 1]);
  const o = cameraCenter(T);
  if (d[1] >= -1e-6) return;
  const t = -o[1] / d[1];
  sendPet(o[0] + t * d[0], o[2] + t * d[2]);
});
$('game').addEventListener('click', startGame);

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
$('arrange').addEventListener('click', () => {
  arrange();
  if (!running && last) {
    // Paused or finished: redraw the last picture with the items.
    drawCamera(last.img, last.T);
    drawPlan(last.gt);
    statusEl.textContent = lastStatus + arrangedText() + gameText();
  }
  ($('arrange') as HTMLButtonElement).textContent = 'Расставить заново';
});
$('style').addEventListener('change', () => {
  $('aiRow').hidden = ($('style') as HTMLSelectElement).value !== 'claude';
  if (arranged) $('arrange').click();
});

// «Свой стиль»: Claude writes the hints. The key lives only in this tab (sessionStorage) and goes only to api.anthropic.com.
const keyInput = $('apikey') as HTMLInputElement;
keyInput.value = sessionStorage.getItem('armap-anthropic-key') ?? '';
const showNote = (text: string) => {
  aiNote = text;
  if (!running) statusEl.textContent = lastStatus + (arranged ? arrangedText() : `\n${text}`);
};
$('ask').addEventListener('click', async () => {
  const key = keyInput.value.trim();
  const wish = ($('wish') as HTMLInputElement).value.trim();
  if (!key) return showNote('Вставьте ключ Anthropic API.');
  if (!geometry) return showNote('Комната ещё не найдена: запустите демо и подождите, пока появятся стены.');
  sessionStorage.setItem('armap-anthropic-key', key);
  const btn = $('ask') as HTMLButtonElement;
  btn.disabled = true;
  showNote('ИИ думает…');
  try {
    const r = await claudeArrangeHints(roomWithGift(geometry), ITEMS, wish, { apiKey: key });
    STYLES.claude = r.hints;
    const name = (id: string) => ITEMS.find((i) => i.id === id)?.name ?? id;
    const said = r.hints.map((h) => [name(h.id), h.skip ? 'не ставить' : '', h.kind ? ({ wall: 'у стены', corner: 'в угол', center: 'в середину', floor: 'в сторону' } as const)[h.kind] : '', h.wall !== undefined ? `стена ${h.wall}` : '', h.near ? `рядом с: ${name(h.near)}` : '', h.face ? `лицом к: ${name(h.face)}` : ''].filter(Boolean).join(' ')).join('; ');
    aiNote = `ИИ (${r.model}): ${said || 'без подсказок'}` + (r.warnings.length ? ` · отброшено: ${r.warnings.join('; ')}` : '');
    $('arrange').click();
  } catch (e) {
    const status = (e as { status?: number }).status;
    showNote(status === 401 ? 'Ключ не подошёл (401).' : status === 429 ? 'Слишком много запросов (429), попробуйте позже.' : `Ошибка запроса к ИИ: ${(e as Error).message}`);
  } finally {
    btn.disabled = false;
  }
});
reset();
step();
