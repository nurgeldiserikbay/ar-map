/**
 * Conformance checks shared by the Node tests and the on-device page (index.html):
 *  1. tests/contracts/frame-vectors.json through the WASM core;
 *  2. WASM core vs the TypeScript reference (prototypes/marker-core) on random inputs;
 *  3. call timing, WASM vs TS, for the per-frame hot paths.
 * Pure functions: no DOM, no Node APIs.
 */
import { ecefFromLla, enuFromEcef, localToEnu, localToUnity, poseLocalToEnu, poseLocalToUnity, quatAngle } from '../../../prototypes/marker-core/src/frames.ts';
import { apply as tsApply, compose as tsCompose, invert as tsInvert, type Pose as TsPose } from '../../../prototypes/marker-core/src/math.ts';
import type { ArMapCore, Pose, Quat, Vec3 } from './index.ts';

export const TOL_M = 1e-9;
export const TOL_RAD = 1e-7;
export const TOL_ECEF_M = 1e-6;

export interface FrameVector {
  id: string;
  input?: number[];
  pose?: { t: number[]; q: number[] };
  point?: number[];
  q?: number[];
  lla?: number[];
  expected: number[];
}
export interface FrameVectorsFile {
  schema: number;
  vectors: FrameVector[];
}
export interface CheckResult {
  id: string;
  ok: boolean;
  error: number;
  tolerance: number;
  note?: string;
}

const v3 = (a: number[] | undefined): Vec3 => {
  if (!a || a.length !== 3) throw new Error('bad vec3');
  return [a[0]!, a[1]!, a[2]!];
};
const q4 = (a: number[] | undefined): Quat => {
  if (!a || a.length !== 4) throw new Error('bad quat');
  return [a[0]!, a[1]!, a[2]!, a[3]!];
};
const maxErr = (a: readonly number[], b: readonly number[]) => Math.max(...a.map((x, i) => Math.abs(x - b[i]!)));
const poseErr = (a: Pose, b: Pose) => ({ t: maxErr(a.t, b.t), r: quatAngle(a.q, b.q) });

/** Every vector id must have a runner: an unknown id is a failure, not a skip. */
export function runFrameVectors(core: ArMapCore, file: FrameVectorsFile): CheckResult[] {
  const unitQ = (v: FrameVector): Pose => ({ t: [0, 0, 0], q: q4(v.q) });
  const runners: Record<string, (v: FrameVector) => [number, number]> = {
    'local-to-enu': (v) => [maxErr(core.convertPoint('local', 'enu', v3(v.input)), v.expected), TOL_M],
    'enu-to-local': (v) => [maxErr(core.convertPoint('enu', 'local', v3(v.input)), v.expected), TOL_M],
    'local-to-unity': (v) => [maxErr(core.convertPoint('local', 'unity', v3(v.input)), v.expected), TOL_M],
    'yaw90-apply': (v) => [maxErr(core.apply({ t: v3(v.pose!.t), q: q4(v.pose!.q) }, v3(v.point)), v.expected), TOL_M],
    'yaw90-to-enu': (v) => [quatAngle(core.convertPose('local', 'enu', unitQ(v)).q, q4(v.expected)), TOL_RAD],
    'yaw90-to-unity': (v) => [quatAngle(core.convertPose('local', 'unity', unitQ(v)).q, q4(v.expected)), TOL_RAD],
    'ecef-equator': (v) => [maxErr(core.llaToEcef(v.lla![0]!, v.lla![1]!, v.lla![2]!), v.expected), TOL_ECEF_M],
    'ecef-north-pole': (v) => [maxErr(core.llaToEcef(v.lla![0]!, v.lla![1]!, v.lla![2]!), v.expected), TOL_ECEF_M],
  };
  return file.vectors.map((v) => {
    const run = runners[v.id];
    if (!run) return { id: v.id, ok: false, error: NaN, tolerance: 0, note: 'no runner for this vector id' };
    try {
      const [error, tolerance] = run(v);
      return { id: v.id, ok: error <= tolerance, error, tolerance };
    } catch (e) {
      return { id: v.id, ok: false, error: NaN, tolerance: 0, note: String(e) };
    }
  });
}

/** Deterministic PRNG (mulberry32) so failures are reproducible from the seed. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomPose(r: () => number, range = 10): Pose {
  const q: Quat = [r() * 2 - 1, r() * 2 - 1, r() * 2 - 1, r() * 2 - 1];
  const n = Math.hypot(...q) || 1;
  return {
    t: [(r() * 2 - 1) * range, (r() * 2 - 1) * range, (r() * 2 - 1) * range],
    q: [q[0] / n, q[1] / n, q[2] / n, q[3] / n],
  };
}

export interface CrossCheck {
  samples: number;
  seed: number;
  maxTranslationErrM: number;
  maxRotationErrRad: number;
  maxEcefErrM: number;
  maxEnuErrM: number;
  ok: boolean;
}

/** WASM core vs the TS reference implementation on random poses and geodetic points. */
export function crossCheckWithTs(core: ArMapCore, samples = 2000, seed = 7): CrossCheck {
  const r = rng(seed);
  let t = 0;
  let rot = 0;
  let ecef = 0;
  let enu = 0;
  const upd = (e: { t: number; r: number }) => {
    t = Math.max(t, e.t);
    rot = Math.max(rot, e.r);
  };
  for (let i = 0; i < samples; i++) {
    const a = randomPose(r);
    const b = randomPose(r);
    const p: Vec3 = [(r() * 2 - 1) * 10, (r() * 2 - 1) * 10, (r() * 2 - 1) * 10];
    t = Math.max(t, maxErr(core.apply(a, p), tsApply(a as TsPose, p)));
    upd(poseErr(core.compose(a, b), tsCompose(a as TsPose, b as TsPose)));
    upd(poseErr(core.inverse(a), tsInvert(a as TsPose)));
    upd(poseErr(core.convertPose('local', 'enu', a), poseLocalToEnu(a as TsPose)));
    upd(poseErr(core.convertPose('local', 'unity', a), poseLocalToUnity(a as TsPose)));
    t = Math.max(t, maxErr(core.convertPoint('local', 'enu', p), localToEnu(p)));
    t = Math.max(t, maxErr(core.convertPoint('local', 'unity', p), localToUnity(p)));
    const lat = (r() * 2 - 1) * 89.9;
    const lon = (r() * 2 - 1) * 180;
    const h = (r() * 2 - 1) * 1000;
    const x = core.llaToEcef(lat, lon, h);
    ecef = Math.max(ecef, maxErr(x, ecefFromLla(lat, lon, h)));
    const near: Vec3 = [x[0] + p[0] * 100, x[1] + p[1] * 100, x[2] + p[2] * 100];
    enu = Math.max(enu, maxErr(core.ecefToEnu(lat, lon, h, near), enuFromEcef(near, lat, lon, h)));
  }
  return {
    samples,
    seed,
    maxTranslationErrM: t,
    maxRotationErrRad: rot,
    maxEcefErrM: ecef,
    maxEnuErrM: enu,
    ok: t <= TOL_M && rot <= TOL_RAD && ecef <= TOL_ECEF_M && enu <= TOL_ECEF_M,
  };
}

export interface Timing {
  op: string;
  wasmNsPerCall: number;
  tsNsPerCall: number;
}

/**
 * Per-call cost including the JS↔WASM copy, which is what a prototype pays per frame.
 * Rough numbers for comparing phones, not a micro-benchmark.
 */
export function timeHotPaths(core: ArMapCore, calls = 20000, now: () => number = () => performance.now()): Timing[] {
  const r = rng(11);
  const poses = Array.from({ length: 64 }, () => randomPose(r));
  const pts: Vec3[] = poses.map((p) => p.t);
  let sink = 0;
  const run = (fn: (i: number) => number) => {
    for (let i = 0; i < 1000; i++) sink += fn(i); // warm-up / JIT
    const t0 = now();
    for (let i = 0; i < calls; i++) sink += fn(i);
    return ((now() - t0) * 1e6) / calls;
  };
  const ops: [string, (i: number) => number, (i: number) => number][] = [
    ['apply', (i) => core.apply(poses[i & 63]!, pts[(i + 1) & 63]!)[0], (i) => tsApply(poses[i & 63] as TsPose, pts[(i + 1) & 63]!)[0]],
    ['compose', (i) => core.compose(poses[i & 63]!, poses[(i + 1) & 63]!).t[0], (i) => tsCompose(poses[i & 63] as TsPose, poses[(i + 1) & 63] as TsPose).t[0]],
    ['inverse', (i) => core.inverse(poses[i & 63]!).t[0], (i) => tsInvert(poses[i & 63] as TsPose).t[0]],
  ];
  const out = ops.map(([op, w, s]) => ({ op, wasmNsPerCall: run(w), tsNsPerCall: run(s) }));
  if (sink === 42.4242) console.log(sink); // keep the work observable
  return out;
}
