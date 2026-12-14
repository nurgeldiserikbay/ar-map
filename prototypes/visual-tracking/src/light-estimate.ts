/**
 * Real-world light from the camera picture, for rendering virtual objects
 * that match the room: ambient intensity and colour, and — once the user has
 * looked around — the direction of the main light (window, lamp, sun) in the
 * map frame, for a directional light and its shadows.
 *
 * Generic (harvested from Virtual World's videoLight and extended): no engine
 * types, frame RH Y-up like the rest of AR Map (a left-handed engine flips z).
 * Works from any RGBA frame (canvas getImageData, a WebGL readback) and,
 * optionally, the camera pose (cam_from_map, CV axes) and field of view.
 *
 * How: each frame is reduced to a coarse grid (8 × 6 cells by default, sRGB
 * → linear). Without a pose only the ambient part is updated. With a pose,
 * every cell's luminance is added to the direction its centre ray points to
 * (32 directions on the sphere, smoothed in time). The main light is the
 * direction with the brightest cell seen when it stands clearly above the
 * median brightness of the seen directions; its confidence grows with how much of the sphere has been seen.
 *
 * Limits: the camera's auto-exposure changes the absolute level, so the
 * intensity is relative (≈ 0.5 for an average room picture); a light the
 * camera never looked at cannot be found; a bright white wall can pass for a
 * light. All synthetic until measured on phones.
 */
import { mT, mvec, type Rt, type Vec3 } from './geometry.ts';
import { shFromSamples, type ShRgb } from './light-sh.ts';

export interface LightEstimateOptions {
  /** Grid the frame is reduced to. */
  cols?: number;
  rows?: number;
  /** Time constant of the ambient smoothing, ms. */
  ambientTauMs?: number;
  /** Time constant of the per-direction memory, ms (long: the room's light does not move). */
  directionTauMs?: number;
  /** Share of the colour tint kept (average colours are greyish; 0 = white light only). */
  tint?: number;
  /** The brightest direction must be this many times the median of the seen ones. */
  minContrast?: number;
}

export interface LightEstimate {
  /** Relative ambient intensity (≈ 0.5 for an average room picture, 0 dark, 1 bright). */
  intensity: number;
  /** Colour to multiply the virtual light by (max channel 1). */
  color: [number, number, number];
  /** Main light, or null until one stands out among the directions seen. */
  main: {
    /** Unit vector in the map frame pointing TO the light (a directional light shines along −dir). */
    dir: Vec3;
    /** Brightest cell in that direction / median brightness of the seen directions. */
    contrast: number;
    /** 0..1: contrast and how much of the sphere has been seen. */
    confidence: number;
  } | null;
  /**
   * Environment light as 9 spherical-harmonic coefficients × RGB (radiance,
   * map frame; see light-sh.ts for the basis, shIrradiance for diffuse and
   * shToLeftHanded for Babylon/Unity). Bright where the room is bright, at the
   * level of `intensity` × `color`; unseen directions get the mean.
   */
  environment: ShRgb;
  /** Share of the 32 directions seen at least once. */
  coverage: number;
  frames: number;
}

/** 32 roughly uniform directions (Fibonacci sphere). */
const DIRS: Vec3[] = (() => {
  const n = 32;
  const out: Vec3[] = [];
  const ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(1 - y * y);
    out.push([Math.cos(ga * i) * r, y, Math.sin(ga * i) * r]);
  }
  return out;
})();

const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

export class LightEstimator {
  private readonly o: Required<LightEstimateOptions>;
  private amb = { r: 0, g: 0, b: 0, l: 0, set: false };
  private dirL = new Float64Array(DIRS.length);
  private dirW = new Float64Array(DIRS.length);
  /** Brightest cell seen in each direction (relative to its frame), slowly forgotten: lights are small. */
  private dirPeak = new Float64Array(DIRS.length);
  private lastMs = -Infinity;
  private frames = 0;

  constructor(o: LightEstimateOptions = {}) {
    this.o = { cols: 8, rows: 6, ambientTauMs: 500, directionTauMs: 60_000, tint: 0.45, minContrast: 1.6, ...o };
  }

  /**
   * Add one camera frame. `camFromMap` (CV axes: x right, y down, z forward)
   * and `hfovDeg` give the directions; without them only the ambient part
   * is updated.
   */
  push(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number, tMs: number, camFromMap?: Rt | null, hfovDeg = 65): void {
    const { cols, rows } = this.o;
    const cr = new Float64Array(cols * rows);
    const cg = new Float64Array(cols * rows);
    const cb = new Float64Array(cols * rows);
    const cn = new Float64Array(cols * rows);
    // Sample every `step`-th pixel: a 640 × 480 frame needs no more than ~5 k samples.
    const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 5000)));
    for (let y = 0; y < height; y += step) {
      const ci = Math.min(rows - 1, Math.floor((y * rows) / height)) * cols;
      for (let x = 0; x < width; x += step) {
        const k = ci + Math.min(cols - 1, Math.floor((x * cols) / width));
        const i = 4 * (y * width + x);
        cr[k] = cr[k]! + srgbToLinear(rgba[i]! / 255);
        cg[k] = cg[k]! + srgbToLinear(rgba[i + 1]! / 255);
        cb[k] = cb[k]! + srgbToLinear(rgba[i + 2]! / 255);
        cn[k] = cn[k]! + 1;
      }
    }
    let r = 0, g = 0, b = 0, n = 0;
    for (let k = 0; k < cn.length; k++) {
      r += cr[k]!;
      g += cg[k]!;
      b += cb[k]!;
      n += cn[k]!;
    }
    if (!n) return;
    r /= n;
    g /= n;
    b /= n;
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const dt = Number.isFinite(this.lastMs) ? Math.max(0, tMs - this.lastMs) : Infinity;
    const a = this.amb.set ? 1 - Math.exp(-dt / this.o.ambientTauMs) : 1;
    this.amb = { r: this.amb.r + a * (r - this.amb.r), g: this.amb.g + a * (g - this.amb.g), b: this.amb.b + a * (b - this.amb.b), l: this.amb.l + a * (l - this.amb.l), set: true };

    if (camFromMap) {
      // Per-direction memory: old evidence fades slowly, new cells add to the nearest direction.
      if (Number.isFinite(dt)) {
        const keep = Math.exp(-dt / this.o.directionTauMs);
        for (let i = 0; i < DIRS.length; i++) {
          this.dirL[i] = this.dirL[i]! * keep;
          this.dirW[i] = this.dirW[i]! * keep;
          this.dirPeak[i] = this.dirPeak[i]! * keep;
        }
      }
      const f = width / 2 / Math.tan((hfovDeg * Math.PI) / 360);
      const Rwc = mT(camFromMap.R);
      // Normaliser: the frame's median cell, not its mean. Auto-exposure scales
      // the whole frame, so ratios survive it; a median is not pulled up by a
      // window in the frame, which would flatten the window and darken its surroundings.
      const lums: number[] = [];
      for (let k = 0; k < cn.length; k++) if (cn[k]) lums.push((0.2126 * cr[k]! + 0.7152 * cg[k]! + 0.0722 * cb[k]!) / cn[k]!);
      lums.sort((x, y) => x - y);
      const norm = Math.max(lums[lums.length >> 1]!, 1e-4);
      for (let k = 0; k < cn.length; k++) {
        if (!cn[k]) continue;
        const cx = ((k % cols) + 0.5) * (width / cols);
        const cy = (Math.floor(k / cols) + 0.5) * (height / rows);
        const d = mvec(Rwc, [(cx - width / 2) / f, (cy - height / 2) / f, 1]);
        const dn = Math.hypot(d[0], d[1], d[2]);
        let best = 0;
        let bd = -2;
        for (let i = 0; i < DIRS.length; i++) {
          const D = DIRS[i]!;
          const c = (D[0] * d[0] + D[1] * d[1] + D[2] * d[2]) / dn;
          if (c > bd) {
            bd = c;
            best = i;
          }
        }
        const lum = (0.2126 * cr[k]! + 0.7152 * cg[k]! + 0.0722 * cb[k]!) / cn[k]!;
        const rel = lum / norm;
        this.dirL[best] = this.dirL[best]! + rel;
        this.dirW[best] = this.dirW[best]! + 1;
        if (rel > this.dirPeak[best]!) this.dirPeak[best] = rel;
      }
    }
    this.lastMs = tMs;
    this.frames++;
  }

  estimate(): LightEstimate {
    const { r, g, b, l } = this.amb;
    const max = Math.max(r, g, b, 1e-6);
    const t = this.o.tint;
    const color: [number, number, number] = [1 - t + (t * r) / max, 1 - t + (t * g) / max, 1 - t + (t * b) / max];
    const cm = Math.max(...color);
    // Perceptual intensity: linear luma back to a display-like scale (mid grey ≈ 0.5).
    const intensity = Math.min(1, Math.max(0, l > 0 ? l ** (1 / 2.2) : 0));
    const seen: { i: number; v: number }[] = [];
    // v: mean brightness of the direction (the room), p: its brightest cell (a lamp or window).
    for (let i = 0; i < DIRS.length; i++) if (this.dirW[i]! > 0.5) seen.push({ i, v: this.dirL[i]! / this.dirW[i]! });
    const peak = (i: number) => this.dirPeak[i]!;
    const coverage = seen.length / DIRS.length;
    let main: LightEstimate['main'] = null;
    if (seen.length >= 4) {
      const vs = seen.map((s) => s.v).sort((x, y) => x - y);
      const med = vs[vs.length >> 1]!;
      const top = seen.reduce((p, s) => (peak(s.i) > peak(p.i) ? s : p));
      const contrast = peak(top.i) / Math.max(med, 1e-6);
      if (contrast >= this.o.minContrast) {
        // Refine: luminance-weighted mean of the top direction and its bright neighbours.
        let sx = 0, sy = 0, sz = 0;
        for (const s of seen) {
          const D = DIRS[s.i]!;
          const T = DIRS[top.i]!;
          if (D[0] * T[0] + D[1] * T[1] + D[2] * T[2] < 0.7 || peak(s.i) < med * this.o.minContrast) continue;
          const w = peak(s.i) - med;
          sx += w * D[0];
          sy += w * D[1];
          sz += w * D[2];
        }
        const nn = Math.hypot(sx, sy, sz);
        const dir: Vec3 = nn > 0 ? [sx / nn, sy / nn, sz / nn] : DIRS[top.i]!;
        const confidence = Math.min(1, (contrast - 1) / 2) * Math.min(1, coverage / 0.4);
        main = { dir, contrast, confidence };
      }
    }
    const col: [number, number, number] = [color[0] / cm, color[1] / cm, color[2] / cm];
    const meanV = seen.length ? seen.reduce((a, s) => a + s.v, 0) / seen.length : 0;
    const rad = DIRS.map((_, i) => {
      if (this.dirW[i]! <= 0.5 || meanV <= 0) return null;
      const k = (intensity * this.dirL[i]!) / this.dirW[i]! / meanV;
      return [k * col[0], k * col[1], k * col[2]] as [number, number, number];
    });
    const environment = shFromSamples(DIRS, seen.length ? rad : DIRS.map(() => [intensity * col[0], intensity * col[1], intensity * col[2]] as [number, number, number]));
    return { intensity, color: col, main, environment, coverage, frames: this.frames };
  }

  reset(): void {
    this.amb = { r: 0, g: 0, b: 0, l: 0, set: false };
    this.dirL.fill(0);
    this.dirW.fill(0);
    this.dirPeak.fill(0);
    this.lastMs = -Infinity;
    this.frames = 0;
  }
}
