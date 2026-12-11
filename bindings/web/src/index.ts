/**
 * Web adapter for the portable C++20 core (core/, C ABI v1) compiled to WebAssembly.
 *
 * Conventions are the core's (docs/contracts/spatial-frames-v1.md): metres, quaternions
 * [x, y, z, w], Pose {t, q} maps child into parent: p_parent = q · p_child + t.
 * Shapes match prototypes/marker-core/src/math.ts so prototypes can swap implementations.
 *
 * Memory: one fixed scratch block is allocated at load and reused by every call, so calls
 * do not allocate and the WASM heap does not grow (ALLOW_MEMORY_GROWTH=0). Not reentrant:
 * use one instance per worker. A non-OK status from the core throws ArCoreError; the core
 * guarantees outputs are untouched on failure, and nothing partial is returned here.
 */
import createArMapCoreModule, { type ArMapCoreModule, type ModuleOptions } from '../gen/ar_map_core.mjs';

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];
export interface Pose {
  t: Vec3;
  q: Quat;
}
/** local = right-handed Y-up (session/map), enu = East-North-Up (geo only), unity = left-handed Y-up. */
export type Basis = 'local' | 'enu' | 'unity';

/** C ABI major version this adapter was written against. */
export const SUPPORTED_ABI = 1;

const BASIS: Record<Basis, number> = { local: 1, enu: 2, unity: 3 };
const STATUS: Record<number, ArCoreStatus> = { 1: 'INVALID', 2: 'RANGE' };
export type ArCoreStatus = 'INVALID' | 'RANGE' | 'UNKNOWN';

export class ArCoreError extends Error {
  constructor(
    readonly fn: string,
    readonly status: ArCoreStatus,
    readonly code: number,
  ) {
    super(`${fn}: core returned ${status} (${code})`);
    this.name = 'ArCoreError';
  }
}

// Scratch layout, in doubles. ar_cov6 is the largest struct (36 doubles).
const SLOT = 40;
const SLOTS = 4;

export interface ArMapCore {
  readonly abiVersion: number;
  apply(pose: Pose, point: Vec3): Vec3;
  compose(parent: Pose, child: Pose): Pose;
  inverse(pose: Pose): Pose;
  convertPoint(from: Basis, to: Basis, point: Vec3): Vec3;
  convertPose(from: Basis, to: Basis, pose: Pose): Pose;
  llaToEcef(latDeg: number, lonDeg: number, heightM: number): Vec3;
  ecefToEnu(latDeg: number, lonDeg: number, heightM: number, ecef: Vec3): Vec3;
  /** true when c is a finite, symmetric, positive semi-definite 6×6 covariance (row-major, [rho, phi]). */
  covValidate(c: ArrayLike<number>): boolean;
  covTransform(parentFromOld: Pose, c: ArrayLike<number>): number[];
  /** Caller guarantees a and b are independent; correlated estimates must not use this. */
  covComposeIndependent(a: Pose, ca: ArrayLike<number>, cb: ArrayLike<number>): number[];
  covPoint(parentPoint: Vec3, c: ArrayLike<number>): number[];
  mahalanobis6(innovation: ArrayLike<number>, residual: ArrayLike<number>): number;
  /**
   * Local bundle adjustment (core/include/ar_map/ba.h), one call for the whole window.
   * Flat layout: poses 12 per pose (R row-major, then t), points 3 per point, obsIdx/obsXy
   * 2 per observation, priorIdx 2 and priorRel 10 (rel row-major, then σ rad) per gyro prior.
   * Returns new arrays; the inputs are not modified.
   */
  bundleAdjust(p: BaFlatProblem): BaFlatResult;
  /** Bytes of WASM linear memory (constant for the life of the instance). */
  memoryBytes(): number;
}

export interface BaFlatProblem {
  K: ArrayLike<number>;
  poses: Float64Array;
  poseFixed: Uint8Array;
  points: Float64Array;
  pointFixed: Uint8Array;
  obsIdx: Int32Array;
  obsXy: Float64Array;
  priorIdx: Int32Array;
  priorRel: Float64Array;
  sigmaPx: number;
  huberPx: number;
  iterations: number;
}

export interface BaFlatResult {
  poses: Float64Array;
  points: Float64Array;
  cost0: number;
  cost: number;
  iterations: number;
  outliers: number;
}

export interface LoadOptions {
  /** Raw .wasm bytes (Node, tests). In the browser the file is fetched next to the module. */
  wasmBinary?: ArrayBuffer | Uint8Array;
  /** Override where ar_map_core.wasm is fetched from. */
  wasmUrl?: string;
}

export async function loadArMapCore(options: LoadOptions = {}): Promise<ArMapCore> {
  const moduleOptions: ModuleOptions = {};
  if (options.wasmBinary) moduleOptions.wasmBinary = options.wasmBinary;
  if (options.wasmUrl) {
    const url = options.wasmUrl;
    moduleOptions.locateFile = (path, prefix) => (path.endsWith('.wasm') ? url : prefix + path);
  }
  const m = await createArMapCoreModule(moduleOptions);
  const abi = m._ar_abi_version();
  if (abi !== SUPPORTED_ABI) throw new Error(`ar_map core ABI ${abi} is not supported (adapter expects ${SUPPORTED_ABI})`);
  return makeCore(m, abi);
}

function makeCore(m: ArMapCoreModule, abiVersion: number): ArMapCore {
  const base = m._malloc(SLOT * SLOTS * 8);
  if (!base) throw new Error('ar_map core: scratch allocation failed');
  // No memory growth, so the heap view stays valid; re-read defensively anyway.
  const heap = () => m.HEAPF64;
  const ptr = (slot: number) => base + slot * SLOT * 8;
  const idx = (slot: number) => (base >> 3) + slot * SLOT;

  const put = (slot: number, values: ArrayLike<number>, n: number, what: string) => {
    if (values.length !== n) throw new ArCoreError(what, 'INVALID', 1);
    const h = heap();
    const o = idx(slot);
    for (let i = 0; i < n; i++) h[o + i] = values[i]!;
  };
  const putPose = (slot: number, p: Pose, what: string) => {
    put(slot, p.t, 3, what);
    const h = heap();
    const o = idx(slot) + 3;
    if (p.q.length !== 4) throw new ArCoreError(what, 'INVALID', 1);
    for (let i = 0; i < 4; i++) h[o + i] = p.q[i]!;
  };
  const get = (slot: number, n: number): number[] => Array.from(heap().subarray(idx(slot), idx(slot) + n));
  const getVec3 = (slot: number): Vec3 => {
    const h = heap();
    const o = idx(slot);
    return [h[o]!, h[o + 1]!, h[o + 2]!];
  };
  const getPose = (slot: number): Pose => {
    const h = heap();
    const o = idx(slot);
    return { t: [h[o]!, h[o + 1]!, h[o + 2]!], q: [h[o + 3]!, h[o + 4]!, h[o + 5]!, h[o + 6]!] };
  };
  const check = (fn: string, code: number) => {
    if (code !== 0) throw new ArCoreError(fn, STATUS[code] ?? 'UNKNOWN', code);
  };
  const basis = (b: Basis, fn: string) => {
    const v = BASIS[b];
    if (v === undefined) throw new ArCoreError(fn, 'INVALID', 1);
    return v;
  };

  return {
    abiVersion,
    apply(pose, point) {
      putPose(0, pose, 'apply');
      put(1, point, 3, 'apply');
      check('apply', m._ar_apply(ptr(0), ptr(1), ptr(3)));
      return getVec3(3);
    },
    compose(parent, child) {
      putPose(0, parent, 'compose');
      putPose(1, child, 'compose');
      check('compose', m._ar_compose(ptr(0), ptr(1), ptr(3)));
      return getPose(3);
    },
    inverse(pose) {
      putPose(0, pose, 'inverse');
      check('inverse', m._ar_inverse(ptr(0), ptr(3)));
      return getPose(3);
    },
    convertPoint(from, to, point) {
      const a = basis(from, 'convertPoint');
      const b = basis(to, 'convertPoint');
      put(0, point, 3, 'convertPoint');
      check('convertPoint', m._ar_convert_point(a, b, ptr(0), ptr(3)));
      return getVec3(3);
    },
    convertPose(from, to, pose) {
      const a = basis(from, 'convertPose');
      const b = basis(to, 'convertPose');
      putPose(0, pose, 'convertPose');
      check('convertPose', m._ar_convert_pose(a, b, ptr(0), ptr(3)));
      return getPose(3);
    },
    llaToEcef(lat, lon, h) {
      check('llaToEcef', m._ar_lla_to_ecef(lat, lon, h, ptr(3)));
      return getVec3(3);
    },
    ecefToEnu(lat, lon, h, ecef) {
      put(0, ecef, 3, 'ecefToEnu');
      check('ecefToEnu', m._ar_ecef_to_enu(lat, lon, h, ptr(0), ptr(3)));
      return getVec3(3);
    },
    covValidate(c) {
      if (c.length !== 36) return false;
      put(0, c, 36, 'covValidate');
      return m._ar_cov_validate(ptr(0)) === 0;
    },
    covTransform(pose, c) {
      putPose(0, pose, 'covTransform');
      put(1, c, 36, 'covTransform');
      check('covTransform', m._ar_cov_transform(ptr(0), ptr(1), ptr(3)));
      return get(3, 36);
    },
    covComposeIndependent(a, ca, cb) {
      putPose(0, a, 'covComposeIndependent');
      put(1, ca, 36, 'covComposeIndependent');
      put(2, cb, 36, 'covComposeIndependent');
      check('covComposeIndependent', m._ar_cov_compose_independent(ptr(0), ptr(1), ptr(2), ptr(3)));
      return get(3, 36);
    },
    covPoint(point, c) {
      put(0, point, 3, 'covPoint');
      put(1, c, 36, 'covPoint');
      check('covPoint', m._ar_cov_point(ptr(0), ptr(1), ptr(3)));
      return get(3, 9);
    },
    mahalanobis6(innovation, residual) {
      put(0, innovation, 36, 'mahalanobis6');
      put(1, residual, 6, 'mahalanobis6');
      check('mahalanobis6', m._ar_cov_mahalanobis6(ptr(0), ptr(1), ptr(3)));
      return heap()[idx(3)]!;
    },
    bundleAdjust(p) {
      const nP = p.poseFixed.length;
      const nX = p.pointFixed.length;
      const nO = p.obsIdx.length / 2;
      const nQ = p.priorIdx.length / 2;
      if (p.K.length !== 4 || p.poses.length !== 12 * nP || p.points.length !== 3 * nX || p.obsXy.length !== 2 * nO || p.priorRel.length !== 10 * nQ || !Number.isInteger(nO) || !Number.isInteger(nQ))
        throw new ArCoreError('bundleAdjust', 'INVALID', 1);
      // One block per call: doubles first (8-byte aligned), then int32, then bytes.
      const nd = 4 + 12 * nP + 3 * nX + 2 * nO + 10 * nQ + 4;
      const ni = 2 * nO + 2 * nQ;
      const bytes = nd * 8 + ni * 4 + nP + nX + 8;
      const block = m._malloc(bytes);
      if (!block) throw new ArCoreError('bundleAdjust', 'RANGE', 2);
      try {
        const f = heap();
        let d = block >> 3;
        const at = (src: ArrayLike<number>) => {
          const ptr = d << 3;
          for (let i = 0; i < src.length; i++) f[d + i] = src[i]!;
          d += src.length;
          return ptr;
        };
        const pK = at(p.K);
        const pPoses = at(p.poses);
        const pPoints = at(p.points);
        const pXy = at(p.obsXy);
        const pRel = at(p.priorRel);
        const pStats = d << 3;
        d += 4;
        const i32 = new Int32Array(m.HEAPU8.buffer);
        let ii = d << 1;
        const pObsIdx = ii << 2;
        i32.set(p.obsIdx, ii);
        ii += p.obsIdx.length;
        const pPriorIdx = ii << 2;
        i32.set(p.priorIdx, ii);
        ii += p.priorIdx.length;
        const pPoseFixed = ii << 2;
        m.HEAPU8.set(p.poseFixed, pPoseFixed);
        const pPointFixed = pPoseFixed + nP;
        m.HEAPU8.set(p.pointFixed, pPointFixed);
        check(
          'bundleAdjust',
          m._ar_ba_solve(pK, nP, pPoses, pPoseFixed, nX, pPoints, pPointFixed, nO, pObsIdx, pXy, nQ, pPriorIdx, pRel, p.sigmaPx, p.huberPx, p.iterations, pStats),
        );
        const h = heap();
        const s = pStats >> 3;
        return {
          poses: h.slice(pPoses >> 3, (pPoses >> 3) + 12 * nP),
          points: h.slice(pPoints >> 3, (pPoints >> 3) + 3 * nX),
          cost0: h[s]!,
          cost: h[s + 1]!,
          iterations: h[s + 2]!,
          outliers: h[s + 3]!,
        };
      } finally {
        m._free(block);
      }
    },
    memoryBytes: () => m.HEAPU8.byteLength,
  };
}
