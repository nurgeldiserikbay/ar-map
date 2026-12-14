/**
 * Local bundle adjustment through the C++ core compiled to WebAssembly
 * (core/src/ba.cpp, bindings/web). Same model and operation order as
 * src/ba.ts; this file only packs a BaProblem into flat arrays, makes ONE call
 * across the JS↔WASM boundary for the whole window, and unpacks the result.
 *
 * The solver object is passed in (structural type), so the tracker does not
 * depend on the WASM build: without it, src/ba.ts is used.
 */
import type { BaProblem, BaResult } from './ba.ts';
import type { Mat3, Rt, Vec3 } from './geometry.ts';

/** The part of bindings/web ArMapCore used here. */
export interface FlatBaSolver {
  bundleAdjust(p: {
    K: ArrayLike<number>;
    poses: Float64Array;
    poseFixed: Uint8Array;
    points: Float64Array;
    pointFixed: Uint8Array;
    obsIdx: Int32Array;
    obsXy: Float64Array;
    priorIdx: Int32Array;
    priorRel: Float64Array;
    planeIdx?: Int32Array;
    planeNd?: Float64Array;
    sigmaPx: number;
    huberPx: number;
    iterations: number;
  }): { poses: Float64Array; points: Float64Array; cost0: number; cost: number; iterations: number; outliers: number };
}

export type BaSolve = (p: BaProblem) => BaResult;

export function wasmBundleAdjust(core: FlatBaSolver): BaSolve {
  return (p) => {
    const nP = p.poses.length;
    const nX = p.points.length;
    const poses = new Float64Array(12 * nP);
    p.poses.forEach((T, i) => {
      poses.set(T.R, 12 * i);
      poses.set(T.t, 12 * i + 9);
    });
    const points = new Float64Array(3 * nX);
    p.points.forEach((X, j) => points.set(X, 3 * j));
    const obsIdx = new Int32Array(2 * p.obs.length);
    const obsXy = new Float64Array(2 * p.obs.length);
    p.obs.forEach((o, k) => {
      obsIdx[2 * k] = o.pose;
      obsIdx[2 * k + 1] = o.point;
      obsXy[2 * k] = o.x;
      obsXy[2 * k + 1] = o.y;
    });
    const priorIdx = new Int32Array(2 * p.rotPriors.length);
    const priorRel = new Float64Array(10 * p.rotPriors.length);
    p.rotPriors.forEach((q, k) => {
      priorIdx[2 * k] = q.i;
      priorIdx[2 * k + 1] = q.j;
      priorRel.set(q.rel, 10 * k);
      priorRel[10 * k + 9] = q.sigma;
    });
    const planes = p.planePriors ?? [];
    const planeIdx = Int32Array.from(planes, (q) => q.point);
    const planeNd = new Float64Array(5 * planes.length);
    planes.forEach((q, k) => planeNd.set([q.n[0], q.n[1], q.n[2], q.d, q.sigma], 5 * k));
    const r = core.bundleAdjust({
      K: [p.K.fx, p.K.fy, p.K.cx, p.K.cy],
      poses,
      poseFixed: Uint8Array.from(p.poseFixed, (b) => (b ? 1 : 0)),
      points,
      pointFixed: Uint8Array.from(p.pointFixed, (b) => (b ? 1 : 0)),
      obsIdx,
      obsXy,
      priorIdx,
      priorRel,
      planeIdx,
      planeNd,
      sigmaPx: p.sigmaPx,
      huberPx: p.huberPx,
      iterations: p.iterations ?? 6,
    });
    const outPoses: Rt[] = [];
    for (let i = 0; i < nP; i++) {
      const o = 12 * i;
      outPoses.push({ R: Array.from(r.poses.subarray(o, o + 9)) as Mat3, t: [r.poses[o + 9]!, r.poses[o + 10]!, r.poses[o + 11]!] });
    }
    const outPoints: Vec3[] = [];
    for (let j = 0; j < nX; j++) outPoints.push([r.points[3 * j]!, r.points[3 * j + 1]!, r.points[3 * j + 2]!]);
    return { poses: outPoses, points: outPoints, cost0: r.cost0, cost: r.cost, iterations: r.iterations, outliers: r.outliers };
  };
}
