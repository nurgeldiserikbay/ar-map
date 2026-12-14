/**
 * Several noise seeds per scenario (SYNTHETIC): pass rate and spread instead of one run.
 * Some scenarios (the street above all) swing from pass to fail with the image noise alone,
 * so an A/B on one seed says little. Seeds run in parallel child processes.
 *
 *   npm run seedbench -- street --seeds 8 --fps 15 --detect-every 3 --config '{"floorSeedMaxM":8}' [--imu] [--gait] [--jobs 4] [--out file.md]
 */
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { writeFileSync } from 'node:fs';
import { scenarios } from '../sim/scenarios.ts';
import { runScenario } from '../sim/runner.ts';
import { GaitTrajectory } from '../sim/trajectory.ts';
import { computeMetrics } from './metrics.ts';
import { checkExpectations } from './expect.ts';

const args = process.argv.slice(2);
const opt = (k: string, d: string) => {
  const i = args.indexOf(k);
  return i >= 0 && i + 1 < args.length ? args[i + 1]! : d;
};
const valued = new Set(['--seeds', '--fps', '--detect-every', '--config', '--jobs', '--out', '--seed']);
const names = args.filter((a, i) => !a.startsWith('--') && !valued.has(args[i - 1] ?? ''));
const fps = Number(opt('--fps', '20'));
const detectEvery = Number(opt('--detect-every', '1'));
const config = opt('--config', '{}');
const imu = args.includes('--imu');
/** Hand-held walking motion (sim/trajectory.ts GaitTrajectory) on top of the scenario's walk. */
const gait = args.includes('--gait');

interface One {
  scenario: string;
  seed: number;
  ok: boolean;
  failures: string[];
  ateRmsM: number | null;
  ateMaxM: number | null;
  endErrM: number | null;
  losses: number;
}

if (args.includes('--child')) {
  // One scenario, one seed: print a JSON line.
  const seed = Number(opt('--seed', '1'));
  const s0 = scenarios().find((x) => x.name === names[0]);
  if (!s0) throw new Error(`no scenario ${names[0]}`);
  const s = gait ? { ...s0, traj: new GaitTrajectory(s0.traj.waypoints) } : s0;
  const run = runScenario(s, { fps, detectEvery, seed, tracker: JSON.parse(config), imu: imu ? {} : null });
  const m = computeMetrics(run);
  const failures = checkExpectations(s, m);
  const one: One = { scenario: s.name, seed, ok: !failures.length, failures, ateRmsM: m.ateRmsM, ateMaxM: m.ateMaxM, endErrM: m.excursions[0]?.endErrM ?? null, losses: m.losses };
  process.stdout.write(JSON.stringify(one) + '\n');
} else {
  const seeds = Number(opt('--seeds', '6'));
  const jobs = Number(opt('--jobs', String(Math.max(1, availableParallelism()))));
  const list = names.length ? names : scenarios().filter((s) => (s.group ?? 'core') === 'core').map((s) => s.name);
  const tasks = list.flatMap((name) => Array.from({ length: seeds }, (_, k) => ({ name, seed: k + 1 })));
  const out: One[] = [];
  const runOne = (t: { name: string; seed: number }) =>
    new Promise<void>((resolve) => {
      const a = [import.meta.filename, t.name, '--child', '--seed', String(t.seed), '--fps', String(fps), '--detect-every', String(detectEvery), '--config', config];
      if (imu) a.push('--imu');
      if (gait) a.push('--gait');
      const p = spawn(process.execPath, [...process.execArgv, ...a], { stdio: ['ignore', 'pipe', 'inherit'] });
      let buf = '';
      p.stdout.on('data', (d) => (buf += d));
      p.on('close', () => {
        try {
          const r = JSON.parse(buf.trim().split('\n').at(-1)!) as One;
          out.push(r);
          console.error(`${r.scenario} seed ${r.seed}: ${r.ok ? 'ok' : 'FAIL ' + r.failures.join('; ')}`);
        } catch {
          out.push({ scenario: t.name, seed: t.seed, ok: false, failures: ['crashed'], ateRmsM: null, ateMaxM: null, endErrM: null, losses: 0 });
          console.error(`${t.name} seed ${t.seed}: crashed`);
        }
        resolve();
      });
    });
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(jobs, tasks.length) }, async () => {
    while (next < tasks.length) await runOne(tasks[next++]!);
  }));

  const cm = (x: number | null) => (x === null || !Number.isFinite(x) ? '—' : (x * 100).toFixed(1));
  const med = (xs: number[]) => {
    const s = [...xs].sort((a, b) => a - b);
    return s.length ? s[Math.floor((s.length - 1) / 2)]! : null;
  };
  const lines = [
    '# Seeds bench (SYNTHETIC, not a device measurement)',
    '',
    `${new Date().toISOString()}, ${seeds} noise seeds per scenario, ${fps} fps, marker detection every ${detectEvery} frame(s), IMU ${imu ? 'on' : 'off'}, gait ${gait ? 'on' : 'off'}, tracker config ${config}.`,
    '',
    '| scenario | passed | ATE rms median / worst, cm | ATE max worst, cm | end err w/o marker median, cm | failed seeds |',
    '|---|---|---|---|---|---|',
  ];
  for (const name of list) {
    const rs = out.filter((r) => r.scenario === name).sort((a, b) => a.seed - b.seed);
    const rms = rs.map((r) => r.ateRmsM).filter((x): x is number => x !== null);
    const mx = rs.map((r) => r.ateMaxM).filter((x): x is number => x !== null);
    const end = rs.map((r) => r.endErrM).filter((x): x is number => x !== null);
    lines.push(`| ${name} | ${rs.filter((r) => r.ok).length} / ${rs.length} | ${cm(med(rms))} / ${cm(rms.length ? Math.max(...rms) : null)} | ${cm(mx.length ? Math.max(...mx) : null)} | ${cm(med(end))} | ${rs.filter((r) => !r.ok).map((r) => r.seed).join(', ') || '—'} |`);
  }
  const md = lines.join('\n') + '\n';
  process.stdout.write(md);
  const file = opt('--out', '');
  if (file) {
    writeFileSync(file, md);
    writeFileSync(file.replace(/\.md$/, '') + '.json', JSON.stringify({ synthetic: true, fps, detectEvery, imu, config: JSON.parse(config), seeds, results: out }, null, 1));
  }
}
