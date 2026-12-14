/**
 * Hand occlusion: the player's hand (or a pet, a child leaning in) close to
 * the camera hides the virtual objects behind it, with the sharp edge of a
 * segmentation mask instead of the blur of a depth map.
 *
 * Engine-free and segmenter-free. The game (or its worker) runs any person /
 * pet segmenter on a small camera frame (MediaPipe DeepLab, a selfie model,
 * a hand model) and passes the binary mask here. This module:
 *  - splits the mask into blobs and drops noise (`maskBlobs`);
 *  - keeps the blobs that are in front of the virtual objects: near by the
 *    depth map where the phone has one, otherwise those coming in from the
 *    screen edge, like a hand (`pickOccluders`);
 *  - paints the mask to draw, grown by a cell so edges don't leak (`paintMask`);
 *  - sizes a screen-filling card at the hand's distance (`occluderCard`);
 *  - keeps all that over time with a lifetime that stretches on slow phones
 *    (`HandOcclusion`).
 *
 * The engine draws the card first, colour writes off, depth on, discarding
 * fragments where the mask is 0. Virtual objects behind it fail the depth
 * test, so the camera picture of the hand shows through.
 *
 * Harvested from the owner's Virtual World game (handMask/handOccluder,
 * 2026-12-14) and made generic.
 */

/** A connected blob of the mask. */
export interface MaskBlob {
  /** Cells of the blob (index y * w + x). */
  cells: number[];
  /** Touches the bottom, left or right edge: hands come into the picture from there. */
  fromEdge: boolean;
  /** A few cells spread over the blob, for reading its depth. */
  probes: number[];
}

export interface HandOcclusionOptions {
  /** Blobs smaller than this share of the picture are noise. Default 0.004. */
  minShare?: number;
  /** Depth probes per blob. Default 20. */
  probes?: number;
  /** Nearer than this, m, a blob is "in front of the virtual objects". Default 1.3. */
  nearM?: number;
  /** Without depth, a hand is assumed this far, m (arm's length). Default 0.45. */
  handGuessM?: number;
  /** A mask older than this, ms, is dropped: the hand has likely moved. Stretched on slow segmenters. Default 450. */
  maskTtlMs?: number;
  /** Without depth readings this long, ms, the phone is taken to have no depth. Default 600. */
  depthTtlMs?: number;
}

const DEF = { minShare: 0.004, probes: 20, nearM: 1.3, handGuessM: 0.45, maskTtlMs: 450, depthTtlMs: 600 };

/** Connected blobs of `mask` (non-zero = foreground), 4-neighbour, largest first. */
export function maskBlobs(mask: ArrayLike<number>, w: number, h: number, o: HandOcclusionOptions = {}): MaskBlob[] {
  const minShare = o.minShare ?? DEF.minShare;
  const nProbes = o.probes ?? DEF.probes;
  const seen = new Uint8Array(w * h);
  const out: MaskBlob[] = [];
  const stack: number[] = [];
  const min = Math.max(4, Math.round(w * h * minShare));
  for (let start = 0; start < w * h; start++) {
    if (!mask[start] || seen[start]) continue;
    const cells: number[] = [];
    let fromEdge = false;
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      cells.push(i);
      const x = i % w;
      const y = (i - x) / w;
      if (y === h - 1 || x === 0 || x === w - 1) fromEdge = true;
      if (x > 0 && mask[i - 1] && !seen[i - 1]) (seen[i - 1] = 1), stack.push(i - 1);
      if (x < w - 1 && mask[i + 1] && !seen[i + 1]) (seen[i + 1] = 1), stack.push(i + 1);
      if (y > 0 && mask[i - w] && !seen[i - w]) (seen[i - w] = 1), stack.push(i - w);
      if (y < h - 1 && mask[i + w] && !seen[i + w]) (seen[i + w] = 1), stack.push(i + w);
    }
    if (cells.length < min) continue;
    const step = Math.max(1, Math.floor(cells.length / nProbes));
    const probes: number[] = [];
    for (let k = Math.floor(step / 2); k < cells.length && probes.length < nProbes; k += step) probes.push(cells[k]!);
    out.push({ cells, fromEdge, probes });
  }
  return out.sort((a, b) => b.cells.length - a.cells.length);
}

/**
 * Depth of each blob from a depth function (u, v in 0..1, rows top-down →
 * metres, 0 or NaN where unknown): the median of its probes, NaN with fewer
 * than 3 valid readings.
 */
export function blobDepths(blobs: MaskBlob[], w: number, h: number, depthAt: (u: number, v: number) => number): number[] {
  return blobs.map((b) => {
    const v: number[] = [];
    for (const i of b.probes) {
      const x = i % w;
      const y = (i - x) / w;
      let d = 0;
      try {
        d = depthAt((x + 0.5) / w, (y + 0.5) / h);
      } catch {
        d = 0;
      }
      if (d > 0.05 && Number.isFinite(d)) v.push(d);
    }
    if (v.length < 3) return NaN;
    v.sort((a, b) => a - b);
    return v[Math.floor(v.length / 2)]!;
  });
}

/**
 * Which blobs hide the virtual objects, and how far the hiding card goes.
 * `depths[i]` is blob i's depth in metres or NaN; `depths` null means the
 * phone has no depth, and then only blobs coming in from the edges count.
 */
export function pickOccluders(blobs: MaskBlob[], depths: number[] | null, o: HandOcclusionOptions = {}): { keep: MaskBlob[]; distanceM: number } {
  const nearM = o.nearM ?? DEF.nearM;
  const guess = o.handGuessM ?? DEF.handGuessM;
  if (!depths) return { keep: blobs.filter((b) => b.fromEdge), distanceM: guess };
  const keep: MaskBlob[] = [];
  let far = 0;
  blobs.forEach((b, i) => {
    const d = depths[i]!;
    if (Number.isNaN(d)) {
      // Depth unknown for this blob: trust it only if it comes in from the edge, like a hand.
      if (b.fromEdge) {
        keep.push(b);
        far = Math.max(far, guess);
      }
      return;
    }
    if (d > 0.08 && d < nearM) {
      keep.push(b);
      far = Math.max(far, d);
    }
  });
  return { keep, distanceM: far || guess };
}

/** The mask to draw: kept blobs as 255, grown by `grow` cells so edges don't let the virtual object through. */
export function paintMask(keep: MaskBlob[], w: number, h: number, grow = 1): Uint8Array {
  const out = new Uint8Array(w * h);
  for (const b of keep) {
    for (const i of b.cells) {
      const x = i % w;
      const y = (i - x) / w;
      for (let dy = -grow; dy <= grow; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -grow; dx <= grow; dx++) {
          const xx = x + dx;
          if (xx >= 0 && xx < w) out[yy * w + xx] = 255;
        }
      }
    }
  }
  return out;
}

/**
 * Which segmenter classes count as foreground. Person, cat and dog when the
 * model has them (DeepLab); otherwise anything but class 0 (a selfie or hand
 * model whose class 0 is background).
 */
export function foregroundClasses(labels: string[], foreground: string[] = ['person', 'cat', 'dog']): boolean[] {
  const fg = new Set(foreground.map((s) => s.toLowerCase()));
  const ls = labels.map((l) => l.toLowerCase());
  return ls.some((l) => fg.has(l)) ? ls.map((l) => fg.has(l)) : ls.map((_, i) => i !== 0);
}

/** A binary mask (1 = foreground) from a segmenter's category mask. */
export function categoryToMask(categories: ArrayLike<number>, isForeground: boolean[]): Uint8Array {
  const out = new Uint8Array(categories.length);
  for (let i = 0; i < out.length; i++) out[i] = isForeground[categories[i]!] ? 1 : 0;
  return out;
}

export interface OccluderCard {
  /** Distance along the camera's forward axis, m (never in front of the near plane). */
  distanceM: number;
  /** Card size, m: covers the whole view at that distance, with a margin. */
  widthM: number;
  heightM: number;
}

/**
 * A card facing the camera at `distanceM` that covers the view. `tanHalfX`
 * and `tanHalfY` are tangents of the half field of view (1/|P[0]| and
 * 1/|P[5]| of a GL projection matrix). The margin covers off-centre lenses
 * and the mask's own lag.
 */
export function occluderCard(distanceM: number, tanHalfX: number, tanHalfY: number, nearM = 0.05, margin = 1.4): OccluderCard {
  const d = Math.max(distanceM, nearM * 1.5);
  return { distanceM: d, widthM: 2 * d * tanHalfX * margin, heightM: 2 * d * tanHalfY * margin };
}

/** What to draw now. */
export interface HandOcclusionFrame {
  /** 0/255 per cell, rows top-down, same size as the segmenter's mask. */
  mask: Uint8Array;
  w: number;
  h: number;
  /** Where to put the card, m. */
  distanceM: number;
  /** How many blobs hide the virtual objects. */
  blobs: number;
}

/**
 * Hand occlusion over time. Feed it each segmenter answer (`pushMask`) and,
 * on phones with a depth map, depth readings (`pushDepth`); ask `current()`
 * every render frame.
 */
export class HandOcclusion {
  private readonly o: Required<HandOcclusionOptions>;
  private blobs: MaskBlob[] = [];
  private w = 0;
  private h = 0;
  private maskAt = -Infinity;
  private depthAt = -Infinity;
  private depths: number[] | null = null;
  private frame: HandOcclusionFrame | null = null;
  private latency = 0;
  private intervalMs = 0;

  constructor(o: HandOcclusionOptions = {}) {
    this.o = { ...DEF, ...o };
  }

  /**
   * A segmenter answer. `mask` non-zero = person/pet. `sentAtMs` (when the
   * camera frame went to the segmenter) lets the lifetime stretch on phones
   * where the segmenter is slow; `intervalMs` is how often frames are sent.
   */
  pushMask(mask: ArrayLike<number>, w: number, h: number, nowMs: number, sentAtMs?: number, intervalMs?: number): void {
    this.blobs = maskBlobs(mask, w, h, this.o);
    this.w = w;
    this.h = h;
    this.maskAt = nowMs;
    this.depths = null;
    if (sentAtMs !== undefined) this.latency = Math.max(0, nowMs - sentAtMs);
    if (intervalMs !== undefined) this.intervalMs = intervalMs;
    // With depth on this phone, wait for the next depth reading; without, decide now.
    this.frame = nowMs - this.depthAt > this.o.depthTtlMs ? this.build(null) : null;
  }

  /** The segmenter found nothing (or failed): nothing hides the virtual objects. */
  clear(): void {
    this.blobs = [];
    this.frame = null;
  }

  /** A depth map is available this frame (u, v in 0..1, rows top-down → metres). */
  pushDepth(depthAt: (u: number, v: number) => number, nowMs: number): void {
    this.depthAt = nowMs;
    if (this.depths || !this.blobs.length) return;
    this.depths = blobDepths(this.blobs, this.w, this.h, depthAt);
    this.frame = this.build(this.depths);
  }

  /** What to draw now, or null: hide the card. */
  current(nowMs: number): HandOcclusionFrame | null {
    if (!this.frame) return null;
    const ttl = Math.max(this.o.maskTtlMs, this.intervalMs + 2 * this.latency);
    return nowMs - this.maskAt > ttl ? null : this.frame;
  }

  private build(depths: number[] | null): HandOcclusionFrame | null {
    const { keep, distanceM } = pickOccluders(this.blobs, depths, this.o);
    if (!keep.length) return null;
    return { mask: paintMask(keep, this.w, this.h), w: this.w, h: this.h, distanceM, blobs: keep.length };
  }
}
