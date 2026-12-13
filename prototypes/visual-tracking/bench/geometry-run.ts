/**
 * SYNTHETIC room-geometry bench: the tracker maps a rendered room, then
 * src/room-geometry.ts turns its map into floor, walls, obstacles and free
 * floor; everything is compared with the true room.
 *
 *   npm run geobench                    # walk-3m (empty room) and furnished (sofa + table)
 *   npm run geobench -- furnished
 *   npm run geobench -- --cache /tmp/geo   # keep/reuse the tracker maps (geometry-only reruns)
 *
 * Truth: room x ±3, z −4..3, height 2.6 (sim/scene.ts room()); furniture boxes
 * below. The map frame is the world frame (marker at the origin, yaw 0).
 * NOT a phone measurement: ideal pinhole, textured surfaces.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { scenario, MARKER_ID, MARKER_SIZE_M, type Scenario } from '../sim/scenarios.ts';
import { floorMarker, movingBox, room } from '../sim/scene.ts';
import { runScenario } from '../sim/runner.ts';
import { buildRoomGeometry, floorSpot, FREE, OBSTACLE, OUTSIDE, type RoomGeometry } from '../src/room-geometry.ts';
import { buildNavGrid, findPath } from '../src/room-nav.ts';
import { roomChanges } from '../src/room-changes.ts';
import type { Vec3 } from '../src/geometry.ts';

interface Box {
  name: string;
  min: Vec3;
  size: Vec3;
}
const FURNITURE: Box[] = [
  { name: 'sofa', min: [-2.8, 0, -2.6], size: [0.7, 0.45, 1.6] },
  { name: 'table', min: [0.3, 0, -3.4], size: [0.8, 0.7, 0.5] },
];
const TRUE_WALLS = [
  { name: 'x=+3', n: [-1, 0] as [number, number], d: -3 },
  { name: 'x=-3', n: [1, 0] as [number, number], d: -3 },
  { name: 'z=-4', n: [0, 1] as [number, number], d: -4 },
  { name: 'z=+3', n: [0, -1] as [number, number], d: -3 },
];

/** The same room on a later visit: the sofa moved to the right side, the table stayed. */
const MOVED: Box[] = [{ name: 'sofa', min: [1.6, 0, -2.4], size: [0.7, 0.45, 1.6] }, FURNITURE[1]!];

function furnished(boxes: Box[] = FURNITURE, name = 'furnished'): Scenario {
  const s = scenario('walk-3m');
  const still = () => [0, 0, 0] as Vec3;
  return {
    ...s,
    name,
    description: 'walk-3m in the same room with a sofa and a table',
    scene: {
      quads: [floorMarker(MARKER_ID, MARKER_SIZE_M), ...room({ seed: 3 }), ...boxes.flatMap((b, i) => movingBox(b.min, b.size, 40 + i, still))],
      background: 128,
    },
  };
}

const args = process.argv.slice(2);
const cacheAt = args.indexOf('--cache');
const cacheDir = cacheAt >= 0 ? args[cacheAt + 1]! : null;
const names = args.filter((a, i) => !a.startsWith('--') && !(cacheAt >= 0 && i === cacheAt + 1));
const RUNS = names.length ? names : ['walk-3m', 'furnished', 'moved'];

const inBox = (b: Box, x: number, z: number, m = 0) => x >= b.min[0] - m && x <= b.min[0] + b.size[0] + m && z >= b.min[2] - m && z <= b.min[2] + b.size[2] + m;
const iou2 = (a: [number, number, number, number], b: [number, number, number, number]) => {
  const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
  const iz = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const i = ix * iz;
  return i / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i);
};

function evaluate(name: string, g: RoomGeometry, boxes: Box[], ms: number) {
  const walls = TRUE_WALLS.map((t) => {
    const m = g.walls.find((w) => w.normal[0] * t.n[0] + w.normal[1] * t.n[1] > Math.cos((10 * Math.PI) / 180));
    return m
      ? { wall: t.name, found: true, offsetCm: Math.abs(m.d - t.d) * 100, angleDeg: (Math.acos(Math.min(1, m.normal[0] * t.n[0] + m.normal[1] * t.n[1])) * 180) / Math.PI, points: m.points }
      : { wall: t.name, found: false };
  });
  const falseWalls = g.walls.filter((w) => !TRUE_WALLS.some((t) => w.normal[0] * t.n[0] + w.normal[1] * t.n[1] > Math.cos((10 * Math.PI) / 180) && Math.abs(w.d - t.d) < 0.15)).length;
  const obs = boxes.map((b) => {
    const tb: [number, number, number, number] = [b.min[0], b.min[2], b.min[0] + b.size[0], b.min[2] + b.size[2]];
    let best: { iou: number; hCm: number } | null = null;
    for (const o of g.obstacles) {
      const iou = iou2(tb, [o.min[0], o.min[2], o.max[0], o.max[2]]);
      if (!best || iou > best.iou) best = { iou, hCm: Math.abs(o.max[1] - (b.min[1] + b.size[1])) * 100 };
    }
    return { box: b.name, found: !!best && best.iou > 0.25, iou: best?.iou ?? 0, heightErrCm: best?.hCm ?? null };
  });
  const falseObstacles = g.obstacles.filter((o) => !boxes.some((b) => iou2([b.min[0], b.min[2], b.min[0] + b.size[0], b.min[2] + b.size[2]], [o.min[0], o.min[2], o.max[0], o.max[2]]) > 0.05)).length;
  // Free-floor answers on a 0.2 m lattice inside the room, radius 0.25 m.
  let saidFree = 0;
  let saidFreeWrong = 0;
  let blockedTrue = 0;
  let blockedCaught = 0;
  let unknown = 0;
  let total = 0;
  for (let x = -2.9; x <= 2.9; x += 0.2)
    for (let z = -3.9; z <= 2.9; z += 0.2) {
      const r = 0.25;
      const trulyBlocked = boxes.some((b) => inBox(b, x, z, r)) || x + r > 3 || x - r < -3 || z - r < -4 || z + r > 3;
      const a = floorSpot(g, x, z, r);
      total++;
      if (a === 'unknown') unknown++;
      if (a === 'free') {
        saidFree++;
        if (trulyBlocked) saidFreeWrong++;
      }
      if (trulyBlocked) {
        blockedTrue++;
        if (a === 'blocked') blockedCaught++;
      }
    }
  const nav = navEval(g, boxes);
  return {
    scenario: name,
    points: g.points,
    floorErrCm: g.floor ? Math.abs(g.floor.y) * 100 : null,
    ceilingErrCm: g.ceiling ? Math.abs(g.ceiling.y - 2.6) * 100 : null,
    walls,
    falseWalls,
    obstacles: obs,
    falseObstacles,
    spots: {
      freePrecision: saidFree ? 1 - saidFreeWrong / saidFree : null,
      blockedRecall: blockedTrue ? blockedCaught / blockedTrue : null,
      unknownShare: unknown / total,
      freeShare: saidFree / total,
    },
    buildMs: ms,
    nav,
  };
}

/** Agent radius for the navigation check (a pet), m. */
const AGENT_R = 0.15;
const NAV_PAIRS: [[number, number], [number, number]][] = [
  [[-2.2, 0.5], [-2.2, -3.4]], // along the left wall, past the sofa
  [[1.5, -3.6], [-1, -3.6]], // along the far wall, past the table
  [[2, 2], [-2, -3.5]], // across the room
  [[0, 0.8], [0.7, -2.8]], // to the front of the table
  [[-1.5, -2], [2.2, -1]], // from beside the sofa to the right side
];

/** The same room as a perfect geometry (true walls and boxes on the map's grid): the reference shortest path. */
function truthGeometry(g: RoomGeometry, boxes: Box[]): RoomGeometry | null {
  const gr = g.grid;
  if (!gr) return null;
  const cells = new Uint8Array(gr.cols * gr.rows);
  for (let j = 0; j < gr.rows; j++)
    for (let i = 0; i < gr.cols; i++) {
      const x = gr.x0 + (i + 0.5) * gr.cellM;
      const z = gr.z0 + (j + 0.5) * gr.cellM;
      cells[j * gr.cols + i] = x < -3 || x > 3 || z < -4 || z > 3 ? OUTSIDE : boxes.some((b) => inBox(b, x, z)) ? OBSTACLE : FREE;
    }
  const walls = TRUE_WALLS.map((w) => ({ normal: w.n, d: w.d, from: [0, 0] as [number, number], to: [0, 0] as [number, number], yMin: 0, yMax: 2.6, points: 0, rmsM: 0 }));
  return { ...g, walls, obstacles: [], grid: { ...gr, cells } };
}

function navEval(g: RoomGeometry, boxes: Box[]) {
  const nav = buildNavGrid(g, { agentRadiusM: AGENT_R });
  const tg = truthGeometry(g, boxes);
  const truthNav = tg ? buildNavGrid(tg, { agentRadiusM: AGENT_R }) : null;
  let found = 0;
  let collisions = 0;
  const ratios: number[] = [];
  let unknownShare = 0;
  for (const [a, b] of NAV_PAIRS) {
    const p = nav ? findPath(nav, a, b) : null;
    if (!p) continue;
    found++;
    unknownShare += p.unknownShare;
    // Collision: a point of the path closer than the agent radius minus 5 cm to a true box or wall.
    let hit = false;
    for (let q = 1; q < p.points.length && !hit; q++) {
      const [x0, z0] = p.points[q - 1]!;
      const [x1, z1] = p.points[q]!;
      const steps = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.02);
      for (let u = 0; u <= steps && !hit; u++) {
        const x = x0 + ((x1 - x0) * u) / steps;
        const z = z0 + ((z1 - z0) * u) / steps;
        const m = AGENT_R - 0.05;
        if (boxes.some((bx) => inBox(bx, x, z, m)) || x + m > 3 || x - m < -3 || z - m < -4 || z + m > 3) hit = true;
      }
    }
    if (hit) collisions++;
    const t = truthNav ? findPath(truthNav, a, b) : null;
    if (t) ratios.push(p.lengthM / t.lengthM);
    if (process.env.NAV_DEBUG) console.error(JSON.stringify({ a, b, len: p.lengthM, truth: t?.lengthM, pts: p.points.map((q) => q.map((v) => +v.toFixed(2))) }));
  }
  ratios.sort((x, y) => x - y);
  return {
    pairs: NAV_PAIRS.length,
    found,
    collisions,
    lengthRatioMedian: ratios.length ? ratios[ratios.length >> 1]! : null,
    lengthRatioMax: ratios.length ? ratios[ratios.length - 1]! : null,
    unknownShare: found ? unknownShare / found : null,
  };
}

const rows: ReturnType<typeof evaluate>[] = [];
const geos = new Map<string, RoomGeometry>();
for (const n of RUNS) {
  const s = n === 'furnished' ? furnished() : n === 'moved' ? furnished(MOVED, 'moved') : scenario(n);
  const boxes = n === 'furnished' ? FURNITURE : n === 'moved' ? MOVED : [];
  // --cache <dir>: keep the tracker's map per scenario, so geometry changes can be re-measured in seconds.
  const cacheFile = cacheDir ? join(cacheDir, `${n}.json`) : null;
  let pts: { X: Vec3; seen: number }[];
  if (cacheFile && existsSync(cacheFile)) pts = JSON.parse(readFileSync(cacheFile, 'utf8'));
  else {
    let snap: ReturnType<import('../src/tracker.ts').VisualTracker['mapSnapshot']> | null = null;
    runScenario(s, { fps: 15, onTracker: (t) => (snap = t.mapSnapshot()) });
    pts = snap!.landmarks.map((l) => ({ X: l.X, seen: l.seen }));
    if (cacheFile) {
      mkdirSync(cacheDir!, { recursive: true });
      writeFileSync(cacheFile, JSON.stringify(pts));
    }
  }
  const t0 = performance.now();
  const g = buildRoomGeometry(pts, { floorY: 0 });
  const ms = performance.now() - t0;
  geos.set(n, g);
  const r = evaluate(n, g, boxes, ms);
  rows.push(r);
  console.log(JSON.stringify(r));
  if (args.includes("--dump")) console.log(JSON.stringify(g.obstacles));
}

// Second visit: compare 'moved' with 'furnished' (same marker, same map frame).
let changes: Record<string, unknown> | null = null;
if (geos.has('furnished') && geos.has('moved')) {
  const c = roomChanges(geos.get('furnished')!, geos.get('moved')!)!;
  const centre = (r: { min: [number, number]; max: [number, number] }) => [(r.min[0] + r.max[0]) / 2, (r.min[1] + r.max[1]) / 2];
  const trueFrom = [FURNITURE[0]!.min[0] + FURNITURE[0]!.size[0] / 2, FURNITURE[0]!.min[2] + FURNITURE[0]!.size[2] / 2];
  const trueTo = [MOVED[0]!.min[0] + MOVED[0]!.size[0] / 2, MOVED[0]!.min[2] + MOVED[0]!.size[2] / 2];
  const sofa = c.moved.find((m) => Math.hypot(centre(m.from)[0]! - trueFrom[0]!, centre(m.from)[1]! - trueFrom[1]!) < 0.6);
  changes = {
    sofaMoveFound: !!sofa,
    fromErrCm: sofa ? Math.hypot(centre(sofa.from)[0]! - trueFrom[0]!, centre(sofa.from)[1]! - trueFrom[1]!) * 100 : null,
    toErrCm: sofa ? Math.hypot(centre(sofa.to)[0]! - trueTo[0]!, centre(sofa.to)[1]! - trueTo[1]!) * 100 : null,
    falseChanges: c.appeared.length + c.removed.length + c.moved.length - (sofa ? 1 : 0),
    comparedShare: c.comparedShare,
  };
  console.log(JSON.stringify({ changes, raw: c }));
}

const date = new Date().toISOString().slice(0, 10);
const dir = join(import.meta.dirname, 'results');
mkdirSync(dir, { recursive: true });
const base = join(dir, `geometry-synthetic-${date}`);
writeFileSync(`${base}.json`, JSON.stringify({ kind: 'SYNTHETIC room-geometry bench', rows, changes }, null, 2) + '\n');
const f = (x: number | null | undefined, d = 1) => (x === null || x === undefined ? '—' : x.toFixed(d));
const md = [
  `# Синтетика: геометрия комнаты по карте трекинга (${date})`,
  '',
  'НЕ телефоны. Комната x ±3 м, z −4..3 м, высота 2,6 м; в «furnished» добавлены диван 0,7×1,6×0,45 м и стол 0,8×0,5×0,7 м. Трекер идёт по маршруту walk-3m (15 кадров/с), потом `buildRoomGeometry` строит геометрию по его карте. Навигация: 5 пар точек, агент радиусом 15 см; «через мебель/стену» — путь подходит к настоящему предмету или стене ближе 10 см; длина сравнивается с путём по идеальной геометрии.',
  '',
  '| Сценарий | Точек | Пол, см | Потолок, см | Стены найдено (ошибка, см / °) | Ложные стены | Препятствия (IoU, высота см) | Ложные препятствия | «Свободно» верно | Найдено занятых | Неизвестно | Время, мс | Пути найдены | Пути через мебель/стену | Длина / идеальная (медиана, макс.) |',
  '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|',
  ...rows.map(
    (r) =>
      `| ${r.scenario} | ${r.points.used}/${r.points.total} | ${f(r.floorErrCm)} | ${f(r.ceilingErrCm)} | ${r.walls.map((w) => ('offsetCm' in w ? `${w.wall}: ${f(w.offsetCm)}/${f(w.angleDeg)}` : `${w.wall}: нет`)).join('; ')} | ${r.falseWalls} | ${r.obstacles.map((o) => `${o.box}: ${o.found ? `${f(o.iou, 2)}, ${f(o.heightErrCm)}` : 'нет'}`).join('; ') || '—'} | ${r.falseObstacles} | ${f(r.spots.freePrecision === null ? null : r.spots.freePrecision * 100, 0)} % | ${f(r.spots.blockedRecall === null ? null : r.spots.blockedRecall * 100, 0)} % | ${f(r.spots.unknownShare * 100, 0)} % | ${f(r.buildMs)} | ${r.nav.found}/${r.nav.pairs} | ${r.nav.collisions} | ${f(r.nav.lengthRatioMedian, 2)}, ${f(r.nav.lengthRatioMax, 2)} |`,
  ),
  '',
  ...(changes
    ? [
        '## Изменения между визитами (furnished → moved, диван переставлен на 4,4 м)',
        '',
        '| Диван «переехал» найден | Ошибка «откуда», см | Ошибка «куда», см | Ложные изменения | Сравнимая доля пола |',
        '|---|---|---|---|---|',
        `| ${changes.sofaMoveFound ? 'да' : 'нет'} | ${f(changes.fromErrCm as number | null)} | ${f(changes.toErrCm as number | null)} | ${changes.falseChanges} | ${f((changes.comparedShare as number) * 100, 0)} % |`,
        '',
      ]
    : []),
].join('\n');
writeFileSync(`${base}.md`, md);
console.log(`→ ${base}.md`);
