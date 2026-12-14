/**
 * SYNTHETIC bench: do two phones agree on where things are?
 *
 * Phone A scans the room (walk-3m, marker on the floor) and shares its map
 * (map-draft-v1). Phone B — a different camera (field of view), starting
 * elsewhere, marker removed — loads that map and relocalises. Both then use
 * the same map frame, so an anchor placed by A is shown by B at the place B's
 * pose says. The disagreement is B's camera position error in A's map frame
 * (A's map frame = ground truth here). A second case: B sees the marker
 * itself (no shared map), the disagreement is then B's marker pose error.
 * NOT phones.
 *
 *   npm run multibench
 *   npm run multibench -- --cache /tmp/mb     # keep A's map between runs
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { scenario, type Scenario } from '../sim/scenarios.ts';
import { Trajectory } from '../sim/trajectory.ts';
import { runScenario } from '../sim/runner.ts';
import { relocalizeFromDraft, runAndBuild, SYNTHETIC_DRAFT } from './map-metrics.ts';
import { cameraCenter, vnorm, vsub, type Vec3 } from '../src/geometry.ts';
import type { MapDraftV1 } from '../src/mapping.ts';

const base = scenario('walk-3m');
const A_HFOV = 65;
/** Phone B cameras: narrower, the same, wider than A (typical phone main cameras 60–75°). */
const B_HFOV = [55, 65, 75];
/** Phone B camera resolution (render; tracking runs at half): A uses 640 × 480. */
const B_RES: [number, number][] = [[640, 480], [480, 360], [960, 720]];
const VISITS: { name: string; eye: Vec3; target: Vec3 }[] = [
  { name: 'рядом с местом A', eye: [-0.25, 1.32, 1.15], target: [0, 0, -0.5] },
  { name: '1,2 м в стороне', eye: [0.8, 1.4, 2.0], target: [0, 0.3, -1] },
  { name: 'сбоку ~45°', eye: [2.0, 1.3, 0.6], target: [-0.6, 0.4, -1.6] },
];

function visit(v: (typeof VISITS)[number]): Scenario {
  return {
    name: v.name,
    description: 'phone B, marker removed',
    scene: { ...base.scene, quads: base.scene.quads.slice(1) },
    traj: new Trajectory([
      { t: 0, eye: v.eye, target: v.target },
      { t: 4, eye: [v.eye[0] + 0.8, v.eye[1], v.eye[2]], target: v.target },
    ]),
    expect: { initializes: false },
  };
}

const cacheAt = process.argv.indexOf('--cache');
const cacheFile = cacheAt >= 0 ? join(process.argv[cacheAt + 1]!, 'phone-a.json') : null;
let draft: MapDraftV1;
if (cacheFile && existsSync(cacheFile)) draft = JSON.parse(readFileSync(cacheFile, 'utf8'));
else {
  const { builder } = runAndBuild(base, { fps: 15, hfovDeg: A_HFOV });
  draft = builder.toDraft(SYNTHETIC_DRAFT).draft;
  if (cacheFile) {
    mkdirSync(dirname(cacheFile), { recursive: true });
    writeFileSync(cacheFile, JSON.stringify(draft));
  }
}
console.error(`phone A map: ${draft.landmarks.length} points`);

interface Row {
  hfov: number;
  res: string;
  visit: string;
  firstS: number | null;
  posed: number;
  frames: number;
  medianCm: number | null;
}
const rows: Row[] = [];
const cases: [number, [number, number]][] = [...B_HFOV.map((h) => [h, B_RES[0]!] as [number, [number, number]]), ...B_RES.slice(1).map((r) => [65, r] as [number, [number, number]])];
for (const [h, [w, hh]] of cases)
  for (const v of VISITS) {
    const r = relocalizeFromDraft(draft, visit(v), { fps: 10, hfovDeg: h, width: w, height: hh });
    const row = { hfov: h, res: `${w}×${hh}`, visit: v.name, firstS: r.firstPoseMs === null ? null : r.firstPoseMs / 1000, posed: r.posedFrames, frames: r.frames, medianCm: r.posedFrames ? r.medianPosErrM * 100 : null };
    rows.push(row);
    console.error(JSON.stringify(row));
  }

// Phone B with the marker in view, no shared map: walk-1m at each field of view.
const markerRows: { hfov: number; medianCm: number; maxCm: number }[] = [];
for (const h of B_HFOV) {
  const run = runScenario(scenario('walk-1m'), { fps: 10, hfovDeg: h, maxSeconds: 8 });
  const e = run.frames.filter((f) => f.out.camFromMap).map((f) => vnorm(vsub(cameraCenter(f.out.camFromMap!), cameraCenter(f.gt)))).sort((a, b) => a - b);
  markerRows.push({ hfov: h, medianCm: e[e.length >> 1]! * 100, maxCm: e[e.length - 1]! * 100 });
  console.error(JSON.stringify(markerRows.at(-1)));
}

const date = new Date().toISOString().slice(0, 10);
const dir = join(import.meta.dirname, 'results');
mkdirSync(dir, { recursive: true });
const fx = (x: number | null, d = 1) => (x === null || Number.isNaN(x) ? '—' : x.toFixed(d));
writeFileSync(join(dir, `multidevice-synthetic-${date}.json`), JSON.stringify({ kind: 'SYNTHETIC two-phone agreement', aHfov: A_HFOV, aPoints: draft.landmarks.length, rows, markerRows }, null, 2) + '\n');
writeFileSync(
  join(dir, `multidevice-synthetic-${date}.md`),
  [
    `# Синтетика: согласие двух телефонов о координатах (${date})`,
    '',
    `НЕ телефоны. Телефон A (угол обзора ${A_HFOV}°) снимает комнату с маркером (walk-3m) и отдаёт карту (map-draft-v1, ${draft.landmarks.length} точек). Телефон B с другим углом обзора или разрешением начинает в другом месте без маркера, загружает карту и находит себя. Расхождение = ошибка положения камеры B в системе карты A: на столько B покажет якорь A не на своём месте.`,
    '',
    '| угол обзора B | разрешение B | где начинает B | первая поза, с | кадров с позой | расхождение, медиана, см |',
    '|---|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.hfov}° | ${r.res} | ${r.visit} | ${fx(r.firstS)} | ${r.posed}/${r.frames} | ${fx(r.medianCm)} |`),
    '',
    'Без общей карты, оба по маркеру (walk-1m, 8 с): расхождение = ошибка позы B по маркеру.',
    '',
    '| угол обзора B | медиана, см | максимум, см |',
    '|---|---|---|',
    ...markerRows.map((r) => `| ${r.hfov}° | ${fx(r.medianCm)} | ${fx(r.maxCm)} |`),
    '',
  ].join('\n'),
);
console.error(`wrote ${join(dir, `multidevice-synthetic-${date}`)}.{json,md}`);
