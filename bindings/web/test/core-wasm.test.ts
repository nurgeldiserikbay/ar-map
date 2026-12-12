import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { crossCheckWithTs, runFrameVectors, timeHotPaths, type FrameVectorsFile } from '../src/conformance.ts';
import { ArCoreError, loadArMapCore, type ArMapCore, type Pose } from '../src/index.ts';

const wasm = readFileSync(fileURLToPath(new URL('../gen/ar_map_core.wasm', import.meta.url)));
const vectors = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../../tests/contracts/frame-vectors.json', import.meta.url)), 'utf8'),
) as FrameVectorsFile;

let core: ArMapCore;
beforeAll(async () => {
  core = await loadArMapCore({ wasmBinary: wasm });
});

const k = Math.SQRT1_2;
const identity6 = (): number[] => Array.from({ length: 36 }, (_, i) => (i % 7 === 0 ? 1 : 0));

describe('WASM core: C ABI v1', () => {
  it('reports ABI 1', () => expect(core.abiVersion).toBe(1));

  it('passes every vector of tests/contracts/frame-vectors.json', () => {
    const results = runFrameVectors(core, vectors);
    expect(results.length).toBe(vectors.vectors.length);
    for (const r of results) expect(r, r.id).toMatchObject({ ok: true });
  });

  it('matches the TypeScript reference (marker-core) on random poses and geodetic points', () => {
    const c = crossCheckWithTs(core, 5000, 2026);
    expect(c.ok, JSON.stringify(c)).toBe(true);
  });

  it('round-trips compose(p, inverse(p)) to identity', () => {
    const p: Pose = { t: [1, 2, 3], q: [0, k, 0, k] };
    const id = core.compose(p, core.inverse(p));
    expect(Math.max(...id.t.map(Math.abs))).toBeLessThan(1e-12);
    expect(Math.abs(Math.abs(id.q[3]) - 1)).toBeLessThan(1e-12);
  });

  it('turns core statuses into ArCoreError and never returns partial output', () => {
    const bad: Pose = { t: [0, 0, 0], q: [0, 0, 0, 0] };
    expect(() => core.apply(bad, [1, 2, 3])).toThrowError(ArCoreError);
    try {
      core.apply(bad, [1, 2, 3]);
    } catch (e) {
      expect(e).toMatchObject({ fn: 'apply', status: 'INVALID', code: 1 });
    }
    expect(() => core.convertPoint('local', 'enu', [NaN, 0, 0])).toThrowError(/INVALID/);
    expect(() => core.llaToEcef(91, 0, 0)).toThrowError(/INVALID/);
    expect(() => core.convertPoint('local', 'nope' as never, [0, 0, 0])).toThrowError(/INVALID/);
    expect(() => core.apply({ t: [0, 0] as never, q: [0, 0, 0, 1] }, [0, 0, 0])).toThrowError(/INVALID/);
  });

  it('runs the covariance ABI with the same expectations as core/test/uncertainty_test.cpp', () => {
    const c = identity6();
    const p: Pose = { t: [2, 0, 0], q: [0, 0, 0, 1] };
    expect(core.covValidate(c)).toBe(true);
    const out = core.covTransform(p, c);
    expect(out[7]).toBeCloseTo(5, 9);
    expect(out[14]).toBeCloseTo(5, 9);
    expect(out[11]).toBeCloseTo(-2, 9);
    expect(out[16]).toBeCloseTo(2, 9);
    const back = core.covTransform(core.inverse(p), out);
    back.forEach((x, i) => expect(x).toBeCloseTo(c[i]!, 9));
    expect(core.covPoint([2, 0, 0], c)).toEqual([1, 0, 0, 0, 5, 0, 0, 0, 5].map((x) => expect.closeTo(x, 9)));
    expect(core.covComposeIndependent(p, c, c)[7]).toBeCloseTo(6, 9);
    expect(core.mahalanobis6(c, [1, 2, 3, 0, 0, 0])).toBeCloseTo(14, 9);
    const asym = c.slice();
    asym[1] = 2;
    expect(core.covValidate(asym)).toBe(false);
    expect(core.covValidate(c.slice(0, 35))).toBe(false);
    const singular = Array(36).fill(0);
    singular[0] = 1;
    expect(() => core.mahalanobis6(singular, [1, 2, 3, 0, 0, 0])).toThrowError(/INVALID/);
  });

  it('does not grow WASM memory over many calls', () => {
    const before = core.memoryBytes();
    const p: Pose = { t: [1, 2, 3], q: [0, k, 0, k] };
    for (let i = 0; i < 100_000; i++) core.compose(p, p);
    expect(core.memoryBytes()).toBe(before);
    // Fixed 32 MiB (bindings/web/CMakeLists.txt): BA window + vision workspace.
    expect(before).toBeLessThanOrEqual(32 << 20);
  });

  it('times the hot paths (informational)', () => {
    const t = timeHotPaths(core, 20_000);
    console.log(t.map((x) => `${x.op}: wasm ${x.wasmNsPerCall.toFixed(0)} ns, ts ${x.tsNsPerCall.toFixed(0)} ns`).join('; '));
    for (const x of t) expect(Number.isFinite(x.wasmNsPerCall)).toBe(true);
  });
});
