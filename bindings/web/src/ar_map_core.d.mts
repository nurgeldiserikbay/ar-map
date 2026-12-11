// Types of the Emscripten output gen/ar_map_core.mjs. scripts/build-wasm.sh copies this file
// next to it as gen/ar_map_core.d.mts, so packages with allowJs (prototypes) also get these
// types instead of reading the generated JavaScript.
export interface ArMapCoreModule {
  HEAPF64: Float64Array;
  HEAPU8: Uint8Array;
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
}
export interface ModuleOptions {
  wasmBinary?: ArrayBuffer | Uint8Array;
  locateFile?: (path: string, prefix: string) => string;
}
declare const createArMapCoreModule: (options?: ModuleOptions) => Promise<ArMapCoreModule>;
export default createArMapCoreModule;

