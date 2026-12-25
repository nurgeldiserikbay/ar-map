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
 *   npm run bench -- --ba wasm         # local BA in the C++ core via WASM (bindings/web: npm run build:wasm first)
 *   npm run bench -- --ba check        # TS BA drives tracking, WASM BA runs on the same windows: max difference
 *   npm run bench -- --vision wasm     # KLT, templates, detector, PnP refine in the C++ core via WASM
 *   npm run bench -- --vision check    # TS kernels drive tracking, WASM kernels run on the same inputs: max difference
 *   npm run bench -- --wasm            # shorthand for --ba wasm --vision wasm (the phone default)
 *
 * Every number here is from rendered images with exact ground truth. It is
 * NOT a phone measurement and must not be reported as one (docs/p0-07).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { scenarios } from '../sim/scenarios.ts';
import { runScenario } from '../sim/runner.ts';
import { computeMetrics, type Metrics } from './metrics.ts';
import { checkExpectations } from './expect.ts';
import { localBundleAdjust, type BaProblem, type BaResult } from '../src/ba.ts';
import { wasmBundleAdjust, type BaSolve, type FlatBaSolver } from '../src/ba-wasm.ts';
import { WasmVision, visionWorkspaceOptions, type FlatVisionWorkspace } from '../src/vision-wasm.ts';
import { CheckingVision, emptyParity, parityExact, parityLines, type VisionParity } from '../src/vision-check.ts';
import type { VisionKernels } from '../src/vision.ts';
import { cameraCenter, vnorm, vsub } from '../src/geometry.ts';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const opt = (name: string, def: string) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1]! : def;
};
const quick = flag('--quick');
const fps = Number(opt('--fps', quick ? '15' : '20'));
const detectEvery = Number(opt('--detect-every', '1'));
const valued = new Set(['--ba', '--vision', '--fps', '--detect-every', '--out', '--label', '--config', '--group', '--imu-opts']);
const names = args.filter((a, i) => !a.startsWith('--') && !valued.has(args[i - 1] ?? ''));
const outDir = opt('--out', join(import.meta.dirname, 'results'));

/** Tracker config overrides as JSON, e.g. --config '{"maxTracks":100}' (A/B runs of the same code). */
const trackerConfig = JSON.parse(opt('--config', '{}')) as Record<string, unknown>;
const group = opt('--group', '');
const label = opt('--label', '');
/** Synthetic IMU stream (60 Hz, 30 ms offset, noise and biases; sim/imu.ts), options as JSON: --imu or --imu-opts '{"rateHz":100}'. */
const useImu = flag('--imu') || args.includes('--imu-opts');
const imuOpts = JSON.parse(opt('--imu-opts', '{}')) as Record<string, unknown>;
/** Local BA implementation: ts (src/ba.ts), wasm (core/src/ba.cpp via bindings/web), check (ts, compared with wasm on every call). */
const allWasm = flag('--wasm');
const baMode = opt('--ba', allWasm ? 'wasm' : 'ts');
/** Per-frame vision kernels: ts (src/vision.ts), wasm (core/src/vision.cpp via bindings/web), check (ts, compared with wasm on every call). */
const visionMode = opt('--vision', allWasm ? 'wasm' : 'ts');
for (const [name, v] of [['--ba', baMode], ['--vision', visionMode]] as const) {
  if (!['ts', 'wasm', 'check'].includes(v)) {
    console.error(`${name} must be ts, wasm or check (got ${v})`);
    process.exit(2);
  }
}
let wasmSolve: BaSolve | null = null;
let makeWasmVision: (() => VisionKernels) | null = null;
if (baMode !== 'ts' || visionMode !== 'ts') {
  // Not a static import: the WASM build (bindings/web/gen) is optional for this package.
  const adapter = join(import.meta.dirname, '../../../bindings/web/src/index.ts');
  const { loadArMapCore } = (await import(pathToFileURL(adapter).href)) as {
    loadArMapCore: (o: { wasmBinary: Uint8Array }) => Promise<FlatBaSolver & { createVisionWorkspace(o: ReturnType<typeof visionWorkspaceOptions>): FlatVisionWorkspace }>;
  };
  const { readFileSync } = await import('node:fs');
  const bin = readFileSync(join(import.meta.dirname, '../../../bindings/web/gen/ar_map_core.wasm'));
  const core = await loadArMapCore({ wasmBinary: bin });
  wasmSolve = wasmBundleAdjust(core);
  // One workspace (WASM memory is fixed), a fresh WasmVision per scenario (one tracker), as in the worker.
  const ws = core.createVisionWorkspace(visionWorkspaceOptions());
  makeWasmVision = () => new WasmVision(ws);
}
const visionParity: VisionParity[] = [];
/** --ba check: largest TS↔WASM difference over all BA calls. */
const parity = { calls: 0, poseM: 0, rotEntry: 0, pointM: 0, costRel: 0, iterMismatch: 0, outlierMismatch: 0, tsMs: 0, wasmMs: 0 };
function checkingSolve(p: BaProblem): BaResult {
  let t = performance.now();
  const a = localBundleAdjust(p);
  parity.tsMs += performance.now() - t;
  t = performance.now();
  const b = wasmSolve!(p);
  parity.wasmMs += performance.now() - t;
  parity.calls++;
  a.poses.forEach((T, i) => {
    const U = b.poses[i]!;
    parity.poseM = Math.max(parity.poseM, vnorm(vsub(cameraCenter(T), cameraCenter(U))));
    // Largest |ΔR| entry: an angle via acos cannot resolve differences below ~1e-8 rad.
    for (let k = 0; k < 9; k++) parity.rotEntry = Math.max(parity.rotEntry, Math.abs(T.R[k]! - U.R[k]!));
  });
  a.points.forEach((X, j) => (parity.pointM = Math.max(parity.pointM, vnorm(vsub(X, b.points[j]!)))));
  parity.costRel = Math.max(parity.costRel, Math.abs(a.cost - b.cost) / Math.max(1e-12, Math.abs(a.cost)), Math.abs(a.cost0 - b.cost0) / Math.max(1e-12, Math.abs(a.cost0)));
  if (a.iterations !== b.iterations) parity.iterMismatch++;
  if (a.outliers !== b.outliers) parity.outlierMismatch++;
  return a;
}
const baSolve: BaSolve | undefined = baMode === 'wasm' ? wasmSolve! : baMode === 'check' ? checkingSolve : undefined;

const list = scenarios()
  .filter((s) => !group || (s.group ?? 'core') === group).filter((s) => !names.length || names.includes(s.name));
if (!list.length) {
  console.error(`no scenarios match ${names.join(', ')}`);
  process.exit(2);
}

const results: { metrics: Metrics; failures: string[]; renderS: number; detectS: number }[] = [];
for (const s of list) {
  const t0 = performance.now();
  let vision: VisionKernels | undefined;
  if (visionMode === 'wasm') vision = makeWasmVision!();
  else if (visionMode === 'check') {
    const cv = new CheckingVision(makeWasmVision!());
    visionParity.push(cv.parity);
    vision = cv;
  }
  const run = runScenario(s, { fps, detectEvery, tracker: trackerConfig, imu: useImu ? imuOpts : null, ba: baSolve, vision });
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
lines.push(`Date ${new Date().toISOString()}${label ? `, label ${label}` : ''}, local BA ${baMode === 'wasm' ? 'C++/WASM (core/src/ba.cpp)' : baMode === 'check' ? 'TS, checked against C++/WASM' : 'TS (src/ba.ts)'}, KLT/detector/PnP ${visionMode === 'wasm' ? 'C++/WASM (core/src/vision.cpp)' : visionMode === 'check' ? 'TS, checked against C++/WASM' : 'TS (src/vision.ts)'}, IMU ${useImu ? 'synthetic 60 Hz (sim/imu.ts)' + (Object.keys(imuOpts).length ? ' ' + JSON.stringify(imuOpts) : '') : 'off'}, ${fps} fps, marker detection every ${detectEvery} frame(s) while tracking, render 640×480 → tracking 320×240, Node ${process.version}.`);
lines.push('');
lines.push('| scenario | ok | coverage | ATE rms / max, cm | rot mean / p95, ° | RPE 1 s, cm / ° | tracked w/o marker, s / m | end err, cm | scale drift | err per m | losses / recoveries | drift at re-acq., cm (true, cm) | conflicts | frame p50 / p95, ms | BA calls, p50 / p95 / max, ms |');
lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const { metrics: m, failures } of results) {
  const ex = m.excursions[0];
  const de = m.driftEvents.filter((d) => d.accepted);
  lines.push(
    `| ${m.scenario} | ${failures.length ? '**FAIL**' : 'ok'} | ${(m.coverage * 100).toFixed(0)} % | ${cm(m.ateRmsM)} / ${cm(m.ateMaxM)} | ${f(m.rotErrMeanDeg, 2)} / ${f(m.rotErrP95Deg, 2)} | ${cm(m.rpeTransM)} / ${f(m.rpeRotDeg, 2)} | ${ex ? `${f(ex.trackedS, 1)} / ${f(ex.trackedPathM, 2)} (${ex.endedBy})` : '—'} | ${ex ? cm(ex.endErrM) : '—'} | ${ex?.scaleDrift != null ? (ex.scaleDrift * 100).toFixed(1) + ' %' : '—'} | ${ex?.errPerM != null ? (ex.errPerM * 100).toFixed(1) + ' %' : '—'} | ${m.losses} / ${m.recoveries}${m.meanRecoveryMs != null ? ` (${f(m.meanRecoveryMs / 1000, 1)} s)` : ''} | ${de.map((d) => `${cm(d.driftM)} (${cm(d.trueErrBeforeM)})`).join(', ') || '—'} | ${m.conflicts} | ${f(m.frameMsP50, 1)} / ${f(m.frameMsP95, 1)} | ${m.baRuns}, ${f(m.baMsP50, 2)} / ${f(m.baMsP95, 2)} / ${f(m.baMsMax, 2)} |`,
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
lines.push('Markerless loop closures (accepted; true error from ground truth just before → right after; false = error grew by > 3 cm):');
lines.push('');
lines.push('| scenario | loops | false | first: t, s / path, m / inliers | correction, cm / ° (first) | true err before → after, cm (each) | rejected |');
lines.push('|---|---|---|---|---|---|---|');
for (const { metrics: m } of results) {
  const l0 = m.loops[0];
  lines.push(
    `| ${m.scenario} | ${m.loops.length} | ${m.falseLoops} | ${l0 ? `${f(l0.tS, 1)} / ${f(l0.pathM, 1)} / ${l0.inliers}` : '—'} | ${l0 ? `${cm(l0.correctionM)} / ${f(l0.correctionDeg, 2)}` : '—'} | ${m.loops.map((l) => `${cm(l.trueErrBeforeM)}→${cm(l.trueErrAfterM)}`).join(', ') || '—'} | ${m.events['loop-rejected'] ?? 0} |`,
  );
}
lines.push('');
if (baMode === 'check') {
  lines.push(
    `TS ↔ C++/WASM local BA on the same ${parity.calls} windows: max pose difference ${parity.poseM.toExponential(2)} m (camera centre) / ${parity.rotEntry.toExponential(2)} (largest rotation-matrix entry), max point difference ${parity.pointM.toExponential(2)} m, max relative cost difference ${parity.costRel.toExponential(2)}, different iteration count ${parity.iterMismatch}, different outlier count ${parity.outlierMismatch}; total time TS ${f(parity.tsMs, 0)} ms, WASM ${f(parity.wasmMs, 0)} ms.`,
    '',
  );
}
// Sum of the per-scenario parity counters (max for differences).
const vp = emptyParity();
for (const p of visionParity) {
  for (const k of Object.keys(vp) as (keyof VisionParity)[]) {
    const dst = vp[k] as unknown as Record<string, number>;
    const src = p[k] as unknown as Record<string, number>;
    for (const f of Object.keys(dst)) dst[f] = /max/.test(f) ? Math.max(dst[f]!, src[f]!) : dst[f]! + src[f]!;
  }
}
if (visionMode === 'check') {
  lines.push(`TS ↔ C++/WASM vision kernels on the same inputs (${parityExact(vp) ? 'identical results' : '**results differ**'}):`, '', ...parityLines(vp), '');
}
for (const { metrics: m, failures } of results) if (failures.length) lines.push(`- ${m.scenario}: ${failures.join('; ')}`);
const md = lines.join('\n');
console.log(md);
mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().slice(0, 10);
const base = join(outDir, `synthetic-${quick ? 'quick-' : ''}${label ? label + '-' : ''}${stamp}`);
writeFileSync(`${base}.json`, JSON.stringify({ synthetic: true, label, fps, detectEvery, trackerConfig, imu: useImu ? { ...imuOpts } : null, node: process.version, ba: baMode, vision: visionMode, parity: baMode === 'check' ? parity : undefined, visionParity: visionMode === 'check' ? vp : undefined, results }, null, 1));
writeFileSync(`${base}.md`, md + '\n');
console.error(`written ${base}.{json,md}`);
/**
 * Parity gate. libm (cos, sin, acos, hypot) differs from V8 in the last bit, so a window whose
 * relative cost change sits exactly at the stopping threshold (1e-6) may take one more or one
 * fewer step (reported, not gated): the results must still agree to 1 µm.
 */
const parityFail =
  baMode === 'check' &&
  (parity.poseM > 1e-6 || parity.rotEntry > 1e-6 || parity.pointM > 1e-6 || parity.costRel > 1e-9 || parity.outlierMismatch > 0);
if (parityFail) console.error('local BA parity: TS and C++/WASM differ beyond rounding (see the line above the failures)');
/** Vision parity gate: the kernels use no libm besides sqrt (and a Math.hypot replica), so the results must be identical. */
const visionFail = visionMode === 'check' && !parityExact(vp);
if (visionFail) console.error('vision parity: TS and C++/WASM kernels gave different results (see the report)');
process.exit(results.some((r) => r.failures.length) || parityFail || visionFail ? 1 : 0);
