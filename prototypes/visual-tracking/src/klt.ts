/**
 * Pyramidal Lucas–Kanade point tracking (inverse compositional, translation +
 * brightness offset), with a forward–backward consistency check.
 *
 * The brightness offset absorbs the auto-exposure steps of phone cameras.
 * The template gradient is computed once per point per level, so each
 * iteration is one bilinear sample per window pixel.
 */
import type { Gray } from './image.ts';
import { sample } from './image.ts';

export interface KltOptions {
  /** Window half size (window = 2r+1). */
  radius?: number;
  iterations?: number;
  /** Max mean |residual| after convergence, grey levels. */
  maxResidual?: number;
  /** Max forward–backward disagreement, pixels (level 0). Infinity disables the check. */
  maxFbPx?: number;
  /** Minimum template gradient energy (per pixel, grey²) to attempt tracking. */
  minEigen?: number;
}

export interface KltResult {
  x: number;
  y: number;
  ok: boolean;
  residual: number;
}

const R_DEFAULT = 4;

/**
 * Track one point from `prev` to `next` pyramids (level 0 first). `guess` is
 * the initial position in `next` (e.g. predicted by the motion model).
 */
export function trackPoint(
  prev: readonly Gray[],
  next: readonly Gray[],
  px: number,
  py: number,
  gx: number,
  gy: number,
  o: KltOptions = {},
  scratch?: Float64Array,
): KltResult {
  const r = o.radius ?? R_DEFAULT;
  const iters = o.iterations ?? 15;
  const n = (2 * r + 1) ** 2;
  const buf = scratch && scratch.length >= 3 * n ? scratch : new Float64Array(3 * n);
  const levels = Math.min(prev.length, next.length);
  // Displacement d = position in next − position in prev, carried down the pyramid.
  let dx = (gx - px) / 2 ** (levels - 1);
  let dy = (gy - py) / 2 ** (levels - 1);
  let bias = 0;
  let residual = Infinity;
  for (let L = levels - 1; L >= 0; L--) {
    const P = prev[L]!;
    const N = next[L]!;
    const s = 2 ** L;
    const cx = px / s;
    const cy = py / s;
    if (cx - r - 1 < 0 || cy - r - 1 < 0 || cx + r + 1 > P.w - 1 || cy + r + 1 > P.h - 1) {
      if (L === 0) return { x: gx, y: gy, ok: false, residual: Infinity };
      dx *= 2;
      dy *= 2;
      continue;
    }
    // Template and its gradient.
    let hxx = 0, hxy = 0, hyy = 0, hx1 = 0, hy1 = 0;
    let k = 0;
    for (let j = -r; j <= r; j++) {
      for (let i = -r; i <= r; i++) {
        const x = cx + i;
        const y = cy + j;
        const t = sample(P, x, y);
        const tx = 0.5 * (sample(P, x + 1, y) - sample(P, x - 1, y));
        const ty = 0.5 * (sample(P, x, y + 1) - sample(P, x, y - 1));
        buf[k] = t;
        buf[n + k] = tx;
        buf[2 * n + k] = ty;
        hxx += tx * tx;
        hxy += tx * ty;
        hyy += ty * ty;
        hx1 += tx;
        hy1 += ty;
        k++;
      }
    }
    const minEig = 0.5 * (hxx + hyy) - Math.sqrt(0.25 * (hxx - hyy) ** 2 + hxy * hxy);
    if (minEig / n < (o.minEigen ?? 2)) {
      if (L === 0) return { x: gx, y: gy, ok: false, residual: Infinity };
      dx *= 2;
      dy *= 2;
      continue;
    }
    // 3×3 Hessian over [tx, ty, 1] → explicit inverse.
    const a = hxx, b = hxy, c = hx1, d = hyy, e = hy1, f = n;
    const A = d * f - e * e;
    const B = -(b * f - c * e);
    const C = b * e - c * d;
    const det = a * A + b * B + c * C;
    if (Math.abs(det) < 1e-9) return { x: gx, y: gy, ok: false, residual: Infinity };
    const D = a * f - c * c;
    const E = -(a * e - b * c);
    const F = a * d - b * b;
    const inv = [A, B, C, B, D, E, C, E, F].map((v) => v / det);
    for (let it = 0; it < iters; it++) {
      let sx = 0, sy = 0, s1 = 0, sa = 0;
      k = 0;
      const ox = cx + dx;
      const oy = cy + dy;
      if (ox - r < 0 || oy - r < 0 || ox + r > N.w - 1.001 || oy + r > N.h - 1.001) return { x: gx, y: gy, ok: false, residual: Infinity };
      for (let j = -r; j <= r; j++) {
        for (let i = -r; i <= r; i++) {
          const res = sample(N, ox + i, oy + j) - buf[k]! - bias;
          sx += buf[n + k]! * res;
          sy += buf[2 * n + k]! * res;
          s1 += res;
          sa += Math.abs(res);
          k++;
        }
      }
      const ux = inv[0]! * sx + inv[1]! * sy + inv[2]! * s1;
      const uy = inv[3]! * sx + inv[4]! * sy + inv[5]! * s1;
      const ub = inv[6]! * sx + inv[7]! * sy + inv[8]! * s1;
      // Inverse compositional: warp(d) ∘ warp(Δ)⁻¹ → d −= Δ.
      dx -= ux;
      dy -= uy;
      bias += ub;
      residual = sa / n;
      if (ux * ux + uy * uy < 1e-4) break;
    }
    if (L > 0) {
      dx *= 2;
      dy *= 2;
    }
  }
  const x = px + dx;
  const y = py + dy;
  const ok = Number.isFinite(x) && Number.isFinite(y) && residual <= (o.maxResidual ?? 14);
  return { x, y, ok, residual };
}

export interface TrackedPoint {
  x: number;
  y: number;
  ok: boolean;
  residual: number;
  fb: number;
}

/** Track many points with an optional forward–backward check. */
export function trackPoints(
  prev: readonly Gray[],
  next: readonly Gray[],
  pts: readonly { x: number; y: number }[],
  guesses: readonly ({ x: number; y: number } | null)[] | null,
  o: KltOptions = {},
): TrackedPoint[] {
  const r = o.radius ?? R_DEFAULT;
  const scratch = new Float64Array(3 * (2 * r + 1) ** 2);
  const maxFb = o.maxFbPx ?? 0.75;
  return pts.map((p, i) => {
    const g = guesses?.[i] ?? p;
    const f = trackPoint(prev, next, p.x, p.y, g.x, g.y, o, scratch);
    if (!f.ok) return { ...f, fb: Infinity };
    if (!Number.isFinite(maxFb)) return { ...f, fb: 0 };
    const b = trackPoint(next, prev, f.x, f.y, p.x, p.y, o, scratch);
    const fb = b.ok ? Math.hypot(b.x - p.x, b.y - p.y) : Infinity;
    return { x: f.x, y: f.y, ok: fb <= maxFb, residual: f.residual, fb };
  });
}

/**
 * Drift-free refinement against the track's ORIGINAL patch: inverse
 * compositional alignment with an affine warp + brightness offset (Baker &
 * Matthews 2004; Shi & Tomasi 1994 "monitoring"). Frame-to-frame KLT gives
 * the coarse position; this step removes its accumulated drift (about
 * 0.1 px/frame on perspective-deformed texture in the synthetic tests), which
 * otherwise bends the map. Template, steepest-descent images and the inverse
 * Hessian are computed once, at the birth of the track.
 */
export class AffineTemplate {
  readonly r: number;
  private readonly T: Float64Array;
  private readonly SD: Float64Array; // 7 per pixel
  private readonly Hinv: Float64Array; // 7×7
  /** Current warp: x' = A·(i, j) + c. A row-major [a, b, c, d] meaning [[a, b], [c, d]]. */
  A: [number, number, number, number] = [1, 0, 0, 1];
  bias = 0;
  readonly ok: boolean;

  constructor(g: Gray, x: number, y: number, r = 5) {
    this.r = r;
    const n = (2 * r + 1) ** 2;
    this.T = new Float64Array(n);
    this.SD = new Float64Array(7 * n);
    let k = 0;
    const H = new Float64Array(49);
    for (let j = -r; j <= r; j++) {
      for (let i = -r; i <= r; i++) {
        const t = sample(g, x + i, y + j);
        const tx = 0.5 * (sample(g, x + i + 1, y + j) - sample(g, x + i - 1, y + j));
        const ty = 0.5 * (sample(g, x + i, y + j + 1) - sample(g, x + i, y + j - 1));
        this.T[k] = t;
        const sd = [tx * i, tx * j, ty * i, ty * j, tx, ty, 1];
        for (let a = 0; a < 7; a++) {
          this.SD[7 * k + a] = sd[a]!;
          for (let b = a; b < 7; b++) H[a * 7 + b] = H[a * 7 + b]! + sd[a]! * sd[b]!;
        }
        k++;
      }
    }
    for (let a = 0; a < 7; a++) for (let b = 0; b < a; b++) H[a * 7 + b] = H[b * 7 + a]!;
    this.Hinv = invertSPD(H, 7) ?? new Float64Array(49);
    this.ok = this.Hinv.some((v) => v !== 0);
  }

  /**
   * Align to image `g` starting from position (x, y) with the current A.
   * Returns the refined position or null if it does not converge / the patch changed too much.
   */
  align(g: Gray, x: number, y: number, maxResidual = 12, iterations = 8): { x: number; y: number; residual: number } | null {
    if (!this.ok) return null;
    const r = this.r;
    const n = (2 * r + 1) ** 2;
    let [a, b, c, d] = this.A;
    let cx = x;
    let cy = y;
    let residual = Infinity;
    const v = new Float64Array(7);
    for (let it = 0; it < iterations; it++) {
      v.fill(0);
      let sa = 0;
      let k = 0;
      const ext = r * (Math.abs(a) + Math.abs(b) + Math.abs(c) + Math.abs(d));
      if (cx - ext < 0 || cy - ext < 0 || cx + ext > g.w - 1.001 || cy + ext > g.h - 1.001) return null;
      for (let j = -r; j <= r; j++) {
        for (let i = -r; i <= r; i++) {
          const e = sample(g, cx + a * i + b * j, cy + c * i + d * j) - this.T[k]! - this.bias;
          sa += Math.abs(e);
          for (let q = 0; q < 7; q++) v[q] = v[q]! + this.SD[7 * k + q]! * e;
          k++;
        }
      }
      residual = sa / n;
      const D = new Float64Array(7);
      for (let p = 0; p < 7; p++) {
        let s = 0;
        for (let q = 0; q < 7; q++) s += this.Hinv[p * 7 + q]! * v[q]!;
        D[p] = s;
      }
      // Incremental warp ΔW: x' = (I + [[D0, D1], [D2, D3]]) x + (D4, D5); W ← W ∘ ΔW⁻¹.
      const da = 1 + D[0]!, db = D[1]!, dc = D[2]!, dd = 1 + D[3]!;
      const det = da * dd - db * dc;
      if (Math.abs(det) < 1e-6) return null;
      const ia = dd / det, ib = -db / det, ic = -dc / det, id = da / det;
      const na = a * ia + b * ic;
      const nb = a * ib + b * id;
      const nc = c * ia + d * ic;
      const nd = c * ib + d * id;
      cx -= na * D[4]! + nb * D[5]!;
      cy -= nc * D[4]! + nd * D[5]!;
      a = na; b = nb; c = nc; d = nd;
      this.bias += D[6]!;
      if (D[4]! * D[4]! + D[5]! * D[5]! < 1e-6 && Math.abs(D[0]!) + Math.abs(D[1]!) + Math.abs(D[2]!) + Math.abs(D[3]!) < 1e-4) break;
    }
    // Reject large deformation (scale change > ±35 %, strong shear): the template no longer represents the point.
    const detA = a * d - b * c;
    if (!(detA > 0.55 && detA < 1.8) || residual > maxResidual) return null;
    this.A = [a, b, c, d];
    return { x: cx, y: cy, residual };
  }
}

/** Inverse of a symmetric positive definite n×n matrix (Gauss–Jordan with partial pivoting). */
function invertSPD(M: Float64Array, n: number): Float64Array | null {
  const a = Float64Array.from(M);
  const inv = new Float64Array(n * n);
  for (let i = 0; i < n; i++) inv[i * n + i] = 1;
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r * n + col]!) > Math.abs(a[piv * n + col]!)) piv = r;
    const pv = a[piv * n + col]!;
    if (Math.abs(pv) < 1e-9) return null;
    if (piv !== col) {
      for (let k = 0; k < n; k++) {
        [a[col * n + k], a[piv * n + k]] = [a[piv * n + k]!, a[col * n + k]!];
        [inv[col * n + k], inv[piv * n + k]] = [inv[piv * n + k]!, inv[col * n + k]!];
      }
    }
    for (let k = 0; k < n; k++) {
      a[col * n + k] = a[col * n + k]! / pv;
      inv[col * n + k] = inv[col * n + k]! / pv;
    }
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = a[r * n + col]!;
      if (f === 0) continue;
      for (let k = 0; k < n; k++) {
        a[r * n + k] = a[r * n + k]! - f * a[col * n + k]!;
        inv[r * n + k] = inv[r * n + k]! - f * inv[col * n + k]!;
      }
    }
  }
  return inv;
}
