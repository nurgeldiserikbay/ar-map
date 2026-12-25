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

let blurTmp = new Float32Array(0);

/**
 * Separable [1 2 1]/4 blur, `passes` times (≈ Gaussian σ ≈ 0.7·√passes). `out` may be `src`.
 * Runs over the whole frame whenever new points get descriptors, so both passes go along the
 * rows (cache) and the intermediate image is one buffer kept between calls.
 */
export function blur121(src: Gray, passes = 1, out?: Gray): Gray {
  const { w, h } = src;
  const g = out && out.w === w && out.h === h ? out : makeGray(w, h);
  const a = g.d;
  if (passes < 1) {
    if (g !== src) a.set(src.d);
    return g;
  }
  if (blurTmp.length < w * h) blurTmp = new Float32Array(w * h);
  const b = blurTmp;
  for (let p = 0; p < passes; p++) {
    const s = p === 0 ? src.d : a;
    for (let y = 0; y < h; y++) {
      const r = y * w;
      const e = r + w - 1;
      b[r] = (3 * s[r]! + s[r + 1]!) / 4;
      for (let i = r + 1; i < e; i++) b[i] = (s[i - 1]! + 2 * s[i]! + s[i + 1]!) / 4;
      b[e] = (s[e - 1]! + 3 * s[e]!) / 4;
    }
    for (let x = 0; x < w; x++) a[x] = (3 * b[x]! + b[w + x]!) / 4;
    for (let i = w, e = (h - 1) * w; i < e; i++) a[i] = (b[i - w]! + 2 * b[i]! + b[i + w]!) / 4;
    for (let i = (h - 1) * w, e = h * w; i < e; i++) a[i] = (b[i - w]! + 3 * b[i]!) / 4;
  }
  return g;
}

const TILE = 32;
const TILE_STRIDE = TILE + 4;

/**
 * blur121(src, 2) computed only where it is read, in tiles; the same numbers to the last bit.
 * A tracking frame describes a dozen patches, and blurring the whole picture for them was the
 * largest single cost outside the WASM kernels.
 */
export class TileBlur {
  private src: Gray | null = null;
  private out: Gray = makeGray(0, 0);
  private done = new Uint8Array(0);
  private cols = 0;
  private rows = 0;
  private readonly t0 = new Float32Array(TILE_STRIDE * TILE_STRIDE);
  private readonly t1 = new Float32Array(TILE_STRIDE * TILE_STRIDE);

  /** Image to blur; it must not change until the next start(). */
  start(src: Gray): void {
    this.src = src;
    if (this.out.w !== src.w || this.out.h !== src.h) {
      this.out = makeGray(src.w, src.h);
      this.cols = Math.ceil(src.w / TILE);
      this.rows = Math.ceil(src.h / TILE);
      this.done = new Uint8Array(this.cols * this.rows);
    } else this.done.fill(0);
  }

  /** The blurred image, valid within rx, ry pixels of (x, y) (and wherever it was asked for before). */
  around(x: number, y: number, rx: number, ry = rx): Gray {
    const tx1 = Math.min(this.cols - 1, Math.floor((x + rx) / TILE));
    const ty1 = Math.min(this.rows - 1, Math.floor((y + ry) / TILE));
    for (let ty = Math.max(0, Math.floor((y - ry) / TILE)); ty <= ty1; ty++) {
      for (let tx = Math.max(0, Math.floor((x - rx) / TILE)); tx <= tx1; tx++) {
        const k = ty * this.cols + tx;
        if (this.done[k]) continue;
        this.done[k] = 1;
        this.tile(tx * TILE, ty * TILE);
      }
    }
    return this.out;
  }

  /** The whole blurred image. */
  all(): Gray {
    if (this.src && this.done.includes(0)) {
      blur121(this.src, 2, this.out);
      this.done.fill(1);
    }
    return this.out;
  }

  private tile(X0: number, Y0: number): void {
    const { w, h, d: s } = this.src!;
    const o = this.out.d;
    const S = TILE_STRIDE;
    const X1 = Math.min(w, X0 + TILE);
    const Y1 = Math.min(h, Y0 + TILE);
    // Each pass reaches one pixel further: columns ca…cb and rows ra…rb feed the first one.
    const ca = Math.max(0, X0 - 1);
    const cb = Math.min(w, X1 + 1);
    const ra = Math.max(0, Y0 - 2);
    const rb = Math.min(h, Y1 + 2);
    const qa = Math.max(0, Y0 - 1);
    const qb = Math.min(h, Y1 + 1);
    const { t0, t1 } = this;
    const n = cb - ca;
    const vertical = (b: Float32Array, y: number, a: Float32Array, ao: number, x0: number, x1: number) => {
      const k = (y - ra) * S;
      if (y === 0) for (let i = x0; i < x1; i++) a[ao + i] = (3 * b[k + i]! + b[k + S + i]!) / 4;
      else if (y === h - 1) for (let i = x0; i < x1; i++) a[ao + i] = (b[k - S + i]! + 3 * b[k + i]!) / 4;
      else for (let i = x0; i < x1; i++) a[ao + i] = (b[k - S + i]! + 2 * b[k + i]! + b[k + S + i]!) / 4;
    };
    // x: image column of index i0; r: offset of column 0 of the image row in a.
    const horizontal = (a: Float32Array, r: number, b: Float32Array, bo: number, x0: number, x1: number) => {
      let x = x0;
      if (x === 0) {
        b[bo] = (3 * a[r]! + a[r + 1]!) / 4;
        x++;
      }
      const e = x1 === w ? w - 1 : x1;
      for (; x < e; x++) b[bo + x] = (a[r + x - 1]! + 2 * a[r + x]! + a[r + x + 1]!) / 4;
      if (x1 === w) b[bo + w - 1] = (a[r + w - 2]! + 3 * a[r + w - 1]!) / 4;
    };
    for (let y = ra; y < rb; y++) horizontal(s, y * w, t0, (y - ra) * S - ca, ca, cb);
    for (let y = qa; y < qb; y++) vertical(t0, y, t1, (y - ra) * S, 0, n);
    for (let y = qa; y < qb; y++) horizontal(t1, (y - ra) * S - ca, t0, (y - ra) * S - ca, X0, X1);
    for (let y = Y0; y < Y1; y++) vertical(t0, y, o, y * w + ca, X0 - ca, X1 - ca);
  }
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
