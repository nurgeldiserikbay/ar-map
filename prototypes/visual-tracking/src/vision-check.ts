/**
 * Parity harness: the TypeScript kernels drive tracking, the WASM kernels run
 * on the very same inputs on every call, and the largest difference is kept.
 * Used by `npm run bench -- --vision check` and by bindings/web tests.
 * Expected result: zero difference everywhere (same numbers, not close ones).
 */
import type { Intrinsics } from './camera.ts';
import type { Corner, DetectOptions } from './features.ts';
import type { Gray } from './image.ts';
import type { KltOptions, TrackedPoint } from './klt.ts';
import type { Corr, RefineOptions, RefineResult } from './pnp.ts';
import type { Rt } from './geometry.ts';
import { tsVision, type Aligned, type PatchTemplate, type VisionKernels } from './vision.ts';

export interface VisionParity {
  klt: { calls: number; points: number; maxPx: number; okMismatch: number; tsMs: number; wasmMs: number };
  align: { calls: number; templates: number; maxPx: number; okMismatch: number; tsMs: number; wasmMs: number };
  templates: { created: number; okMismatch: number; tsMs: number; wasmMs: number };
  detect: { calls: number; countMismatch: number; maxPx: number; maxScoreRel: number; tsMs: number; wasmMs: number };
  pnp: { calls: number; maxEntry: number; inlierMismatch: number; maxStatRel: number; tsMs: number; wasmMs: number };
}

export const emptyParity = (): VisionParity => ({
  klt: { calls: 0, points: 0, maxPx: 0, okMismatch: 0, tsMs: 0, wasmMs: 0 },
  align: { calls: 0, templates: 0, maxPx: 0, okMismatch: 0, tsMs: 0, wasmMs: 0 },
  templates: { created: 0, okMismatch: 0, tsMs: 0, wasmMs: 0 },
  detect: { calls: 0, countMismatch: 0, maxPx: 0, maxScoreRel: 0, tsMs: 0, wasmMs: 0 },
  pnp: { calls: 0, maxEntry: 0, inlierMismatch: 0, maxStatRel: 0, tsMs: 0, wasmMs: 0 },
});

/** Largest difference of two numbers where equal infinities / NaNs count as equal. */
const diff = (a: number, b: number) => (a === b || (Number.isNaN(a) && Number.isNaN(b)) ? 0 : Math.abs(a - b));
const rel = (a: number, b: number) => (a === b || (Number.isNaN(a) && Number.isNaN(b)) ? 0 : Math.abs(a - b) / Math.max(1e-300, Math.abs(a)));

class Pair implements PatchTemplate {
  constructor(
    readonly ts: PatchTemplate,
    readonly wasm: PatchTemplate,
  ) {}
  get ok(): boolean {
    return this.ts.ok;
  }
}

export class CheckingVision implements VisionKernels {
  readonly impl = 'ts' as const;
  readonly parity = emptyParity();
  constructor(private readonly wasm: VisionKernels) {}

  private timed<T>(f: () => T, add: (ms: number) => void): T {
    const t = performance.now();
    const r = f();
    add(performance.now() - t);
    return r;
  }

  beginFrame(cur: readonly Gray[], live: Iterable<PatchTemplate>): void {
    this.wasm.beginFrame(cur, [...live].map((t) => (t as Pair).wasm));
  }

  trackPoints(prev: readonly Gray[], next: readonly Gray[], pts: readonly { x: number; y: number }[], guesses: readonly ({ x: number; y: number } | null)[] | null, o?: KltOptions): TrackedPoint[] {
    const P = this.parity.klt;
    const a = this.timed(() => tsVision.trackPoints(prev, next, pts, guesses, o), (ms) => (P.tsMs += ms));
    const b = this.timed(() => this.wasm.trackPoints(prev, next, pts, guesses, o), (ms) => (P.wasmMs += ms));
    P.calls++;
    P.points += a.length;
    a.forEach((r, i) => {
      const q = b[i]!;
      if (r.ok !== q.ok) P.okMismatch++;
      P.maxPx = Math.max(P.maxPx, diff(r.x, q.x), diff(r.y, q.y), diff(r.residual, q.residual), diff(r.fb, q.fb));
    });
    return a;
  }

  newTemplates(g: Gray, pts: readonly { x: number; y: number }[]): PatchTemplate[] {
    const P = this.parity.templates;
    const a = this.timed(() => tsVision.newTemplates(g, pts), (ms) => (P.tsMs += ms));
    const b = this.timed(() => this.wasm.newTemplates(g, pts), (ms) => (P.wasmMs += ms));
    P.created += a.length;
    return a.map((t, i) => {
      if (t.ok !== b[i]!.ok) P.okMismatch++;
      return new Pair(t, b[i]!);
    });
  }

  alignTemplates(g: Gray, items: readonly { tpl: PatchTemplate; x: number; y: number }[]): (Aligned | null)[] {
    const P = this.parity.align;
    const a = this.timed(() => tsVision.alignTemplates(g, items.map((it) => ({ ...it, tpl: (it.tpl as Pair).ts }))), (ms) => (P.tsMs += ms));
    const b = this.timed(() => this.wasm.alignTemplates(g, items.map((it) => ({ ...it, tpl: (it.tpl as Pair).wasm }))), (ms) => (P.wasmMs += ms));
    P.calls++;
    P.templates += a.length;
    a.forEach((r, i) => {
      const q = b[i];
      if (!r !== !q) P.okMismatch++;
      else if (r && q) P.maxPx = Math.max(P.maxPx, diff(r.x, q.x), diff(r.y, q.y), diff(r.residual, q.residual));
    });
    return a;
  }

  detectCorners(g: Gray, o?: DetectOptions): Corner[] {
    const P = this.parity.detect;
    const a = this.timed(() => tsVision.detectCorners(g, o), (ms) => (P.tsMs += ms));
    const b = this.timed(() => this.wasm.detectCorners(g, o), (ms) => (P.wasmMs += ms));
    P.calls++;
    if (a.length !== b.length) P.countMismatch++;
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      P.maxPx = Math.max(P.maxPx, diff(a[i]!.x, b[i]!.x), diff(a[i]!.y, b[i]!.y));
      P.maxScoreRel = Math.max(P.maxScoreRel, rel(a[i]!.score, b[i]!.score));
    }
    return a;
  }

  refinePose(K: Intrinsics, corrs: readonly Corr[], init: Rt, o?: RefineOptions): RefineResult {
    const P = this.parity.pnp;
    const a = this.timed(() => tsVision.refinePose(K, corrs, init, o), (ms) => (P.tsMs += ms));
    const b = this.timed(() => this.wasm.refinePose(K, corrs, init, o), (ms) => (P.wasmMs += ms));
    P.calls++;
    for (let k = 0; k < 9; k++) P.maxEntry = Math.max(P.maxEntry, diff(a.T.R[k]!, b.T.R[k]!));
    for (let k = 0; k < 3; k++) P.maxEntry = Math.max(P.maxEntry, diff(a.T.t[k]!, b.T.t[k]!));
    a.inliers.forEach((x, i) => {
      if (x !== b.inliers[i]) P.inlierMismatch++;
    });
    P.maxStatRel = Math.max(P.maxStatRel, rel(a.nInliers, b.nInliers), rel(a.rmsPx, b.rmsPx), rel(a.conditioning, b.conditioning), rel(a.relStd1px, b.relStd1px));
    for (let k = 0; k < 36; k++) P.maxStatRel = Math.max(P.maxStatRel, rel(a.H[k]!, b.H[k]!));
    return a;
  }
}

/** One line per kernel for reports. */
export function parityLines(p: VisionParity): string[] {
  const e = (x: number) => (x === 0 ? '0' : x.toExponential(2));
  const ms = (a: number, b: number) => `TS ${a.toFixed(0)} ms, WASM ${b.toFixed(0)} ms`;
  return [
    `- KLT: ${p.klt.calls} calls, ${p.klt.points} points; max difference ${e(p.klt.maxPx)} px; different ok ${p.klt.okMismatch}; ${ms(p.klt.tsMs, p.klt.wasmMs)}`,
    `- template align: ${p.align.calls} calls, ${p.align.templates} templates; max difference ${e(p.align.maxPx)} px; different ok ${p.align.okMismatch}; ${ms(p.align.tsMs, p.align.wasmMs)}`,
    `- template build: ${p.templates.created}; different ok ${p.templates.okMismatch}; ${ms(p.templates.tsMs, p.templates.wasmMs)}`,
    `- detector: ${p.detect.calls} calls; different count ${p.detect.countMismatch}; max position difference ${e(p.detect.maxPx)} px, max relative score difference ${e(p.detect.maxScoreRel)}; ${ms(p.detect.tsMs, p.detect.wasmMs)}`,
    `- PnP refine: ${p.pnp.calls} calls; max pose entry difference ${e(p.pnp.maxEntry)}; different inliers ${p.pnp.inlierMismatch}; max relative stats/H difference ${e(p.pnp.maxStatRel)}; ${ms(p.pnp.tsMs, p.pnp.wasmMs)}`,
  ];
}

/** True when every kernel gave exactly the TS result. */
export const parityExact = (p: VisionParity) =>
  p.klt.maxPx === 0 && p.klt.okMismatch === 0 && p.align.maxPx === 0 && p.align.okMismatch === 0 && p.templates.okMismatch === 0 &&
  p.detect.countMismatch === 0 && p.detect.maxPx === 0 && p.detect.maxScoreRel === 0 && p.pnp.maxEntry === 0 && p.pnp.inlierMismatch === 0 && p.pnp.maxStatRel === 0;
