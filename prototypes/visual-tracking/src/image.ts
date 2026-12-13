/**
 * Grey images and pyramids. Float32 storage, values 0..255, rows top → bottom.
 * All buffers are owned by the caller; pyramids reuse their storage between
 * frames (`Pyramid.build`) so the steady state allocates nothing.
 */

export interface Gray {
  w: number;
  h: number;
  d: Float32Array;
}

export const makeGray = (w: number, h: number): Gray => ({ w, h, d: new Float32Array(w * h) });

/** RGBA (Uint8) → grey (ITU-R BT.601 luma). */
export function rgbaToGray(rgba: ArrayLike<number>, w: number, h: number, out?: Gray): Gray {
  const g = out && out.w === w && out.h === h ? out : makeGray(w, h);
  const d = g.d;
  for (let i = 0, k = 0; i < w * h; i++, k += 4) d[i] = 0.299 * rgba[k]! + 0.587 * rgba[k + 1]! + 0.114 * rgba[k + 2]!;
  return g;
}

/** 2× box downsample (odd last row/column dropped). */
export function downsample(src: Gray, out?: Gray): Gray {
  const w = src.w >> 1;
  const h = src.h >> 1;
  const g = out && out.w === w && out.h === h ? out : makeGray(w, h);
  const s = src.d;
  const W = src.w;
  for (let y = 0; y < h; y++) {
    const r0 = 2 * y * W;
    const r1 = r0 + W;
    for (let x = 0; x < w; x++) {
      const c = 2 * x;
      g.d[y * w + x] = 0.25 * (s[r0 + c]! + s[r0 + c + 1]! + s[r1 + c]! + s[r1 + c + 1]!);
    }
  }
  return g;
}

/** Separable [1 2 1]/4 blur, `passes` times (≈ Gaussian σ ≈ 0.7·√passes). */
export function blur121(src: Gray, passes = 1, out?: Gray): Gray {
  const { w, h } = src;
  const a = Float32Array.from(src.d);
  const b = new Float32Array(w * h);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      const r = y * w;
      b[r] = (3 * a[r]! + a[r + 1]!) / 4;
      for (let x = 1; x < w - 1; x++) b[r + x] = (a[r + x - 1]! + 2 * a[r + x]! + a[r + x + 1]!) / 4;
      b[r + w - 1] = (a[r + w - 2]! + 3 * a[r + w - 1]!) / 4;
    }
    for (let x = 0; x < w; x++) {
      a[x] = (3 * b[x]! + b[w + x]!) / 4;
      for (let y = 1; y < h - 1; y++) a[y * w + x] = (b[(y - 1) * w + x]! + 2 * b[y * w + x]! + b[(y + 1) * w + x]!) / 4;
      a[(h - 1) * w + x] = (b[(h - 2) * w + x]! + 3 * b[(h - 1) * w + x]!) / 4;
    }
  }
  const g = out && out.w === w && out.h === h ? out : makeGray(w, h);
  g.d.set(a);
  return g;
}

/** Bilinear sample; caller guarantees 0 ≤ x ≤ w−1, 0 ≤ y ≤ h−1 (clamped otherwise). */
export function sample(g: Gray, x: number, y: number): number {
  const w = g.w;
  const xc = x < 0 ? 0 : x > w - 1.001 ? w - 1.001 : x;
  const yc = y < 0 ? 0 : y > g.h - 1.001 ? g.h - 1.001 : y;
  const x0 = xc | 0;
  const y0 = yc | 0;
  const ax = xc - x0;
  const ay = yc - y0;
  const i = y0 * w + x0;
  const d = g.d;
  return (1 - ay) * ((1 - ax) * d[i]! + ax * d[i + 1]!) + ay * ((1 - ax) * d[i + w]! + ax * d[i + w + 1]!);
}

/** Image scaled by 1/s (bilinear): s > 1 shrinks, s < 1 enlarges. For scale pyramids of descriptors. */
export function resize(g: Gray, s: number): Gray {
  const w = Math.round(g.w / s);
  const h = Math.round(g.h / s);
  const out = makeGray(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.d[y * w + x] = sample(g, (x + 0.5) * s - 0.5, (y + 0.5) * s - 0.5);
  return out;
}

export class Pyramid {
  readonly levels: Gray[] = [];
  constructor(readonly nLevels: number) {}

  /** Rebuild from a level-0 image (copied). */
  build(level0: Gray): this {
    const L = this.levels;
    if (!L[0] || L[0].w !== level0.w || L[0].h !== level0.h) L.length = 0;
    L[0] = L[0] ?? makeGray(level0.w, level0.h);
    L[0].d.set(level0.d);
    for (let i = 1; i < this.nLevels; i++) {
      if (L[i - 1]!.w < 16 || L[i - 1]!.h < 16) break;
      L[i] = downsample(L[i - 1]!, L[i]);
    }
    return this;
  }

  /** Swap contents with another pyramid of the same size (cheap "previous ← current"). */
  swap(other: Pyramid): void {
    const tmp = this.levels.splice(0, this.levels.length, ...other.levels);
    other.levels.splice(0, other.levels.length, ...tmp);
  }
}

/** Mean absolute difference between two same-size images (used to flag repeated frames). */
export function meanAbsDiff(a: Gray, b: Gray, step = 7): number {
  let s = 0;
  let n = 0;
  for (let i = 0; i < a.d.length; i += step) {
    s += Math.abs(a.d[i]! - b.d[i]!);
    n++;
  }
  return s / Math.max(1, n);
}
