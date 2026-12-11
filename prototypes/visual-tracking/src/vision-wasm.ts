/**
 * Per-frame vision kernels through the C++ core compiled to WebAssembly
 * (core/src/vision.cpp, bindings/web createVisionWorkspace). Same results as
 * the TypeScript (src/vision.ts tsVision); see that file for the contract.
 *
 * What stays in WASM memory between calls: the current and the previous image
 * pyramid (uploaded once per frame in beginFrame) and the affine templates of
 * the live tracks (records in a slab, recycled when their track is gone).
 * Every stage is then one call: all points, all templates, all
 * correspondences of the frame at once.
 *
 * The workspace is passed in (structural type), so the tracker does not depend
 * on the WASM build: without it, tsVision is used.
 */
import type { Intrinsics } from './camera.ts';
import type { Corner, DetectOptions } from './features.ts';
import type { Gray } from './image.ts';
import type { KltOptions, TrackedPoint } from './klt.ts';
import type { Corr, RefineOptions, RefineResult } from './pnp.ts';
import type { Mat3, Rt } from './geometry.ts';
import { tsVision, type Aligned, type PatchTemplate, type VisionKernels } from './vision.ts';

/** The part of bindings/web VisionWorkspace used here. */
export interface FlatVisionWorkspace {
  readonly tplRadius: number;
  readonly tplCapacity: number;
  setImage(slot: number, levels: readonly Gray[]): void;
  kltTrack(
    prevSlot: number,
    nextSlot: number,
    pts: Float64Array,
    guesses: Float64Array,
    o: { radius: number; iterations: number; maxResidual: number; maxFbPx: number; minEigen: number },
  ): { out: Float64Array; ok: Uint8Array };
  tplInit(imageSlot: number, xy: Float64Array, slots: Int32Array): void;
  tplOk(slot: number): boolean;
  tplAlign(imageSlot: number, xy: Float64Array, slots: Int32Array, maxResidual: number, iterations: number): { out: Float64Array; ok: Uint8Array };
  detectCorners(imageSlot: number, o: { cell: number; radius: number; minScore: number; border: number; max: number }, occupied: Uint8Array | null): Float64Array;
  pnpRefine(
    K: ArrayLike<number>,
    X: Float64Array,
    p: Float64Array,
    w: Float64Array,
    init: Float64Array,
    o: { iterations: number; huberPx: number; inlierPx: number },
  ): { T: Float64Array; inliers: Uint8Array; H: Float64Array; nInliers: number; rmsPx: number; conditioning: number; relStd1px: number };
}

/** Options of bindings/web createVisionWorkspace for the tracker's settings. */
export const visionWorkspaceOptions = (maxWidth = 640, maxHeight = 480) => ({ maxPixels: maxWidth * maxHeight, imageSlots: 3, tplRadius: 5, tplCapacity: 1024 });

class WasmTemplate implements PatchTemplate {
  constructor(
    readonly slot: number,
    readonly ok: boolean,
  ) {}
}

const FOREIGN = 2;

export class WasmVision implements VisionKernels {
  readonly impl = 'wasm' as const;
  /** Image slot holding a pyramid, by the identity of its level-0 image. */
  private readonly slotOf = new Map<Gray, number>();
  private curSlot = 1;
  private readonly owner: (WasmTemplate | null)[];
  private readonly free: number[] = [];
  /** Calls that could not run in WASM (image not uploaded, template capacity) and used the TS path. */
  fallbacks = 0;

  constructor(private readonly ws: FlatVisionWorkspace) {
    if (ws.tplRadius !== 5) throw new Error('WasmVision: the tracker uses affine templates with r = 5');
    this.owner = new Array<WasmTemplate | null>(ws.tplCapacity).fill(null);
    for (let i = ws.tplCapacity - 1; i >= 0; i--) this.free.push(i);
  }

  beginFrame(cur: readonly Gray[], live: Iterable<PatchTemplate>): void {
    const s = this.curSlot === 0 ? 1 : 0;
    for (const [g, k] of this.slotOf) if (k === s) this.slotOf.delete(g);
    this.ws.setImage(s, cur);
    this.slotOf.set(cur[0]!, s);
    this.curSlot = s;
    // Recycle templates of tracks that are gone.
    const keep = new Set<number>();
    for (const t of live) if (t instanceof WasmTemplate && t.slot >= 0) keep.add(t.slot);
    for (let i = 0; i < this.owner.length; i++) {
      if (this.owner[i] && !keep.has(i)) {
        this.owner[i] = null;
        this.free.push(i);
      }
    }
  }

  /** Slot of an uploaded pyramid, or of g uploaded now as a single level. */
  private slot(g: Gray): number {
    const s = this.slotOf.get(g);
    if (s !== undefined) return s;
    this.ws.setImage(FOREIGN, [g]);
    return FOREIGN;
  }

  trackPoints(prev: readonly Gray[], next: readonly Gray[], pts: readonly { x: number; y: number }[], guesses: readonly ({ x: number; y: number } | null)[] | null, o: KltOptions = {}): TrackedPoint[] {
    const sp = this.slotOf.get(prev[0]!);
    const sn = this.slotOf.get(next[0]!);
    if (sp === undefined || sn === undefined || sp === sn) {
      this.fallbacks++;
      return tsVision.trackPoints(prev, next, pts, guesses, o);
    }
    const n = pts.length;
    const xy = new Float64Array(2 * n);
    const gs = new Float64Array(2 * n);
    for (let i = 0; i < n; i++) {
      const p = pts[i]!;
      const g = guesses?.[i] ?? p;
      xy[2 * i] = p.x;
      xy[2 * i + 1] = p.y;
      gs[2 * i] = g.x;
      gs[2 * i + 1] = g.y;
    }
    const r = this.ws.kltTrack(sp, sn, xy, gs, { radius: o.radius ?? 4, iterations: o.iterations ?? 15, maxResidual: o.maxResidual ?? 14, maxFbPx: o.maxFbPx ?? 0.75, minEigen: o.minEigen ?? 2 });
    const out: TrackedPoint[] = new Array(n);
    for (let i = 0; i < n; i++) out[i] = { x: r.out[4 * i]!, y: r.out[4 * i + 1]!, ok: r.ok[i] === 1, residual: r.out[4 * i + 2]!, fb: r.out[4 * i + 3]! };
    return out;
  }

  newTemplates(g: Gray, pts: readonly { x: number; y: number }[]): PatchTemplate[] {
    const n = pts.length;
    if (!n) return [];
    const slots: number[] = [];
    while (slots.length < n && this.free.length) slots.push(this.free.pop()!);
    if (slots.length < n) this.fallbacks++;
    const m = slots.length;
    const xy = new Float64Array(2 * m);
    for (let i = 0; i < m; i++) {
      xy[2 * i] = pts[i]!.x;
      xy[2 * i + 1] = pts[i]!.y;
    }
    if (m) this.ws.tplInit(this.slot(g), xy, Int32Array.from(slots));
    const out: PatchTemplate[] = [];
    for (let i = 0; i < n; i++) {
      if (i >= m) {
        out.push(new WasmTemplate(-1, false));
        continue;
      }
      const t = new WasmTemplate(slots[i]!, this.ws.tplOk(slots[i]!));
      this.owner[slots[i]!] = t;
      out.push(t);
    }
    return out;
  }

  alignTemplates(g: Gray, items: readonly { tpl: PatchTemplate; x: number; y: number }[]): (Aligned | null)[] {
    const idx: number[] = [];
    items.forEach((it, i) => {
      const t = it.tpl as WasmTemplate;
      if (t.ok && t.slot >= 0) idx.push(i);
    });
    const res: (Aligned | null)[] = new Array(items.length).fill(null);
    if (!idx.length) return res;
    const xy = new Float64Array(2 * idx.length);
    const slots = new Int32Array(idx.length);
    idx.forEach((i, k) => {
      xy[2 * k] = items[i]!.x;
      xy[2 * k + 1] = items[i]!.y;
      slots[k] = (items[i]!.tpl as WasmTemplate).slot;
    });
    const r = this.ws.tplAlign(this.slot(g), xy, slots, 12, 8);
    idx.forEach((i, k) => {
      if (r.ok[k]) res[i] = { x: r.out[3 * k]!, y: r.out[3 * k + 1]!, residual: r.out[3 * k + 2]! };
    });
    return res;
  }

  detectCorners(g: Gray, o: DetectOptions = {}): Corner[] {
    const f = this.ws.detectCorners(this.slot(g), { cell: o.cell ?? 24, radius: o.radius ?? 2, minScore: o.minScore ?? 60, border: o.border ?? 8, max: o.max ?? 0 }, o.occupied ?? null);
    const out: Corner[] = new Array(f.length / 3);
    for (let i = 0; i < out.length; i++) out[i] = { x: f[3 * i]!, y: f[3 * i + 1]!, score: f[3 * i + 2]! };
    return out;
  }

  refinePose(K: Intrinsics, corrs: readonly Corr[], init: Rt, o: RefineOptions = {}): RefineResult {
    const n = corrs.length;
    const X = new Float64Array(3 * n);
    const p = new Float64Array(2 * n);
    const w = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const c = corrs[i]!;
      X[3 * i] = c.X[0];
      X[3 * i + 1] = c.X[1];
      X[3 * i + 2] = c.X[2];
      p[2 * i] = c.p.x;
      p[2 * i + 1] = c.p.y;
      w[i] = c.w ?? 1;
    }
    const T0 = new Float64Array(12);
    T0.set(init.R);
    T0.set(init.t, 9);
    const r = this.ws.pnpRefine([K.fx, K.fy, K.cx, K.cy], X, p, w, T0, { iterations: o.iterations ?? 10, huberPx: o.huberPx ?? 2, inlierPx: o.inlierPx ?? 3 });
    return {
      T: { R: Array.from(r.T.subarray(0, 9)) as Mat3, t: [r.T[9]!, r.T[10]!, r.T[11]!] },
      inliers: Array.from(r.inliers, (b) => b === 1),
      nInliers: r.nInliers,
      rmsPx: r.rmsPx,
      H: r.H,
      conditioning: r.conditioning,
      relStd1px: r.relStd1px,
    };
  }
}
