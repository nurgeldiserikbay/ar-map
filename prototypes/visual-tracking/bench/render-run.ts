/**
 * SYNTHETIC render-rate bench: what the player sees between tracking samples.
 *
 *   npm run renderbench                          # default scenarios, 15 and 24 Hz tracking
 *   npm run renderbench -- walk-1m --fps 15 --latency 40
 *
 * The tracker runs on rendered frames (sim/runner.ts) at the tracking rate;
 * each pose is handed to the game `latency` ms after its capture. The game
 * draws at 60 Hz over a live camera picture, so the reference for a render
 * frame at time r is the true camera pose at r. Strategies of
 * sdk/web/src/render-pose.ts are compared on the same tracker output:
 *   hold         latest sample as is (what a game does without the filter),
 *   interpolate  between the last two samples, one period late,
 *   predict      velocity prediction + correction blending (the SDK default),
 *   predict+gyro predict with rotation from the gyroscope (synthetic 60 Hz IMU
 *                of sim/imu.ts: noise, bias left in, 30 ms clock offset taken
 *                as known, each reading usable 5 ms after its instant).
 * Metrics per strategy: registration error (position cm, rotation °, mean and
 * p95) and jitter = RMS of the per-frame second difference of the drawn pose
 * minus that of the truth (mm and ° per frame²: steps and shakes, not lag).
 * NOT a phone measurement.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { scenario } from '../sim/scenarios.ts';
import { runScenario } from '../sim/runner.ts';
import { mapFromCameraGL } from '../src/geometry.ts';
import { simulateImu } from '../sim/imu.ts';
import { DEFAULT_SIM_IMU } from '../sim/imu.ts';
import { cameraFromDevice } from '../src/imu.ts';
import { cameraGyro } from '../src/runtime.ts';
import { RenderPoseFilter, quatLog, type RenderPoseMode } from '../../../sdk/web/src/render-pose.ts';
import { qMul, type Quat, type RigidPose, type Vec3 } from '../../../sdk/web/src/math.ts';

const args = process.argv.slice(2);
const opt = (k: string, d: string) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1]! : d;
};
const names = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1]!.startsWith('--')));
const SCEN = names.length ? names : ['walk-1m', 'fast-turn', 'walk-3m'];
const FPS = args.includes('--fps') ? [Number(opt('--fps', '15'))] : [15, 24];
const LATENCY = Number(opt('--latency', '40'));
const RENDER_HZ = 60;
type BenchMode = RenderPoseMode | 'predict+gyro';
const MODES: BenchMode[] = ['hold', 'interpolate', 'predict', 'predict+gyro'];
// Filter tuning (predict): --alpha 0.5 --horizon 60 --corr 90
const TUNE = {
  ...(args.includes('--alpha') ? { velocityAlpha: Number(opt('--alpha', '0.5')) } : {}),
  ...(args.includes('--horizon') ? { maxHorizonMs: Number(opt('--horizon', '60')) } : {}),
  ...(args.includes('--corr') ? { correctionMs: Number(opt('--corr', '90')) } : {}),
};

const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
const angle = (a: Quat, b: Quat) => Math.hypot(...quatLog(qMul(a, conj(b))));
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const pct = (xs: number[], p: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!;
};
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const rms = (xs: number[]) => Math.sqrt(mean(xs.map((x) => x * x)));

interface Row {
  scenario: string;
  trackHz: number;
  mode: BenchMode;
  frames: number;
  posCmMean: number;
  posCmP95: number;
  rotDegMean: number;
  rotDegP95: number;
  jitterMm: number;
  jitterDeg: number;
}

function evaluate(name: string, fps: number): Row[] {
  const s = scenario(name);
  return evaluateRun(name, fps, runScenario(s, { fps, maxSeconds: Math.min(s.traj.duration, 14) }), TUNE, MODES);
}

function evaluateRun(name: string, fps: number, run: ReturnType<typeof runScenario>, tune: object, modes: BenchMode[]): Row[] {
  const s = scenario(name);
  const samples = run.frames.map((f) => ({ tMs: f.tMs, pose: f.out.pose && (f.out.state === 'tracking' || f.out.state === 'limited') ? (f.out.pose as RigidPose) : null }));
  const t0 = samples.find((x) => x.pose)?.tMs ?? 0;
  const tEnd = samples.at(-1)!.tMs;
  const rows: Row[] = [];
  const Rcd = cameraFromDevice(0);
  const gyro = simulateImu(s.traj).map((x) => cameraGyro(x, Rcd, DEFAULT_SIM_IMU.offsetMs, null));
  for (const mode of modes) {
    const useGyro = mode === 'predict+gyro';
    const filter = new RenderPoseFilter({ mode: useGyro ? 'predict' : mode, ...tune });
    let k = 0;
    let gk = 0;
    const pos: number[] = [];
    const rot: number[] = [];
    const drawn: { p: RigidPose; g: RigidPose }[] = [];
    for (let r = t0 + LATENCY; r <= tEnd + LATENCY; r += 1000 / RENDER_HZ) {
      while (k < samples.length && samples[k]!.tMs + LATENCY <= r) {
        filter.push(samples[k]!.tMs, samples[k]!.pose, samples[k]!.tMs + LATENCY);
        k++;
      }
      while (useGyro && gk < gyro.length && gyro[gk]!.tMs + 5 <= r) {
        filter.pushGyro(gyro[gk]!.tMs, gyro[gk]!.omega);
        gk++;
      }
      const p = filter.at(r);
      const g = mapFromCameraGL(s.traj.at(r / 1000)) as RigidPose;
      if (!p) {
        drawn.length = 0;
        continue;
      }
      pos.push(Math.hypot(...sub(p.t, g.t)) * 100);
      rot.push((angle(p.q, g.q) * 180) / Math.PI);
      drawn.push({ p, g });
    }
    // Jitter: second difference of drawn minus truth, per render frame, over continuous stretches.
    const jm: number[] = [];
    const jd: number[] = [];
    for (let i = 2; i < drawn.length; i++) {
      const [a, b, c] = [drawn[i - 2]!, drawn[i - 1]!, drawn[i]!];
      const d2 = (x: Vec3, y: Vec3, z: Vec3): Vec3 => [z[0] - 2 * y[0] + x[0], z[1] - 2 * y[1] + x[1], z[2] - 2 * y[2] + x[2]];
      jm.push(Math.hypot(...sub(d2(a.p.t, b.p.t, c.p.t), d2(a.g.t, b.g.t, c.g.t))) * 1000);
      // Angular: change of the per-frame rotation step (drawn vs truth).
      const step = (u: Quat, v: Quat) => quatLog(qMul(v, conj(u)));
      const sp = sub(step(b.p.q, c.p.q), step(a.p.q, b.p.q));
      const sg = sub(step(b.g.q, c.g.q), step(a.g.q, b.g.q));
      jd.push((Math.hypot(...sub(sp, sg)) * 180) / Math.PI);
    }
    rows.push({
      scenario: name,
      trackHz: fps,
      mode,
      frames: pos.length,
      posCmMean: mean(pos),
      posCmP95: pct(pos, 95),
      rotDegMean: mean(rot),
      rotDegP95: pct(rot, 95),
      jitterMm: rms(jm),
      jitterDeg: rms(jd),
    });
  }
  return rows;
}

const rows: Row[] = [];
if (args.includes('--grid')) {
  // Tuning grid on the same tracker runs (printed only).
  for (const n of SCEN) for (const f of FPS) {
    const s = scenario(n);
    const run = runScenario(s, { fps: f, maxSeconds: Math.min(s.traj.duration, 14) });
    for (const a of [0.2, 0.35, 0.5]) for (const h of [30, 60]) for (const c of [60, 120]) {
      for (const r of evaluateRun(n, f, run, { velocityAlpha: a, maxHorizonMs: h, correctionMs: c }, ['predict', 'predict+gyro']))
      console.log(`${n} ${f}Hz ${r.mode} a=${a} h=${h} c=${c}  pos ${r.posCmMean.toFixed(2)}/${r.posCmP95.toFixed(2)}  rot ${r.rotDegMean.toFixed(2)}/${r.rotDegP95.toFixed(2)}  jit ${r.jitterMm.toFixed(2)} mm ${r.jitterDeg.toFixed(3)}°`);
    }
  }
  process.exit(0);
}
for (const n of SCEN) for (const f of FPS) {
  const r = evaluate(n, f);
  rows.push(...r);
  for (const x of r) console.log(`${n} ${f}Hz ${x.mode.padEnd(11)} pos ${x.posCmMean.toFixed(2)}/${x.posCmP95.toFixed(2)} cm  rot ${x.rotDegMean.toFixed(2)}/${x.rotDegP95.toFixed(2)}°  jitter ${x.jitterMm.toFixed(2)} mm ${x.jitterDeg.toFixed(3)}°`);
}
const date = new Date().toISOString().slice(0, 10);
const dir = join(import.meta.dirname, 'results');
mkdirSync(dir, { recursive: true });
const base = join(dir, `render-synthetic-${date}`);
writeFileSync(`${base}.json`, JSON.stringify({ kind: 'SYNTHETIC render-rate bench', latencyMs: LATENCY, renderHz: RENDER_HZ, rows }, null, 2) + '\n');
const md = [
  `# Синтетика: поза на частоте рендера (${date})`,
  '',
  `НЕ телефоны. Трекер на отрисованных кадрах, поза приходит в игру через ${LATENCY} мс после съёмки, рендер ${RENDER_HZ} Гц, эталон — истинная поза в момент рендера. Ошибка: среднее / p95. Дрожание: RMS второй разности нарисованной позы минус истинной за кадр рендера.`,
  '',
  '| Сценарий | Трекинг, Гц | Способ | Позиция, см | Поворот, ° | Дрожание, мм | Дрожание, ° |',
  '|---|---|---|---|---|---|---|',
  ...rows.map((x) => `| ${x.scenario} | ${x.trackHz} | ${x.mode} | ${x.posCmMean.toFixed(2)} / ${x.posCmP95.toFixed(2)} | ${x.rotDegMean.toFixed(2)} / ${x.rotDegP95.toFixed(2)} | ${x.jitterMm.toFixed(2)} | ${x.jitterDeg.toFixed(3)} |`),
  '',
].join('\n');
writeFileSync(`${base}.md`, md);
console.log(`→ ${base}.md`);
