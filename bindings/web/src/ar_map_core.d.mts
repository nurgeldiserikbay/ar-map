// Types of the Emscripten output gen/ar_map_core.mjs. scripts/build-wasm.sh copies this file
// next to it as gen/ar_map_core.d.mts, so packages with allowJs (prototypes) also get these
// types instead of reading the generated JavaScript.
export interface ArMapCoreModule {
  HEAPF64: Float64Array;
  HEAPF32: Float32Array;
  HEAPU8: Uint8Array;
  HEAP32: Int32Array;
  _malloc(bytes: number): number;
  _free(ptr: number): void;
  _ar_abi_version(): number;
  _ar_apply(pose: number, point: number, out: number): number;
  _ar_compose(parent: number, child: number, out: number): number;
  _ar_inverse(pose: number, out: number): number;
  _ar_convert_point(from: number, to: number, point: number, out: number): number;
  _ar_convert_pose(from: number, to: number, pose: number, out: number): number;
  _ar_lla_to_ecef(latDeg: number, lonDeg: number, heightM: number, out: number): number;
  _ar_ecef_to_enu(latDeg: number, lonDeg: number, heightM: number, ecef: number, out: number): number;
  _ar_cov_validate(c: number): number;
  _ar_cov_transform(parentFromOld: number, c: number, out: number): number;
  _ar_cov_compose_independent(a: number, ca: number, cb: number, out: number): number;
  _ar_cov_point(parentPoint: number, c: number, out: number): number;
  _ar_cov_mahalanobis6(innovation: number, residual: number, out: number): number;
  _ar_ba_solve(
    K: number, nPoses: number, poses: number, poseFixed: number,
    nPoints: number, points: number, pointFixed: number,
    nObs: number, obsIdx: number, obsXy: number,
    nPriors: number, priorIdx: number, priorRel: number,
    sigmaPx: number, huberPx: number, iterations: number, stats: number,
  ): number;
  _ar_ba_solve_planes(
    K: number, nPoses: number, poses: number, poseFixed: number,
    nPoints: number, points: number, pointFixed: number,
    nObs: number, obsIdx: number, obsXy: number,
    nPriors: number, priorIdx: number, priorRel: number,
    nPlanes: number, planeIdx: number, planeNd: number,
    sigmaPx: number, huberPx: number, iterations: number, stats: number,
  ): number;
  _ar_klt_track(
    prev: number, prevDims: number, prevLevels: number,
    next: number, nextDims: number, nextLevels: number,
    n: number, pts: number, guesses: number, opts: number, out: number, ok: number,
  ): number;
  _ar_tpl_record_size(r: number): number;
  _ar_tpl_init(g: number, w: number, h: number, r: number, n: number, xy: number, slab: number, slot: number): number;
  _ar_tpl_align(g: number, w: number, h: number, r: number, n: number, xy: number, slab: number, slot: number, opts: number, out: number, ok: number): number;
  _ar_corners_detect(g: number, w: number, h: number, opts: number, occupied: number, cap: number, out: number, nOut: number): number;
  _ar_pnp_refine(K: number, n: number, X: number, p: number, wt: number, init: number, opts: number, T: number, inliers: number, H: number, stats: number): number;
}
export interface ModuleOptions {
  wasmBinary?: ArrayBuffer | Uint8Array;
  locateFile?: (path: string, prefix: string) => string;
}
declare const createArMapCoreModule: (options?: ModuleOptions) => Promise<ArMapCoreModule>;
export default createArMapCoreModule;

