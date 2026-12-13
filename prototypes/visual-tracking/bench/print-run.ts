/**
 * SYNTHETIC bench: two ways to find a saved place again without the marker.
 *
 *   A. Map relocalisation (this platform): the first visit's map (map-draft-v1,
 *      3D points + descriptors) is loaded into the tracker; the tracker poses
 *      the camera against it.
 *   B. Place print (harvested from Virtual World): ONE saved camera view
 *      (corners + descriptors + pose, no 3D) and a metric world tracker on the
 *      second visit (ARCore-like: gravity-aligned, metres, its own origin and
 *      heading, pose noise 5 mm / 0.2°).
 *
 * Second visits start at growing distance/angle from where the first visit
 * looked, walk 0.8 m sideways in 4 s. Error = camera position error in the
 * map frame over posed frames. NOT phones.
 *
 *   npm run printbench
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { scenario, type Scenario } from '../sim/scenarios.ts';
import { Trajectory } from '../sim/trajectory.ts';
import { renderGray } from '../sim/scene.ts';
import { relocalizeFromDraft, runAndBuild, SYNTHETIC_DRAFT } from './map-metrics.ts';
import { scaleIntrinsics, type Intrinsics } from '../src/camera.ts';
import { downsample, makeGray } from '../src/image.ts';
import { cameraCenter, expSO3, mmul, rtCompose, rtInverse, vnorm, vsub, type Rt, type Vec3 } from '../src/geometry.ts';
import { camFromMapVia, makePlacePrint, placePrintBytes, PrintRelocalizer, type PlacePrint } from '../src/place-print.ts';

const W = 640;
const H = 480;
const f = W / 2 / Math.tan(((65 * Math.PI) / 180) / 2);
const Kfull: Intrinsics = { fx: f, fy: f, cx: (W - 1) / 2, cy: (H - 1) / 2, width: W, height: H };
const K = scaleIntrinsics(Kfull, W / 2, H / 2);
const FPS = 10;
/** Scales for the multi-scale variant of map relocalisation (A2). */
const MULTI = [0.64, 0.8, 1, 1.25, 1.56];

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const r = rng(7);
const gauss = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());

function halfImage(gt: Rt, s: Scenario, t: number) {
  const img = renderGray(Kfull, gt, s.scene, { t, noise: 2, rng: r });
  const g = makeGray(W, H);
  for (let k = 0; k < img.length; k++) g.d[k] = img[k]!;
  return downsample(g);
}

const base = scenario('walk-3m');
const H0 = 1.32;
/** Second visits: where they start, what they look at, and a 0.8 m side step. */
const VISITS: { name: string; eye: Vec3; target: Vec3 }[] = [
  { name: 'рядом (как в mapbench)', eye: [-0.25, H0, 1.15], target: [0, 0, -0.5] },
  { name: '1 м в сторону и назад', eye: [0.8, 1.4, 2.0], target: [0, 0.3, -1] },
  { name: '2 м назад', eye: [-0.6, 1.3, 2.7], target: [0, 0.3, -1] },
  { name: 'сбоку, ~45°', eye: [2.0, 1.3, 0.6], target: [-0.6, 0.4, -1.6] },
  { name: 'другая стена', eye: [-2.0, 1.3, -1.0], target: [2.0, 0.6, -2.5] },
];

function visit(v: (typeof VISITS)[number]): Scenario {
  const side: Vec3 = [0.8, 0, 0];
  return {
    name: v.name,
    description: 'second visit, marker removed',
    scene: { ...base.scene, quads: base.scene.quads.slice(1) },
    traj: new Trajectory([
      { t: 0, eye: v.eye, target: v.target },
      { t: 4, eye: [v.eye[0] + side[0], v.eye[1], v.eye[2] + side[2]], target: v.target },
    ]),
    expect: { initializes: false },
  };
}

// First visit: map draft (method A) and one print at t = 1 s (method B).
const t0 = performance.now();
let printPose: Rt | null = null;
let printGt: Rt | null = null;
const PRINT_T_MS = 1000;
const { builder } = runAndBuild(base, {
  fps: 15,
  onFrame: (fr) => {
    if (!printPose && fr.tMs >= PRINT_T_MS && fr.out.camFromMap) {
      printPose = fr.out.camFromMap; // the tracker's own pose (marker in view), not ground truth
      printGt = fr.gt;
    }
  },
});
const { draft } = builder.toDraft(SYNTHETIC_DRAFT);
const draftBytes = Buffer.byteLength(JSON.stringify(draft));
const print: PlacePrint = makePlacePrint(halfImage(printGt!, base, PRINT_T_MS / 1000), K, printPose!);
console.error(`first visit: ${((performance.now() - t0) / 1000).toFixed(0)} s, draft ${(draftBytes / 1024).toFixed(0)} KB, print ${(placePrintBytes(print) / 1024).toFixed(1)} KB (${print.pts.length / 2} corners)`);

// The live world of method B: unknown heading and origin.
const worldFromMap: Rt = { R: expSO3([0, 0.7, 0]), t: [1.2, 0, -0.4] };
const mapFromWorld = rtInverse(worldFromMap);

interface Row {
  visit: string;
  startDistM: number;
  a: { firstS: number | null; posed: number; frames: number; medianErrCm: number | null };
  a2: Row['a'];
  b: { firstS: number | null; posed: number; frames: number; medianErrCm: number | null; yawErrDeg: number | null; ms: number };
}
const rows: Row[] = [];
const quantile = (xs: number[], q: number) => (xs.length ? [...xs].sort((x, y) => x - y)[Math.min(xs.length - 1, Math.floor(q * xs.length))]! : NaN);
for (const v of VISITS) {
  const s = visit(v);
  const startDistM = vnorm(vsub(cameraCenter(s.traj.at(0)), cameraCenter(printGt!)));
  const ra = relocalizeFromDraft(draft, s, { fps: FPS, tracker: { priorRelocScales: [1] } });
  const rm = relocalizeFromDraft(draft, s, { fps: FPS, tracker: { priorRelocScales: MULTI } });
  // B
  const reloc = new PrintRelocalizer([print]);
  let firstS: number | null = null;
  let fix: ReturnType<PrintRelocalizer['addFrame']>['fix'] = null;
  const errs: number[] = [];
  let frames = 0;
  let ms = 0;
  for (let i = 0; i <= 4 * FPS; i++) {
    const t = i / FPS;
    const gt = s.traj.at(t);
    const noisy: Rt = { R: mmul(expSO3([gauss() * 0.0035, gauss() * 0.0035, gauss() * 0.0035]), gt.R), t: gt.t };
    const camFromWorld = rtCompose(noisy, mapFromWorld);
    camFromWorld.t = [camFromWorld.t[0] + gauss() * 0.005, camFromWorld.t[1] + gauss() * 0.005, camFromWorld.t[2] + gauss() * 0.005];
    frames++;
    const g = halfImage(gt, s, t);
    if (!fix) {
      const c0 = performance.now();
      const out = reloc.addFrame(g, K, camFromWorld);
      ms += performance.now() - c0;
      if (out.fix) {
        fix = out.fix;
        firstS = t;
      }
    }
    if (fix) errs.push(vnorm(vsub(cameraCenter(camFromMapVia(fix, camFromWorld)), cameraCenter(gt))));
  }
  const yawErrDeg = fix ? Math.abs((((fix.yaw - 0.7) * 180) / Math.PI + 540) % 360 - 180) : null;
  const row: Row = {
    visit: v.name,
    startDistM,
    a: { firstS: ra.firstPoseFrame === null ? null : ra.firstPoseFrame / FPS, posed: ra.posedFrames, frames: ra.frames, medianErrCm: ra.posedFrames ? ra.medianPosErrM * 100 : null },
    a2: { firstS: rm.firstPoseFrame === null ? null : rm.firstPoseFrame / FPS, posed: rm.posedFrames, frames: rm.frames, medianErrCm: rm.posedFrames ? rm.medianPosErrM * 100 : null },
    b: { firstS, posed: errs.length, frames, medianErrCm: errs.length ? quantile(errs, 0.5) * 100 : null, yawErrDeg, ms },
  };
  rows.push(row);
  console.log(JSON.stringify(row));
}

const date = new Date().toISOString().slice(0, 10);
const dir = join(import.meta.dirname, 'results');
mkdirSync(dir, { recursive: true });
const fx = (x: number | null, d = 1) => (x === null || Number.isNaN(x) ? '—' : x.toFixed(d));
writeFileSync(join(dir, `print-reloc-synthetic-${date}.json`), JSON.stringify({ kind: 'SYNTHETIC place print vs map relocalisation', draftBytes, printBytes: placePrintBytes(print), rows }, null, 2) + '\n');
writeFileSync(
  join(dir, `print-reloc-synthetic-${date}.md`),
  [
    `# Синтетика: поиск сохранённого места без метки (${date})`,
    '',
    'НЕ телефоны. A: релокализация по карте первого визита (map-draft-v1, точки + дескрипторы). A2: то же, но живой кадр ищется в 5 масштабах (0,64–1,56): `priorRelocScales`, теперь это поведение по умолчанию при поиске загруженной карты до первой позы. B: «отпечаток места» из Virtual World: один сохранённый кадр (углы + дескрипторы + поза) и метрический трекер мира во втором визите (как ARCore: своя точка отсчёта и курс, шум позы 5 мм / 0,2°). Второй визит: 4 с, шаг 0,8 м вбок, 10 кадров/с.',
    '',
    `Размер: карта ${(draftBytes / 1024).toFixed(0)} КБ (JSON), отпечаток ${(placePrintBytes(print) / 1024).toFixed(1)} КБ (${print.pts.length / 2} углов).`,
    '',
    '| Второй визит | От кадра отпечатка, м | A: первая поза, с | A: кадров с позой | A: ошибка, см | A2 (5 масштабов): первая поза, с | A2: кадров с позой | A2: ошибка, см | B: первая поза, с | B: кадров с позой | B: ошибка, см | B: ошибка курса, ° | B: вычисления до ответа, мс |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...rows.map((x) => `| ${x.visit} | ${fx(x.startDistM)} | ${fx(x.a.firstS)} | ${x.a.posed}/${x.a.frames} | ${fx(x.a.medianErrCm)} | ${fx(x.a2.firstS)} | ${x.a2.posed}/${x.a2.frames} | ${fx(x.a2.medianErrCm)} | ${fx(x.b.firstS)} | ${x.b.posed}/${x.b.frames} | ${fx(x.b.medianErrCm)} | ${fx(x.b.yawErrDeg, 2)} | ${fx(x.b.ms, 0)} |`),
    '',
  ].join('\n'),
);
