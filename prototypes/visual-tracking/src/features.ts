/**
 * Corner detection for KLT tracking: Shi–Tomasi minimum-eigenvalue score of
 * the 2×2 gradient structure tensor over a (2r+1)² window, computed with
 * integral images (O(1) per pixel), then one best corner per grid cell
 * (bucketing keeps features spread over the image, which conditions PnP).
 */
import type { Gray } from './image.ts';

export interface Corner {
  x: number;
  y: number;
  score: number;
}

export interface DetectOptions {
  /** Grid cell size, pixels. */
  cell?: number;
  /** Window half size for the structure tensor. */
  radius?: number;
  /**
   * Minimum Shi–Tomasi score per window pixel (grey levels²). The default 60
   * ≈ an RMS gradient of ~8 grey levels in the weaker direction: rejects flat
   * walls and sensor noise (σ ≈ 2 gives ≈ 4).
   */
  minScore?: number;
  /** Border kept free, pixels. */
  border?: number;
  /** Cells already covered (row-major over the grid); covered cells are skipped. */
  occupied?: Uint8Array | null;
  /** Max corners returned (best first). */
  max?: number;
}

export interface ScoreMap {
  w: number;
  h: number;
  s: Float32Array;
}

/** Shi–Tomasi score map (per-pixel-normalised minimum eigenvalue). */
export function shiTomasi(g: Gray, radius = 2, out?: ScoreMap): ScoreMap {
  const { w, h, d } = g;
  const W = w + 1;
  const Ixx = new Float64Array(W * (h + 1));
  const Iyy = new Float64Array(W * (h + 1));
  const Ixy = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let sxx = 0;
    let syy = 0;
    let sxy = 0;
    for (let x = 0; x < w; x++) {
      let gx = 0;
      let gy = 0;
      if (x > 0 && x < w - 1 && y > 0 && y < h - 1) {
        const i = y * w + x;
        gx = 0.5 * (d[i + 1]! - d[i - 1]!);
        gy = 0.5 * (d[i + w]! - d[i - w]!);
      }
      sxx += gx * gx;
      syy += gy * gy;
      sxy += gx * gy;
      const o = (y + 1) * W + x + 1;
      Ixx[o] = Ixx[o - W]! + sxx;
      Iyy[o] = Iyy[o - W]! + syy;
      Ixy[o] = Ixy[o - W]! + sxy;
    }
  }
  const s = out && out.w === w && out.h === h ? out.s : new Float32Array(w * h);
  s.fill(0);
  const n = (2 * radius + 1) ** 2;
  const box = (I: Float64Array, x0: number, y0: number, x1: number, y1: number) => I[y1 * W + x1]! - I[y0 * W + x1]! - I[y1 * W + x0]! + I[y0 * W + x0]!;
  for (let y = radius + 1; y < h - radius - 1; y++) {
    for (let x = radius + 1; x < w - radius - 1; x++) {
      const x0 = x - radius;
      const y0 = y - radius;
      const x1 = x + radius + 1;
      const y1 = y + radius + 1;
      const a = box(Ixx, x0, y0, x1, y1) / n;
      const c = box(Iyy, x0, y0, x1, y1) / n;
      const b = box(Ixy, x0, y0, x1, y1) / n;
      s[y * w + x] = 0.5 * (a + c) - Math.sqrt(0.25 * (a - c) * (a - c) + b * b);
    }
  }
  return { w, h, s };
}

export const gridSize = (w: number, h: number, cell: number) => ({ cols: Math.ceil(w / cell), rows: Math.ceil(h / cell) });

/** Best corner per free grid cell, local maximum in a 3×3 neighbourhood, sorted by score. */
export function detectCorners(g: Gray, o: DetectOptions = {}, scores?: ScoreMap): Corner[] {
  const cell = o.cell ?? 24;
  const radius = o.radius ?? 2;
  const minScore = o.minScore ?? 60;
  const border = Math.max(o.border ?? 8, radius + 2);
  const S = scores ?? shiTomasi(g, radius);
  const { cols, rows } = gridSize(g.w, g.h, cell);
  const out: Corner[] = [];
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      if (o.occupied && o.occupied[cy * cols + cx]) continue;
      let best = minScore;
      let bx = -1;
      let by = -1;
      const xe = Math.min(g.w - border, (cx + 1) * cell);
      const ye = Math.min(g.h - border, (cy + 1) * cell);
      for (let y = Math.max(border, cy * cell); y < ye; y++) {
        for (let x = Math.max(border, cx * cell); x < xe; x++) {
          const v = S.s[y * g.w + x]!;
          if (v <= best) continue;
          const i = y * g.w + x;
          const s = S.s;
          if (v < s[i - 1]! || v < s[i + 1]! || v < s[i - g.w]! || v < s[i + g.w]! || v < s[i - g.w - 1]! || v < s[i - g.w + 1]! || v < s[i + g.w - 1]! || v < s[i + g.w + 1]!) continue;
          best = v;
          bx = x;
          by = y;
        }
      }
      if (bx >= 0) out.push({ x: bx, y: by, score: best });
    }
  }
  out.sort((a, b) => b.score - a.score);
  return o.max ? out.slice(0, o.max) : out;
}

/** Occupancy grid of cells that already hold a point. */
export function occupancy(w: number, h: number, cell: number, pts: Iterable<{ x: number; y: number }>): Uint8Array {
  const { cols, rows } = gridSize(w, h, cell);
  const occ = new Uint8Array(cols * rows);
  for (const p of pts) {
    const cx = Math.floor(p.x / cell);
    const cy = Math.floor(p.y / cell);
    if (cx >= 0 && cy >= 0 && cx < cols && cy < rows) occ[cy * cols + cx] = 1;
  }
  return occ;
}

/** Fraction of grid cells with a usable corner: a cheap texture measure reported to the UI. */
export function textureCoverage(g: Gray, cell = 24, minScore = 60, scores?: ScoreMap): number {
  const { cols, rows } = gridSize(g.w, g.h, cell);
  return detectCorners(g, { cell, minScore }, scores).length / (cols * rows);
}
