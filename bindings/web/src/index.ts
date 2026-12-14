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
   * 2 per observation, priorIdx 2 and priorRel 10 (rel row-major, then σ rad) per gyro prior,
   * optional planeIdx 1 and planeNd 5 (nx, ny, nz, d, σ m) per plane prior on a point.
   * Returns new arrays; the inputs are not modified.
   */
  bundleAdjust(p: BaFlatProblem): BaFlatResult;
  /**
   * Per-frame vision kernels (core/include/ar_map/vision.h) over a persistent
   * workspace in WASM memory: image pyramids are uploaded once per frame and
   * affine templates live there between frames, so each stage is one call.
   */
  createVisionWorkspace(o: VisionWorkspaceOptions): VisionWorkspace;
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
  /** Plane priors (ar_ba_solve_planes): point index, and nx, ny, nz, d, σ per prior. */
  planeIdx?: Int32Array;
  planeNd?: Float64Array;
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

export interface GrayLevel {
  w: number;
  h: number;
  d: Float32Array;
}

export interface VisionWorkspaceOptions {
  /** Largest level-0 image, pixels (w·h). */
  maxPixels: number;
  /** Image slots (pyramids kept in WASM memory), default 3. */
  imageSlots?: number;
  /** Affine template window half size (src/klt.ts AffineTemplate r). */
  tplRadius: number;
  /** Template records kept at once. */
  tplCapacity: number;
}

export interface KltFlatOptions {
  radius: number;
  iterations: number;
  maxResidual: number;
  /** +Infinity disables the forward–backward check. */
  maxFbPx: number;
  minEigen: number;
}

export interface VisionWorkspace {
  readonly tplRadius: number;
  readonly tplCapacity: number;
  /** Copy a pyramid (level 0 first) into an image slot. */
  setImage(slot: number, levels: readonly GrayLevel[]): void;
  /** out[4n] = x, y, residual, fb; ok[n]. */
  kltTrack(prevSlot: number, nextSlot: number, pts: Float64Array, guesses: Float64Array, o: KltFlatOptions): { out: Float64Array; ok: Uint8Array };
  /** Build templates from level 0 of an image slot at xy[2n] into template slots. */
  tplInit(imageSlot: number, xy: Float64Array, slots: Int32Array): void;
  /** Whether a template record is usable (its normal matrix was invertible). */
  tplOk(slot: number): boolean;
  /** out[3n] = x, y, residual; ok[n]. Updates the records (warp, brightness). */
  tplAlign(imageSlot: number, xy: Float64Array, slots: Int32Array, maxResidual: number, iterations: number): { out: Float64Array; ok: Uint8Array };
  /** Corners x, y, score (best first) on level 0 of an image slot. */
  detectCorners(imageSlot: number, o: { cell: number; radius: number; minScore: number; border: number; max: number }, occupied: Uint8Array | null): Float64Array;
  /** Robust Gauss–Newton pose refinement. X[3n], p[2n], w[n], init[12] = R (row-major) then t. */
  pnpRefine(
    K: ArrayLike<number>,
    X: Float64Array,
    p: Float64Array,
    w: Float64Array,
    init: Float64Array,
    o: { iterations: number; huberPx: number; inlierPx: number },
  ): { T: Float64Array; inliers: Uint8Array; H: Float64Array; nInliers: number; rmsPx: number; conditioning: number; relStd1px: number };
  dispose(): void;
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
      const planeIdx = p.planeIdx ?? new Int32Array(0);
      const planeNd = p.planeNd ?? new Float64Array(0);
      const nL = planeIdx.length;
      if (p.K.length !== 4 || p.poses.length !== 12 * nP || p.points.length !== 3 * nX || p.obsXy.length !== 2 * nO || p.priorRel.length !== 10 * nQ || planeNd.length !== 5 * nL || !Number.isInteger(nO) || !Number.isInteger(nQ))
        throw new ArCoreError('bundleAdjust', 'INVALID', 1);
      // One block per call: doubles first (8-byte aligned), then int32, then bytes.
      const nd = 4 + 12 * nP + 3 * nX + 2 * nO + 10 * nQ + 5 * nL + 4;
      const ni = 2 * nO + 2 * nQ + nL;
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
        const pPlaneNd = at(planeNd);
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
        const pPlaneIdx = ii << 2;
        i32.set(planeIdx, ii);
        ii += nL;
        const pPoseFixed = ii << 2;
        m.HEAPU8.set(p.poseFixed, pPoseFixed);
        const pPointFixed = pPoseFixed + nP;
        m.HEAPU8.set(p.pointFixed, pPointFixed);
        check(
          'bundleAdjust',
          m._ar_ba_solve_planes(pK, nP, pPoses, pPoseFixed, nX, pPoints, pPointFixed, nO, pObsIdx, pXy, nQ, pPriorIdx, pRel, nL, pPlaneIdx, pPlaneNd, p.sigmaPx, p.huberPx, p.iterations, pStats),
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
    createVisionWorkspace: (o) => makeVisionWorkspace(m, o, check),
    memoryBytes: () => m.HEAPU8.byteLength,
  };
}

const MAX_LEVELS = 8;

function makeVisionWorkspace(m: ArMapCoreModule, o: VisionWorkspaceOptions, check: (fn: string, code: number) => void): VisionWorkspace {
  const nSlots = o.imageSlots ?? 3;
  // A pyramid of 2× box levels holds < 4/3 of level 0.
  const slotFloats = Math.ceil((o.maxPixels * 4) / 3) + 64;
  const recSize = m._ar_tpl_record_size(o.tplRadius);
  const imgBase = m._malloc(nSlots * slotFloats * 4);
  const dimsBase = m._malloc(nSlots * MAX_LEVELS * 2 * 4);
  const slab = m._malloc(o.tplCapacity * recSize * 8);
  if (!imgBase || !dimsBase || !slab) {
    for (const p of [imgBase, dimsBase, slab]) if (p) m._free(p);
    throw new ArCoreError('createVisionWorkspace', 'RANGE', 2);
  }
  const levels = new Int32Array(nSlots);
  const imgPtr = (s: number) => imgBase + s * slotFloats * 4;
  const dimsPtr = (s: number) => dimsBase + s * MAX_LEVELS * 8;
  // Per-call arrays: one block that only grows.
  let scratch = 0;
  let scratchBytes = 0;
  const ensure = (bytes: number) => {
    if (bytes <= scratchBytes) return scratch;
    if (scratch) m._free(scratch);
    scratchBytes = Math.max(bytes, 2 * scratchBytes, 64 * 1024);
    scratch = m._malloc(scratchBytes);
    if (!scratch) {
      scratchBytes = 0;
      throw new ArCoreError('vision', 'RANGE', 2);
    }
    return scratch;
  };
  /** Lay out arrays in the scratch block (8-byte aligned each); returns byte offsets. */
  const layout = (sizes: number[]) => {
    const offs: number[] = [];
    let b = 0;
    for (const n of sizes) {
      offs.push(b);
      b += Math.ceil(n / 8) * 8;
    }
    const base = ensure(b);
    return offs.map((x) => base + x);
  };
  const putF64 = (ptr: number, a: ArrayLike<number>) => m.HEAPF64.set(a, ptr >> 3);
  const level0 = (s: number) => {
    if (!(s >= 0 && s < nSlots) || levels[s] === 0) throw new ArCoreError('vision', 'INVALID', 1);
    const d = m.HEAP32.subarray(dimsPtr(s) >> 2, (dimsPtr(s) >> 2) + 2);
    return { ptr: imgPtr(s), w: d[0]!, h: d[1]! };
  };
  const tplSlotsOk = (slots: Int32Array) => {
    for (const s of slots) if (!(s >= 0 && s < o.tplCapacity)) throw new ArCoreError('vision', 'INVALID', 1);
  };
  return {
    tplRadius: o.tplRadius,
    tplCapacity: o.tplCapacity,
    setImage(slot, lv) {
      if (!(slot >= 0 && slot < nSlots) || lv.length < 1 || lv.length > MAX_LEVELS) throw new ArCoreError('setImage', 'INVALID', 1);
      let off = 0;
      for (const l of lv) off += l.w * l.h;
      if (off > slotFloats || lv[0]!.w * lv[0]!.h > o.maxPixels) throw new ArCoreError('setImage', 'RANGE', 2);
      let f = imgPtr(slot) >> 2;
      const dims = m.HEAP32;
      let di = dimsPtr(slot) >> 2;
      for (const l of lv) {
        if (l.d.length !== l.w * l.h) throw new ArCoreError('setImage', 'INVALID', 1);
        m.HEAPF32.set(l.d, f);
        f += l.w * l.h;
        dims[di++] = l.w;
        dims[di++] = l.h;
      }
      levels[slot] = lv.length;
    },
    kltTrack(a, b, pts, guesses, k) {
      level0(a);
      level0(b);
      const n = pts.length / 2;
      if (!Number.isInteger(n) || guesses.length !== pts.length) throw new ArCoreError('kltTrack', 'INVALID', 1);
      const [pPts, pG, pOpt, pOut, pOk] = layout([16 * n, 16 * n, 40, 32 * n, n]);
      putF64(pPts!, pts);
      putF64(pG!, guesses);
      putF64(pOpt!, [k.radius, k.iterations, k.maxResidual, k.maxFbPx, k.minEigen]);
      check('kltTrack', m._ar_klt_track(imgPtr(a), dimsPtr(a), levels[a]!, imgPtr(b), dimsPtr(b), levels[b]!, n, pPts!, pG!, pOpt!, pOut!, pOk!));
      return { out: m.HEAPF64.slice(pOut! >> 3, (pOut! >> 3) + 4 * n), ok: m.HEAPU8.slice(pOk!, pOk! + n) };
    },
    tplInit(s, xy, slots) {
      const g = level0(s);
      tplSlotsOk(slots);
      const n = slots.length;
      if (xy.length !== 2 * n) throw new ArCoreError('tplInit', 'INVALID', 1);
      const [pXy, pSl] = layout([16 * n, 4 * n]);
      putF64(pXy!, xy);
      m.HEAP32.set(slots, pSl! >> 2);
      check('tplInit', m._ar_tpl_init(g.ptr, g.w, g.h, o.tplRadius, n, pXy!, slab, pSl!));
    },
    tplOk(slot) {
      return m.HEAPF64[(slab >> 3) + slot * recSize]! !== 0;
    },
    tplAlign(s, xy, slots, maxResidual, iterations) {
      const g = level0(s);
      tplSlotsOk(slots);
      const n = slots.length;
      if (xy.length !== 2 * n) throw new ArCoreError('tplAlign', 'INVALID', 1);
      const [pXy, pSl, pOpt, pOut, pOk] = layout([16 * n, 4 * n, 16, 24 * n, n]);
      putF64(pXy!, xy);
      m.HEAP32.set(slots, pSl! >> 2);
      putF64(pOpt!, [maxResidual, iterations]);
      check('tplAlign', m._ar_tpl_align(g.ptr, g.w, g.h, o.tplRadius, n, pXy!, slab, pSl!, pOpt!, pOut!, pOk!));
      return { out: m.HEAPF64.slice(pOut! >> 3, (pOut! >> 3) + 3 * n), ok: m.HEAPU8.slice(pOk!, pOk! + n) };
    },
    detectCorners(s, k, occupied) {
      const g = level0(s);
      const cap = Math.ceil(g.w / k.cell) * Math.ceil(g.h / k.cell);
      const [pOpt, pOcc, pOut, pN] = layout([40, occupied ? occupied.length : 0, 24 * cap, 4]);
      putF64(pOpt!, [k.cell, k.radius, k.minScore, k.border, k.max]);
      if (occupied) m.HEAPU8.set(occupied, pOcc!);
      check('detectCorners', m._ar_corners_detect(g.ptr, g.w, g.h, pOpt!, occupied ? pOcc! : 0, cap, pOut!, pN!));
      const cnt = m.HEAP32[pN! >> 2]!;
      return m.HEAPF64.slice(pOut! >> 3, (pOut! >> 3) + 3 * cnt);
    },
    pnpRefine(K, X, p, w, init, k) {
      const n = w.length;
      if (K.length !== 4 || X.length !== 3 * n || p.length !== 2 * n || init.length !== 12) throw new ArCoreError('pnpRefine', 'INVALID', 1);
      const [pK, pX, pP, pW, pI, pOpt, pT, pH, pSt, pIn] = layout([32, 24 * n, 16 * n, 8 * n, 96, 24, 96, 288, 32, n]);
      putF64(pK!, K);
      putF64(pX!, X);
      putF64(pP!, p);
      putF64(pW!, w);
      putF64(pI!, init);
      putF64(pOpt!, [k.iterations, k.huberPx, k.inlierPx]);
      check('pnpRefine', m._ar_pnp_refine(pK!, n, pX!, pP!, pW!, pI!, pOpt!, pT!, pIn!, pH!, pSt!));
      const h = m.HEAPF64;
      const st = pSt! >> 3;
      return {
        T: h.slice(pT! >> 3, (pT! >> 3) + 12),
        inliers: m.HEAPU8.slice(pIn!, pIn! + n),
        H: h.slice(pH! >> 3, (pH! >> 3) + 36),
        nInliers: h[st]!,
        rmsPx: h[st + 1]!,
        conditioning: h[st + 2]!,
        relStd1px: h[st + 3]!,
      };
    },
    dispose() {
      for (const p of [imgBase, dimsBase, slab, scratch]) if (p) m._free(p);
      scratch = 0;
      scratchBytes = 0;
    },
  };
}
