/**
 * SYNTHETIC measurement bench for P0-07.
 *
 *   npm run bench                      # all scenarios, writes results/synthetic-<date>.{json,md}
 *   npm run bench -- walk-1m walk-3m   # selected scenarios
 *   npm run bench -- --quick           # CI: shorter, fewer frames
 *   npm run bench -- --fps 15 --detect-every 3 --out path
 *   npm run bench -- --group extended  # only the large-area / recovery scenarios
 *   npm run bench -- --label vio --config '{"maxTracks":100}'   # A/B of tracker settings
 *   npm run bench:compare -- before.json after.json            # delta table
 *
 * Every number here is from rendered images with exact ground truth. It is
 * NOT a phone measurement and must not be reported as one (docs/p0-07).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { scenarios } from '../sim/scenarios.ts';
import { runScenario } from '../sim/runner.ts';
import { computeMetrics, type Metrics } from './metrics.ts';
import { checkExpectations } from './expect.ts';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const opt = (name: string, def: string) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1]! : def;
};
const quick = flag('--quick');
const fps = Number(opt('--fps', quick ? '15' : '20'));
const detectEvery = Number(opt('--detect-every', '1'));
const valued = new Set(['--fps', '--detect-every', '--out', '--label', '--config', '--group', '--imu-opts']);
const names = args.filter((a, i) => !a.startsWith('--') && !valued.has(args[i - 1] ?? ''));
const outDir = opt('--out', join(import.meta.dirname, 'results'));

/** Tracker config overrides as JSON, e.g. --config '{"maxTracks":100}' (A/B runs of the same code). */
const trackerConfig = JSON.parse(opt('--config', '{}')) as Record<string, unknown>;
const group = opt('--group', '');
const label = opt('--label', '');
/** Synthetic IMU stream (60 Hz, 30 ms offset, noise and biases; sim/imu.ts), options as JSON: --imu or --imu-opts '{"rateHz":100}'. */
const useImu = flag('--imu') || args.includes('--imu-opts');
const imuOpts = JSON.parse(opt('--imu-opts', '{}')) as Record<string, unknown>;
const list = scenarios()
  .filter((s) => !group || (s.group ?? 'core') === group).filter((s) => !names.length || names.includes(s.name));
if (!list.length) {
  console.error(`no scenarios match ${names.join(', ')}`);
  process.exit(2);
}

const results: { metrics: Metrics; failures: string[]; renderS: number; detectS: number }[] = [];
for (const s of list) {
  const t0 = performance.now();
  const run = runScenario(s, { fps, detectEvery, tracker: trackerConfig, imu: useImu ? imuOpts : null });
  const m = computeMetrics(run);
  const failures = checkExpectations(s, m);
  results.push({ metrics: m, failures, renderS: run.renderMs / 1000, detectS: run.detectMs / 1000 });
  console.error(`${s.name}: ${failures.length ? 'FAIL ' + failures.join('; ') : 'ok'} (${((performance.now() - t0) / 1000).toFixed(0)} s)`);
}

const f = (x: number | null | undefined, d = 3) => (x === null || x === undefined || !Number.isFinite(x) ? '—' : x.toFixed(d));
const cm = (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? '—' : (x * 100).toFixed(1));
const lines: string[] = [];
lines.push(`# P0-07 synthetic bench (SYNTHETIC, not a device measurement)`);
lines.push('');
lines.push(`Date ${new Date().toISOString()}${label ? `, label ${label}` : ''}, IMU ${useImu ? 'synthetic 60 Hz (sim/imu.ts)' + (Object.keys(imuOpts).length ? ' ' + JSON.stringify(imuOpts) : '') : 'off'}, ${fps} fps, marker detection every ${detectEvery} frame(s) while tracking, render 640×480 → tracking 320×240, Node ${process.version}.`);
lines.push('');
lines.push('| scenario | ok | coverage | ATE rms / max, cm | rot mean / p95, ° | RPE 1 s, cm / ° | tracked w/o marker, s / m | end err, cm | scale drift | err per m | losses / recoveries | drift at re-acq., cm (true, cm) | conflicts | frame p50 / p95, ms |');
lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const { metrics: m, failures } of results) {
  const ex = m.excursions[0];
  const de = m.driftEvents.filter((d) => d.accepted);
  lines.push(
    `| ${m.scenario} | ${failures.length ? '**FAIL**' : 'ok'} | ${(m.coverage * 100).toFixed(0)} % | ${cm(m.ateRmsM)} / ${cm(m.ateMaxM)} | ${f(m.rotErrMeanDeg, 2)} / ${f(m.rotErrP95Deg, 2)} | ${cm(m.rpeTransM)} / ${f(m.rpeRotDeg, 2)} | ${ex ? `${f(ex.trackedS, 1)} / ${f(ex.trackedPathM, 2)} (${ex.endedBy})` : '—'} | ${ex ? cm(ex.endErrM) : '—'} | ${ex?.scaleDrift != null ? (ex.scaleDrift * 100).toFixed(1) + ' %' : '—'} | ${ex?.errPerM != null ? (ex.errPerM * 100).toFixed(1) + ' %' : '—'} | ${m.losses} / ${m.recoveries}${m.meanRecoveryMs != null ? ` (${f(m.meanRecoveryMs / 1000, 1)} s)` : ''} | ${de.map((d) => `${cm(d.driftM)} (${cm(d.trueErrBeforeM)})`).join(', ') || '—'} | ${m.conflicts} | ${f(m.frameMsP50, 1)} / ${f(m.frameMsP95, 1)} |`,
  );
}
lines.push('');
lines.push('Without the marker, resources and recovery (latency = tracker time per frame on this machine; a phone adds camera and queue latency, measure it on the test page):');
lines.push('');
lines.push('| scenario | ATE w/o marker rms / max, cm | rot w/o marker, ° | recoveries, s | frame mean→fps | frame max, ms | heap max, MB | landmarks max | keyframes max | map est., KB | events |');
lines.push('|---|---|---|---|---|---|---|---|---|---|---|');
for (const { metrics: m } of results) {
  const ev = Object.entries(m.events).filter(([k]) => k !== 'duplicate-frame').map(([k, v]) => `${k} ${v}`).join(', ');
  lines.push(
    `| ${m.scenario} | ${cm(m.noMarkerAteRmsM)} / ${cm(m.noMarkerErrMaxM)} | ${f(m.noMarkerRotMeanDeg, 2)} | ${m.recoveryMs.map((x) => f(x / 1000, 1)).join(', ') || '—'} | ${f(m.throughputFps, 0)} | ${f(m.frameMsMax, 1)} | ${f(m.heapMaxMB, 0)} | ${m.landmarksMax} | ${m.keyframesMax} | ${f(m.mapKBEst, 0)} | ${ev || '—'} |`,
  );
}
lines.push('');
for (const { metrics: m, failures } of results) if (failures.length) lines.push(`- ${m.scenario}: ${failures.join('; ')}`);
const md = lines.join('\n');
console.log(md);
mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().slice(0, 10);
const base = join(outDir, `synthetic-${quick ? 'quick-' : ''}${label ? label + '-' : ''}${stamp}`);
writeFileSync(`${base}.json`, JSON.stringify({ synthetic: true, label, fps, detectEvery, trackerConfig, imu: useImu ? { ...imuOpts } : null, node: process.version, results }, null, 1));
writeFileSync(`${base}.md`, md + '\n');
console.error(`written ${base}.{json,md}`);
process.exit(results.some((r) => r.failures.length) ? 1 : 0);
