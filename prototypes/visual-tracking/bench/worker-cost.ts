/**
 * Cost of the whole worker path per frame, SYNTHETIC: the same WorkerCore the phone runs
 * (RGBA → grey → marker detector → tracker with the IMU), at the phone's frame size.
 * bench/run.ts times the tracker alone at 320×240; this one shows what the worker really
 * spends, where, and the stalls (p99 / max) a mean hides.
 *
 *   npm run costbench                                  # room-loop, 480×640 (the runtime's portrait default)
 *   npm run costbench -- --scenario walk-3m --size 320x427 --seconds 20 --wasm
 *   npm run costbench -- --imu-offset 2000             # camera / IMU clocks never sync (2026-12-20 phones)
 *   npm run costbench -- --config '{"maxTracks":100}'  # tracker settings
 *   npm run costbench -- --json out.json
 *
 * Times are this machine's; a phone is several times slower. Compare before / after only.
 * `poseHash` covers every pose, state and inlier count: equal hashes = identical tracking.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cameraCenter, vnorm, vsub } from '../src/geometry.ts';
import { wasmBundleAdjust, type FlatBaSolver } from '../src/ba-wasm.ts';
import { WorkerCore, type FrameReply, type StartMsg } from '../src/protocol.ts';
import { WasmVision, visionWorkspaceOptions, type FlatVisionWorkspace } from '../src/vision-wasm.ts';
import { camFromWorldOfGL } from '../src/geometry.ts';
import { simulateImu } from '../sim/imu.ts';
import { grayToRgba, renderGray } from '../sim/scene.ts';
import { MARKER_ID, MARKER_SIZE_M, scenario } from '../sim/scenarios.ts';

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1]! : d;
};
const has = (k: string) => process.argv.includes(`--${k}`);
const name = arg('scenario', 'room-loop');
const [W, H] = arg('size', '480x640').split('x').map(Number) as [number, number];
const fps = Number(arg('fps', '15'));
const hfov = Number(arg('hfov', '51'));
const detectEvery = Number(arg('detect-every', '3'));
const seed = Number(arg('seed', '1'));
const repeat = Number(arg('repeat', '1'));
const cacheDir = arg('cache', '');
const s = scenario(name);
const seconds = Math.min(s.traj.duration, Number(arg('seconds', '1e9')));
const f = W / 2 / Math.tan((hfov * Math.PI) / 360);
const K = { fx: f, fy: f, cx: (W - 1) / 2, cy: (H - 1) / 2, width: W, height: H };

function rng(a: number): () => number {
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Frames first (optionally cached on disk), so rendering is outside every timing.
const n = Math.floor(seconds * fps) + 1;
const frames: Uint8ClampedArray[] = [];
const cache = cacheDir ? join(cacheDir, `${name}-${W}x${H}-${fps}-${hfov}-${seed}-${n}.gray`) : '';
if (cache && existsSync(cache)) {
  const b = readFileSync(cache);
  for (let i = 0; i < n; i++) frames.push(new Uint8ClampedArray(b.buffer, b.byteOffset + i * W * H, W * H));
} else {
  const r = rng(seed);
  for (let i = 0; i < n; i++) frames.push(renderGray(K, s.traj.at(i / fps), s.scene, { t: i / fps, noise: 2, rng: r }));
  if (cache) {
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(cache, Buffer.concat(frames.map((g) => Buffer.from(g.buffer, g.byteOffset, g.byteLength))));
  }
}
const imu = has('no-imu') ? [] : simulateImu(s.traj, { rateHz: Number(arg('imu-rate', '60')), offsetMs: Number(arg('imu-offset', '30')) });

let wasm: { ba: ReturnType<typeof wasmBundleAdjust>; ws: FlatVisionWorkspace; maxPixels: number } | null = null;
if (has('wasm')) {
  const { loadArMapCore } = (await import(pathToFileURL(join(import.meta.dirname, '../../../bindings/web/src/index.ts')).href)) as {
    loadArMapCore: (o: { wasmBinary: Uint8Array }) => Promise<FlatBaSolver & { createVisionWorkspace(o: ReturnType<typeof visionWorkspaceOptions>): FlatVisionWorkspace }>;
  };
  const core = await loadArMapCore({ wasmBinary: readFileSync(join(import.meta.dirname, '../../../bindings/web/gen/ar_map_core.wasm')) });
  const o = visionWorkspaceOptions(640, 480);
  wasm = { ba: wasmBundleAdjust(core), ws: core.createVisionWorkspace(o), maxPixels: o.maxPixels };
}

const pct = (xs: number[], p: number) => {
  const v = [...xs].sort((a, b) => a - b);
  return v.length ? v[Math.min(v.length - 1, Math.max(0, Math.ceil((p / 100) * v.length) - 1))]! : NaN;
};

function run() {
  const core = new WorkerCore(() => performance.now());
  if (wasm) {
    const w = wasm;
    core.setWasmBa(w.ba);
    core.setWasmVision({ make: () => new WasmVision(w.ws), maxPixels: w.maxPixels });
  }
  const start: StartMsg = {
    type: 'start',
    cfg: { markerId: MARKER_ID, markerSizeM: MARKER_SIZE_M, imu: imu.length > 0, screenAngleDeg: 0, seed, ...(JSON.parse(arg('config', '{}')) as object) },
    hfovDeg: hfov,
    focalTimeoutMs: 8000,
    detectEvery,
    recordGray: false,
    adaptive: null, // fixed work per frame: the controller would react to this machine's load
    ba: wasm ? 'wasm' : 'ts',
    vision: wasm ? 'wasm' : 'ts',
  };
  core.handle(start);
  const st: Record<string, number[]> = { worker: [], detect: [], klt: [], marker: [], pose: [], map: [], reloc: [], tracker: [], other: [] };
  const hash = createHash('sha1');
  let posed = 0;
  const err: number[] = [];
  let k = 0;
  for (let i = 0; i < n; i++) {
    const tMs = (i * 1000) / fps;
    const batch = [];
    while (k < imu.length && imu[k]!.tMs <= tMs) batch.push(imu[k++]!);
    const rgba = grayToRgba(frames[i]!);
    const { reply } = core.handle({ type: 'frame', seq: i + 1, tMs, width: W, height: H, buffer: rgba.buffer as ArrayBuffer, imu: batch });
    const r = reply as FrameReply;
    if (r?.type !== 'frame') throw new Error(JSON.stringify(reply));
    const t = r.out.timings;
    st.worker!.push(r.workerMs);
    st.detect!.push(r.detectMs);
    st.klt!.push(t.kltMs);
    st.marker!.push(t.markerMs);
    st.pose!.push(t.poseMs);
    st.map!.push(t.mapMs);
    st.reloc!.push(t.relocMs);
    st.tracker!.push(t.totalMs);
    // Grey conversion, IMU intake, output: what no stage timer covers.
    st.other!.push(r.workerMs - r.detectMs - t.kltMs - t.markerMs - t.poseMs - t.mapMs - t.relocMs);
    const p = r.out.pose;
    if (p) {
      posed++;
      err.push(vnorm(vsub(cameraCenter(camFromWorldOfGL(p)), cameraCenter(s.traj.at(tMs / 1000)))) * 100);
    }
    hash.update(JSON.stringify([r.out.state, r.out.source, p, r.out.stats.inliers, r.out.stats.landmarks, r.out.imu.offsetMs]));
  }
  return { st, posed, err, poseHash: hash.digest('hex').slice(0, 12) };
}

const runs = Array.from({ length: repeat }, run);
// Best of the repeats per frame: interference from other programs only ever adds time.
const best = (key: string) => runs[0]!.st[key]!.map((_, i) => Math.min(...runs.map((r) => r.st[key]![i]!)));
const rows = Object.keys(runs[0]!.st).map((key) => {
  const v = best(key);
  return { stage: key, mean: v.reduce((a, b) => a + b, 0) / v.length, p50: pct(v, 50), p95: pct(v, 95), p99: pct(v, 99), max: Math.max(...v) };
});
const r0 = runs[0]!;
const head = { scenario: name, size: `${W}x${H}`, frames: n, fps, impl: wasm ? 'wasm' : 'ts', imuOffsetMs: Number(arg('imu-offset', '30')), coverage: r0.posed / n, errP50Cm: pct(r0.err, 50), errP95Cm: pct(r0.err, 95), poseHash: r0.poseHash };
console.log(`SYNTHETIC ${head.scenario} ${head.size} ${head.impl}, ${n} frames, coverage ${(head.coverage * 100).toFixed(0)} %, error p50 ${head.errP50Cm.toFixed(1)} / p95 ${head.errP95Cm.toFixed(1)} cm, hash ${head.poseHash}`);
console.log('stage      mean    p50    p95    p99    max  (ms)');
for (const r of rows) console.log(`${r.stage.padEnd(8)} ${[r.mean, r.p50, r.p95, r.p99, r.max].map((x) => x.toFixed(2).padStart(6)).join(' ')}`);
const out = arg('json', '');
if (out) writeFileSync(out, JSON.stringify({ synthetic: true, node: process.version, ...head, rows }, null, 1));
