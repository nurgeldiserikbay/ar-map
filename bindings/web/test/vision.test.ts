/**
 * Per-frame vision kernels in the C++ core (core/src/vision.cpp) through WASM
 * against the TypeScript reference (prototypes/visual-tracking/src/vision.ts):
 * KLT, affine templates, corner detection and PnP refinement must give the SAME
 * numbers, not close ones. Then a short synthetic tracking run with each
 * implementation must produce identical poses. The bench
 * (npm run bench -- --vision check in prototypes/visual-tracking) compares
 * every call of the full scenarios.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { ArCoreError, loadArMapCore, type ArMapCore } from '../src/index.ts';
import { tsVision, type VisionKernels } from '../../../prototypes/visual-tracking/src/vision.ts';
import { WasmVision, visionWorkspaceOptions } from '../../../prototypes/visual-tracking/src/vision-wasm.ts';
import { Pyramid, makeGray, type Gray } from '../../../prototypes/visual-tracking/src/image.ts';
import { occupancy } from '../../../prototypes/visual-tracking/src/features.ts';
import { expSO3, mvec, type Rt, type Vec3 } from '../../../prototypes/visual-tracking/src/geometry.ts';
import type { Corr } from '../../../prototypes/visual-tracking/src/pnp.ts';
import { scenarios } from '../../../prototypes/visual-tracking/sim/scenarios.ts';
import { runScenario } from '../../../prototypes/visual-tracking/sim/runner.ts';

const wasm = readFileSync(fileURLToPath(new URL('../gen/ar_map_core.wasm', import.meta.url)));
let core: ArMapCore;
/** One workspace for all tests (WASM memory is fixed); a fresh WasmVision per test, as the worker does per tracker. */
let ws: ReturnType<ArMapCore['createVisionWorkspace']>;
beforeAll(async () => {
  core = await loadArMapCore({ wasmBinary: wasm });
  ws = core.createVisionWorkspace(visionWorkspaceOptions());
});

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Blobby random texture, shifted by (sx, sy) and slightly rotated/scaled, with noise. */
function texture(w: number, h: number, seed: number, sx = 0, sy = 0, rot = 0, sc = 1): Gray {
  const r = rng(seed);
  const blobs = Array.from({ length: 500 }, () => ({ x: r() * w, y: r() * h, s: 1.5 + r() * 4, a: (r() - 0.5) * 300 }));
  const g = makeGray(w, h);
  const c = Math.cos(rot), s = Math.sin(rot);
  const nz = rng(seed + 99);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = (c * (x - w / 2 - sx) + s * (y - h / 2 - sy)) / sc + w / 2;
      const v = (-s * (x - w / 2 - sx) + c * (y - h / 2 - sy)) / sc + h / 2;
      let val = 120;
      for (const b of blobs) val += b.a * Math.exp(-((u - b.x) ** 2 + (v - b.y) ** 2) / (2 * b.s * b.s));
      g.d[y * w + x] = Math.max(0, Math.min(255, val + (nz() - 0.5) * 4));
    }
  return g;
}

/** Exact equality of two numbers (NaN = NaN, +0 = −0 is NOT assumed: same bits up to the sign of zero). */
const same = (a: number, b: number) => a === b || (Number.isNaN(a) && Number.isNaN(b));
function expectSame(a: readonly number[], b: readonly number[], what: string): void {
  expect(b.length, what).toBe(a.length);
  const bad = a.findIndex((x, i) => !same(x, b[i]!));
  expect(bad, `${what}: first difference at ${bad} (${a[bad]} vs ${b[bad]})`).toBe(-1);
}

describe('vision kernels: C++/WASM = TypeScript, bit for bit', () => {
  for (const seed of [1, 2, 3]) {
    it(`KLT, templates, detector on random textures (seed ${seed})`, () => {
      const W = 320, H = 240;
      const r = rng(seed * 7);
      const a = texture(W, H, seed);
      const b = texture(W, H, seed, (r() - 0.5) * 12, (r() - 0.5) * 12, (r() - 0.5) * 0.08, 1 + (r() - 0.5) * 0.08);
      const pa = new Pyramid(3).build(a);
      const pb = new Pyramid(3).build(b);
      const wv = new WasmVision(ws);
      // Frame 1 = a (previous), frame 2 = b (current), as the tracker does.
      wv.beginFrame(pa.levels, []);
      const corners = tsVision.detectCorners(a, { cell: 24, border: 10 });
      const cw = wv.detectCorners(a, { cell: 24, border: 10 });
      expectSame(corners.flatMap((c) => [c.x, c.y, c.score]), cw.flatMap((c) => [c.x, c.y, c.score]), 'detect');
      expect(corners.length).toBeGreaterThan(30);
      const occ = occupancy(W, H, 24, corners.slice(0, 20));
      expectSame(tsVision.detectCorners(a, { cell: 24, occupied: occ, max: 30 }).flatMap((c) => [c.x, c.y, c.score]), wv.detectCorners(a, { cell: 24, occupied: occ, max: 30 }).flatMap((c) => [c.x, c.y, c.score]), 'detect occupied');
      const tplT = tsVision.newTemplates(a, corners);
      const tplW = wv.newTemplates(a, corners);
      expect(tplW.map((t) => t.ok)).toEqual(tplT.map((t) => t.ok));
      wv.beginFrame(pb.levels, tplW);
      const guesses = corners.map((c, i) => (i % 3 ? null : { x: c.x + (r() - 0.5) * 6, y: c.y + (r() - 0.5) * 6 }));
      for (const o of [{}, { radius: 3, maxFbPx: Infinity }, { radius: 5, iterations: 4, minEigen: 20 }]) {
        const kt = tsVision.trackPoints(pa.levels, pb.levels, corners, guesses, o);
        const kw = wv.trackPoints(pa.levels, pb.levels, corners, guesses, o);
        expectSame(kt.flatMap((p) => [p.x, p.y, p.residual, p.fb, +p.ok]), kw.flatMap((p) => [p.x, p.y, p.residual, p.fb, +p.ok]), `klt ${JSON.stringify(o)}`);
        if (!('iterations' in o)) expect(kt.filter((p) => p.ok).length).toBeGreaterThan(corners.length / 2);
      }
      expect(wv.fallbacks).toBe(0);
      const kt = tsVision.trackPoints(pa.levels, pb.levels, corners, guesses);
      const items = (tpls: typeof tplT) => kt.map((p, i) => ({ tpl: tpls[i]!, x: p.x, y: p.y }));
      // Twice: the second pass starts from the warps the first one stored.
      for (let pass = 0; pass < 2; pass++) {
        const at = tsVision.alignTemplates(b, items(tplT));
        const aw = wv.alignTemplates(b, items(tplW));
        expectSame(at.flatMap((x) => (x ? [x.x, x.y, x.residual] : [NaN])), aw.flatMap((x) => (x ? [x.x, x.y, x.residual] : [NaN])), `align pass ${pass}`);
        expect(at.filter(Boolean).length).toBeGreaterThan(corners.length / 3);
      }
    });
  }

  it('PnP refinement with outliers, weights and points behind the camera', () => {
    const wv = new WasmVision(ws);
    const K = { fx: 280, fy: 280, cx: 159.5, cy: 119.5, width: 320, height: 240 };
    for (let seed = 1; seed <= 20; seed++) {
      const r = rng(seed);
      const R = expSO3([(r() - 0.5) * 0.6, (r() - 0.5) * 0.6, (r() - 0.5) * 0.3]);
      const T: Rt = { R, t: [(r() - 0.5) * 0.4, (r() - 0.5) * 0.4, (r() - 0.5) * 0.4] };
      const n = 6 + Math.floor(r() * 150);
      const corrs: Corr[] = [];
      for (let i = 0; i < n; i++) {
        const X: Vec3 = [(r() - 0.5) * 3, (r() - 0.5) * 2, 1 + r() * 4];
        const c = mvec(R, X).map((v, k) => v + T.t[k]!) as Vec3;
        let p = { x: (K.fx * c[0]) / c[2] + K.cx + (r() - 0.5), y: (K.fy * c[1]) / c[2] + K.cy + (r() - 0.5) };
        if (r() < 0.15) p = { x: r() * 320, y: r() * 240 };
        corrs.push(r() < 0.1 ? { X: [X[0], X[1], -X[2]], p } : { X, p, w: r() < 0.2 ? 3 : undefined });
      }
      const start: Rt = { R: mulR(expSO3([(r() - 0.5) * 0.1, (r() - 0.5) * 0.1, (r() - 0.5) * 0.1]), R), t: T.t.map((v) => v + (r() - 0.5) * 0.1) as Vec3 };
      for (const o of [{}, { inlierPx: 1.5, huberPx: 1 }, { iterations: 2 }]) {
        const a = tsVision.refinePose(K, corrs, start, o);
        const b = wv.refinePose(K, corrs, start, o);
        expectSame([...a.T.R, ...a.T.t, a.nInliers, a.rmsPx, a.conditioning, a.relStd1px, ...a.H, ...a.inliers.map(Number)], [...b.T.R, ...b.T.t, b.nInliers, b.rmsPx, b.conditioning, b.relStd1px, ...b.H, ...b.inliers.map(Number)], `pnp seed ${seed} ${JSON.stringify(o)}`);
      }
    }
  });

  it('rejects bad input with ArCoreError', () => {
    const small = core.createVisionWorkspace({ maxPixels: 64 * 48, tplRadius: 5, tplCapacity: 4 });
    const g = makeGray(80, 60);
    expect(() => small.setImage(0, [g])).toThrowError(ArCoreError);
    expect(() => small.detectCorners(1, { cell: 8, radius: 2, minScore: 60, border: 8, max: 0 }, null)).toThrowError(ArCoreError);
    expect(() => small.tplInit(0, new Float64Array(2), Int32Array.of(4))).toThrowError(ArCoreError);
    small.dispose();
  });
});

function mulR(A: Rt['R'], B: Rt['R']): Rt['R'] {
  const C = new Array<number>(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) C[r * 3 + c] = A[r * 3]! * B[c]! + A[r * 3 + 1]! * B[3 + c]! + A[r * 3 + 2]! * B[6 + c]!;
  return C as Rt['R'];
}

describe('tracking with C++/WASM vision kernels = tracking with TypeScript', () => {
  it('walk-1m (3 s, IMU): identical poses, tracks and landmarks every frame', () => {
    const s = scenarios().find((x) => x.name === 'walk-1m')!;
    const run = (vision: VisionKernels | undefined) => runScenario(s, { fps: 15, maxSeconds: 3, imu: {}, vision }).frames;
    const a = run(undefined);
    const b = run(new WasmVision(ws));
    expect(b.length).toBe(a.length);
    a.forEach((f, i) => {
      const g = b[i]!;
      expect(g.out.state, `frame ${i}`).toBe(f.out.state);
      expectSame(f.out.pose ? [...f.out.pose.t, ...f.out.pose.q] : [], g.out.pose ? [...g.out.pose.t, ...g.out.pose.q] : [], `pose frame ${i}`);
      expect(g.out.stats, `stats frame ${i}`).toEqual(f.out.stats);
    });
    expect(a.filter((f) => f.out.state === 'tracking').length).toBeGreaterThan(a.length / 2);
  }, 120_000);
});
