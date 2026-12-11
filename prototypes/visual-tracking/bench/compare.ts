/**
 * Before/after comparison of two SYNTHETIC bench runs (bench/run.ts JSON).
 *
 *   npm run bench:compare -- results/baseline.json results/after.json [--out compare.md]
 *
 * Same scenarios, same renderer, same seeds: the difference is the tracker.
 * Frame times are from the machine each run was made on; compare them only
 * when both runs come from the same machine.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import type { Metrics } from './metrics.ts';

interface BenchFile {
  label?: string;
  fps: number;
  results: { metrics: Metrics; failures: string[] }[];
}

const args = process.argv.slice(2);
const oi = args.indexOf('--out');
const out = oi >= 0 ? args[oi + 1] : undefined;
const files = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--out');
if (files.length !== 2) {
  console.error('usage: compare.ts before.json after.json [--out file.md]');
  process.exit(2);
}
const [a, b] = files.map((p) => JSON.parse(readFileSync(p!, 'utf8')) as BenchFile) as [BenchFile, BenchFile];

type Row = { name: string; get: (m: Metrics) => number | null; unit: string; scale?: number; lowerBetter?: boolean; digits?: number };
const first = (m: Metrics) => m.excursions[0];
const rows: Row[] = [
  { name: 'ATE rms', get: (m) => m.ateRmsM, unit: 'cm', scale: 100 },
  { name: 'ATE max', get: (m) => m.ateMaxM, unit: 'cm', scale: 100 },
  { name: 'ATE without marker rms', get: (m) => m.noMarkerAteRmsM, unit: 'cm', scale: 100 },
  { name: 'rotation error mean', get: (m) => m.rotErrMeanDeg, unit: '°', digits: 2 },
  { name: 'drift: end error w/o marker', get: (m) => first(m)?.endErrM ?? null, unit: 'cm', scale: 100 },
  { name: 'drift: error per metre', get: (m) => first(m)?.errPerM ?? null, unit: '%', scale: 100 },
  { name: 'tracked w/o marker', get: (m) => first(m)?.trackedS ?? null, unit: 's', lowerBetter: false, digits: 1 },
  { name: 'coverage', get: (m) => m.coverage, unit: '%', scale: 100, lowerBetter: false, digits: 0 },
  { name: 'losses', get: (m) => m.losses, unit: '', digits: 0 },
  { name: 'recovery time mean', get: (m) => (m.meanRecoveryMs === null ? null : m.meanRecoveryMs / 1000), unit: 's', digits: 2 },
  { name: 'gross errors (> 0.5 m)', get: (m) => m.grossErrors, unit: '', digits: 0 },
  { name: 'frame time p50', get: (m) => m.frameMsP50, unit: 'ms' },
  { name: 'frame time p95', get: (m) => m.frameMsP95, unit: 'ms' },
  { name: 'frame time max', get: (m) => m.frameMsMax, unit: 'ms' },
  { name: 'local BA calls', get: (m) => m.baRuns ?? null, unit: '', lowerBetter: false, digits: 0 },
  { name: 'KLT stage p95', get: (m) => m.kltMsP95 ?? null, unit: 'ms', digits: 2 },
  { name: 'pose (PnP) stage p95', get: (m) => m.poseMsP95 ?? null, unit: 'ms', digits: 2 },
  { name: 'mapping stage p95', get: (m) => m.mapMsP95 ?? null, unit: 'ms', digits: 2 },
  { name: 'relocalisation stage p95', get: (m) => m.relocMsP95 ?? null, unit: 'ms', digits: 2 },
  { name: 'local BA time p50', get: (m) => m.baMsP50 ?? null, unit: 'ms', digits: 2 },
  { name: 'local BA time p95', get: (m) => m.baMsP95 ?? null, unit: 'ms', digits: 2 },
  { name: 'local BA time max', get: (m) => m.baMsMax ?? null, unit: 'ms', digits: 2 },
  { name: 'throughput', get: (m) => m.throughputFps, unit: 'fps', lowerBetter: false, digits: 0 },
  { name: 'heap max', get: (m) => m.heapMaxMB, unit: 'MB', digits: 0 },
  { name: 'landmarks max', get: (m) => m.landmarksMax, unit: '', lowerBetter: false, digits: 0 },
  { name: 'map size est.', get: (m) => m.mapKBEst, unit: 'KB', digits: 0 },
];

const fmt = (x: number | null | undefined, r: Row) => (x === null || x === undefined || !Number.isFinite(x) ? '—' : (x * (r.scale ?? 1)).toFixed(r.digits ?? 1));
const lines = [
  `# Сравнение: ${a.label || 'before'} → ${b.label || 'after'} (СИНТЕТИКА)`,
  '',
  'Значение «до» → «после». Стрелка ↓/↑ — изменение больше 5 %, в лучшую (✓) или худшую (✗) сторону. Время кадра сравнимо, только если оба прогона сделаны на одной машине.',
  '',
];
const names = b.results.map((r) => r.metrics.scenario);
for (const name of names) {
  const ma = a.results.find((r) => r.metrics.scenario === name);
  const mb = b.results.find((r) => r.metrics.scenario === name)!;
  if (!ma) continue;
  lines.push(`## ${name} ${ma.failures.length ? '(до: FAIL)' : ''} ${mb.failures.length ? '(после: FAIL)' : ''}`.trim(), '', '| метрика | до | после | |', '|---|---|---|---|');
  for (const r of rows) {
    const x = r.get(ma.metrics);
    const y = r.get(mb.metrics);
    let mark = '';
    if (x !== null && y !== null && Number.isFinite(x) && Number.isFinite(y)) {
      const rel = Math.abs(x) > 1e-9 ? (y - x) / Math.abs(x) : y - x;
      if (Math.abs(rel) > 0.05) {
        const better = (r.lowerBetter ?? true) ? y < x : y > x;
        mark = `${y < x ? '↓' : '↑'} ${better ? '✓' : '✗'}`;
      }
    }
    lines.push(`| ${r.name}${r.unit ? ', ' + r.unit : ''} | ${fmt(x, r)} | ${fmt(y, r)} | ${mark} |`);
  }
  const fails = mb.failures.length ? mb.failures.join('; ') : '';
  if (fails) lines.push('', `После: ${fails}`);
  lines.push('');
}
const md = lines.join('\n');
console.log(md);
if (out) writeFileSync(out, md + '\n');
