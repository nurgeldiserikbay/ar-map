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

/** DetectOptions.minScore of a normally lit image. */
export const CORNER_MIN_SCORE = 60;
/** Lowest threshold in the dark, however clean the image. */
export const CORNER_MIN_SCORE_DARK = 5;
/** Plain sensor noise of σ grey levels scores up to about this times σ² (measured, σ = 2–5). */
const NOISE_SCORE = 1.5;

const lapHist = new Uint32Array(256);

/** Sensor noise σ of the image: median |second difference|, which most pixels of a scene leave to the noise. */
export function noiseSigma(g: Gray): number {
  lapHist.fill(0);
  let n = 0;
  for (let i = 7; i + 1 < g.d.length; i += 7) {
    const v = Math.abs(g.d[i - 1]! - 2 * g.d[i]! + g.d[i + 1]!);
    lapHist[Math.min(255, Math.floor(4 * v + 0.5))]!++; // quarters of a grey level: a halved image has them
    n++;
  }
  let b = 0;
  for (let c = lapHist[0]!; b < 255 && 2 * c <= n; ) c += lapHist[++b]!;
  return b / 4 / 1.6521; // median |x| of a normal is 0.6745 σ, the difference has √6 times the σ of a pixel
}

/**
 * Detector threshold for the light in this image. The score is a squared gradient, so an image k times
 * darker scores its corners k² lower: with a fixed threshold a dim room has no corners at all, and a map
 * made in daylight is not found in the evening. Below the mean brightness `refLuma` the threshold goes
 * down as k², but not into the sensor noise: corners of noise on a dark blank wall made up poses metres
 * off. Above `refLuma` nothing changes. From the brightness and not from the contrast, so that blank
 * walls in good light stay blank. The same rule in the native tracker: core/src/vo.cpp, corner_min_score.
 */
export function cornerMinScore(g: Gray, refLuma: number, base = CORNER_MIN_SCORE): number {
  if (!(refLuma > 0)) return base;
  let sum = 0;
  let n = 0;
  for (let i = 0; i < g.d.length; i += 7) {
    sum += g.d[i]!;
    n++;
  }
  const k = sum / n / refLuma;
  if (k >= 1) return base;
  const sigma = noiseSigma(g);
  return Math.min(base, Math.max(CORNER_MIN_SCORE_DARK, base * k * k, NOISE_SCORE * sigma * sigma));
}

export interface ScoreMap {
  w: number;
  h: number;
  s: Float32Array;
}

/** Integral images of the gradient products, (w + 1) × (h + 1); kept between calls (one frame size). */
let Ixx = new Float64Array(0);
let Iyy = new Float64Array(0);
let Ixy = new Float64Array(0);

function integrals(g: Gray): void {
  const { w, h, d } = g;
  const W = w + 1;
  if (Ixx.length !== W * (h + 1)) {
    Ixx = new Float64Array(W * (h + 1));
    Iyy = new Float64Array(W * (h + 1));
    Ixy = new Float64Array(W * (h + 1));
  }
  // Row 0 and column 0 stay zero.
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
}

/** Scores of the pixels [xa, xb) × [ya, yb) from the integral images (inside the radius + 1 border). */
function scoreRect(s: Float32Array, w: number, radius: number, xa: number, ya: number, xb: number, yb: number): void {
  const W = w + 1;
  const n = (2 * radius + 1) ** 2;
  const X = Ixx;
  const Y = Iyy;
  const Z = Ixy;
  for (let y = ya; y < yb; y++) {
    const t = (y - radius) * W - radius;
    const u = (y + radius + 1) * W - radius;
    for (let x = xa; x < xb; x++) {
      // Corners of the window in the integral image: i00 top left … i11 bottom right.
      const i00 = t + x;
      const i01 = i00 + 2 * radius + 1;
      const i10 = u + x;
      const i11 = i10 + 2 * radius + 1;
      const a = (X[i11]! - X[i01]! - X[i10]! + X[i00]!) / n;
      const c = (Y[i11]! - Y[i01]! - Y[i10]! + Y[i00]!) / n;
      const b = (Z[i11]! - Z[i01]! - Z[i10]! + Z[i00]!) / n;
      s[y * w + x] = 0.5 * (a + c) - Math.sqrt(0.25 * (a - c) * (a - c) + b * b);
    }
  }
}

/** Shi–Tomasi score map (per-pixel-normalised minimum eigenvalue). */
export function shiTomasi(g: Gray, radius = 2, out?: ScoreMap): ScoreMap {
  const { w, h } = g;
  integrals(g);
  const s = out && out.w === w && out.h === h ? out.s : new Float32Array(w * h);
  s.fill(0);
  scoreRect(s, w, radius, radius + 1, radius + 1, w - radius - 1, h - radius - 1);
  return { w, h, s };
}

/** Score buffer of detectCorners, valid only around the cells it searches; kept between calls. */
let cellScores = new Float32Array(0);

export const gridSize = (w: number, h: number, cell: number) => ({ cols: Math.ceil(w / cell), rows: Math.ceil(h / cell) });

/**
 * Best corner per free grid cell, local maximum in a 3×3 neighbourhood, sorted by score.
 * Without a score map only the free cells (and the pixel around them) are scored, as the C++
 * core does: while tracking, most cells already hold a track.
 */
export function detectCorners(g: Gray, o: DetectOptions = {}, scores?: ScoreMap): Corner[] {
  const cell = o.cell ?? 24;
  const radius = o.radius ?? 2;
  const minScore = o.minScore ?? CORNER_MIN_SCORE;
  const border = Math.max(o.border ?? 8, radius + 2);
  const { cols, rows } = gridSize(g.w, g.h, cell);
  if (!scores) {
    integrals(g);
    if (cellScores.length < g.w * g.h) cellScores = new Float32Array(g.w * g.h);
  }
  const s = scores?.s ?? cellScores;
  const out: Corner[] = [];
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      if (o.occupied && o.occupied[cy * cols + cx]) continue;
      let best = minScore;
      let bx = -1;
      let by = -1;
      const xe = Math.min(g.w - border, (cx + 1) * cell);
      const ye = Math.min(g.h - border, (cy + 1) * cell);
      const xs = Math.max(border, cx * cell);
      const ys = Math.max(border, cy * cell);
      // border ≥ radius + 2: the ring around the cell is inside the scored area.
      if (!scores) scoreRect(s, g.w, radius, xs - 1, ys - 1, xe + 1, ye + 1);
      for (let y = ys; y < ye; y++) {
        for (let x = xs; x < xe; x++) {
          const i = y * g.w + x;
          const v = s[i]!;
          if (v <= best) continue;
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
