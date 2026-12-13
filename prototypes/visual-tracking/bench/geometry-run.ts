/**
 * SYNTHETIC room-geometry bench: the tracker maps a rendered room, then
 * src/room-geometry.ts turns its map into floor, walls, obstacles and free
 * floor; everything is compared with the true room.
 *
 *   npm run geobench                    # walk-3m (empty room) and furnished (sofa + table)
 *   npm run geobench -- furnished
 *
 * Truth: room x ±3, z −4..3, height 2.6 (sim/scene.ts room()); furniture boxes
 * below. The map frame is the world frame (marker at the origin, yaw 0).
 * NOT a phone measurement: ideal pinhole, textured surfaces.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { scenario, MARKER_ID, MARKER_SIZE_M, type Scenario } from '../sim/scenarios.ts';
import { floorMarker, movingBox, room } from '../sim/scene.ts';
import { runScenario } from '../sim/runner.ts';
import { buildRoomGeometry, floorSpot, type RoomGeometry } from '../src/room-geometry.ts';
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

function furnished(): Scenario {
  const s = scenario('walk-3m');
  const still = () => [0, 0, 0] as Vec3;
  return {
    ...s,
    name: 'furnished',
    description: 'walk-3m in the same room with a sofa and a table',
    scene: {
      quads: [floorMarker(MARKER_ID, MARKER_SIZE_M), ...room({ seed: 3 }), ...FURNITURE.flatMap((b, i) => movingBox(b.min, b.size, 40 + i, still))],
      background: 128,
    },
  };
}

const args = process.argv.slice(2);
const names = args.filter((a) => !a.startsWith('--'));
const RUNS = names.length ? names : ['walk-3m', 'furnished'];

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
  };
}

const rows: ReturnType<typeof evaluate>[] = [];
for (const n of RUNS) {
  const s = n === 'furnished' ? furnished() : scenario(n);
  const boxes = n === 'furnished' ? FURNITURE : [];
  let snap: ReturnType<import('../src/tracker.ts').VisualTracker['mapSnapshot']> | null = null;
  runScenario(s, { fps: 15, onTracker: (t) => (snap = t.mapSnapshot()) });
  const pts = snap!.landmarks.map((l) => ({ X: l.X, seen: l.seen }));
  const t0 = performance.now();
  const g = buildRoomGeometry(pts, { floorY: 0 });
  const ms = performance.now() - t0;
  const r = evaluate(n, g, boxes, ms);
  rows.push(r);
  console.log(JSON.stringify(r));
  if (args.includes("--dump")) console.log(JSON.stringify(g.obstacles));
}

const date = new Date().toISOString().slice(0, 10);
const dir = join(import.meta.dirname, 'results');
mkdirSync(dir, { recursive: true });
const base = join(dir, `geometry-synthetic-${date}`);
writeFileSync(`${base}.json`, JSON.stringify({ kind: 'SYNTHETIC room-geometry bench', rows }, null, 2) + '\n');
const f = (x: number | null | undefined, d = 1) => (x === null || x === undefined ? '—' : x.toFixed(d));
const md = [
  `# Синтетика: геометрия комнаты по карте трекинга (${date})`,
  '',
  'НЕ телефоны. Комната x ±3 м, z −4..3 м, высота 2,6 м; в «furnished» добавлены диван 0,7×1,6×0,45 м и стол 0,8×0,5×0,7 м. Трекер идёт по маршруту walk-3m (15 кадров/с), потом `buildRoomGeometry` строит геометрию по его карте.',
  '',
  '| Сценарий | Точек | Пол, см | Потолок, см | Стены найдено (ошибка, см / °) | Ложные стены | Препятствия (IoU, высота см) | Ложные препятствия | «Свободно» верно | Найдено занятых | Неизвестно | Время, мс |',
  '|---|---|---|---|---|---|---|---|---|---|---|---|',
  ...rows.map(
    (r) =>
      `| ${r.scenario} | ${r.points.used}/${r.points.total} | ${f(r.floorErrCm)} | ${f(r.ceilingErrCm)} | ${r.walls.map((w) => ('offsetCm' in w ? `${w.wall}: ${f(w.offsetCm)}/${f(w.angleDeg)}` : `${w.wall}: нет`)).join('; ')} | ${r.falseWalls} | ${r.obstacles.map((o) => `${o.box}: ${o.found ? `${f(o.iou, 2)}, ${f(o.heightErrCm)}` : 'нет'}`).join('; ') || '—'} | ${r.falseObstacles} | ${f(r.spots.freePrecision === null ? null : r.spots.freePrecision * 100, 0)} % | ${f(r.spots.blockedRecall === null ? null : r.spots.blockedRecall * 100, 0)} % | ${f(r.spots.unknownShare * 100, 0)} % | ${f(r.buildMs)} |`,
  ),
  '',
].join('\n');
writeFileSync(`${base}.md`, md);
console.log(`→ ${base}.md`);
