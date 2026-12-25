/**
 * Metric scale of a visual trajectory from the accelerometer (markerless start, issue #318).
 *
 * Without a marker the map starts from an assumed camera height above the floor, so its
 * unit is "metres × unknown factor". Over a short window the camera centres C(τ) of the
 * visual poses (map units) and the accelerometer, rotated into the map frame by the visual
 * orientation and with gravity removed, must agree:
 *
 *     s · C(τ) = p0 + v0 τ + A(τ) − b τ² / 2
 *
 * A(τ) is the doubly integrated world acceleration since the window start; the unknowns
 * are the scale s (metres per map unit), the start position p0, velocity v0 and a constant
 * accelerometer bias b in the map frame (10 unknowns, linear least squares). Several
 * overlapping windows are solved and combined; the spread between them, not only the
 * formal error, gives the reported σ.
 *
 * Works only with motion: a phone held still gives no acceleration to compare with. The
 * floor sweep the game asks for (side to side, ~0.3 m, ~1 Hz) gives several m/s².
 *
 * DOM-free (worker, Node, future C++ core). Times: camera clock for frames; the IMU buffer
 * is in its own clock and `offsetMs` (IMU − camera) maps between them (imu.ts).
 */
import { GRAVITY, type ImuBuffer } from './imu.ts';
import { cameraCenter, expSO3, logSO3, mmul, mT, mvec, solveSPD, vscale, type Mat3, type Rt, type Vec3 } from './geometry.ts';

export interface ScaleEstimate {
  /** Metres per map unit. */
  scale: number;
  /** 1σ of `scale`, relative (0.05 = 5 %). */
  sigma: number;
  /** RMS world acceleration (gravity and mean removed) over the windows used, m/s². */
  excitation: number;
  /** Windows that went into the estimate. */
  windows: number;
  /** IMU − camera time offset used, ms (given, or found from the accelerometer). */
  offsetMs: number;
}

export interface AccelScaleOptions {
  windowMs: number;
  stepMs: number;
  /** History kept, ms. */
  keepMs: number;
  /** A window counts only with at least this much motion (RMS acceleration), m/s². */
  minExcitation: number;
  /** Frames per window needed (also caps gaps). */
  minFrames: number;
}

export const DEFAULT_ACCEL_SCALE: AccelScaleOptions = {
  windowMs: 2000,
  stepMs: 400,
  keepMs: 6000,
  minExcitation: 0.6,
  minFrames: 12,
};

interface FrameRec {
  tMs: number;
  C: Vec3;
  Rwc: Mat3;
  /** Rotation vector from this frame to `next` (rotAt). */
  turn?: Vec3;
  next?: FrameRec;
}

export class AccelScale {
  readonly o: AccelScaleOptions;
  private frames: FrameRec[] = [];

  constructor(o: Partial<AccelScaleOptions> = {}) {
    this.o = { ...DEFAULT_ACCEL_SCALE, ...o };
  }

  get length(): number {
    return this.frames.length;
  }

  /** A frame with a good visual pose (cam_from_map). */
  addFrame(tMs: number, T: Rt): void {
    const last = this.frames[this.frames.length - 1];
    if (last && tMs <= last.tMs) return;
    this.frames.push({ tMs, C: cameraCenter(T), Rwc: mT(T.R) });
    const cut = tMs - this.o.keepMs;
    while (this.frames.length && this.frames[0]!.tMs < cut) this.frames.shift();
  }

  /** The map was rescaled by `s` about its origin (positions × s). */
  rescale(s: number): void {
    for (const f of this.frames) f.C = vscale(f.C, s);
  }

  clear(): void {
    this.frames = [];
  }

  /** Map orientation of the camera at time t (slerp between the bracketing frames); null outside / across a gap. */
  private rotAt(t: number, from: number): { R: Mat3; k: number } | null {
    const F = this.frames;
    let k = from;
    while (k + 1 < F.length && F[k + 1]!.tMs < t) k++;
    const a = F[k]!;
    const b = F[k + 1];
    if (!b || t < a.tMs || t > b.tMs || b.tMs - a.tMs > 150) return null;
    const u = (t - a.tMs) / (b.tMs - a.tMs);
    // The turn to the next frame is asked for by every sample, window and offset between the two.
    if (a.next !== b) {
      a.next = b;
      a.turn = logSO3(mmul(mT(a.Rwc), b.Rwc));
    }
    return { R: mmul(a.Rwc, expSO3(vscale(a.turn!, u))), k };
  }

  /** One window [i0, i1] of frames: scale, formal σ (absolute), excitation. */
  private solveWindow(imu: ImuBuffer, offsetMs: number, Rcd: Mat3, i0: number, i1: number): { s: number; sigma: number; exc: number; rss: number } | null {
    const F = this.frames;
    const t0 = F[i0]!.tMs;
    const t1 = F[i1]!.tMs;
    const S = imu.range(t0 + offsetMs, t1 + offsetMs);
    if (S.length < 10) return null;
    // Double integration of world acceleration from t0 (trapezoid), sampled at the IMU times.
    const P: { t: number; p: Vec3 }[] = [{ t: t0, p: [0, 0, 0] }];
    const v: Vec3 = [0, 0, 0];
    const p: Vec3 = [0, 0, 0];
    let tp = t0;
    let ap: Vec3 | null = null;
    let k = i0;
    const acc: Vec3[] = [];
    for (const x of S) {
      const t = x.tMs - offsetMs;
      const r = this.rotAt(t, k);
      if (!r) return null;
      k = r.k;
      const aw = mvec(mmul(r.R, mT(Rcd)), x.accel);
      aw[1] -= GRAVITY;
      acc.push(aw);
      const dt = (t - tp) / 1000;
      const a0 = ap ?? aw;
      for (let j = 0; j < 3; j++) {
        p[j]! += v[j]! * dt + 0.25 * (a0[j]! + aw[j]!) * dt * dt;
        v[j]! += 0.5 * (a0[j]! + aw[j]!) * dt;
      }
      tp = t;
      ap = aw;
      P.push({ t, p: [p[0], p[1], p[2]] });
    }
    // Excitation: RMS of the acceleration about its mean (a constant is indistinguishable from bias).
    const mean: Vec3 = [0, 0, 0];
    for (const a of acc) for (let j = 0; j < 3; j++) mean[j]! += a[j]! / acc.length;
    let e2 = 0;
    for (const a of acc) for (let j = 0; j < 3; j++) e2 += (a[j]! - mean[j]!) ** 2;
    const exc = Math.sqrt(e2 / acc.length);
    // A(τ) at each frame time: linear between the integration samples.
    let q = 0;
    const Aat = (t: number): Vec3 => {
      while (q + 1 < P.length && P[q + 1]!.t < t) q++;
      const a = P[q]!;
      const b = P[q + 1] ?? a;
      const u = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0;
      return [a.p[0] + u * (b.p[0] - a.p[0]), a.p[1] + u * (b.p[1] - a.p[1]), a.p[2] + u * (b.p[2] - a.p[2])];
    };
    const n = 10;
    const H = new Float64Array(n * n);
    const g = new Float64Array(n);
    let yy = 0;
    let m = 0;
    const row = new Float64Array(n);
    for (let i = i0; i <= i1; i++) {
      const f = F[i]!;
      const tau = (f.tMs - t0) / 1000;
      const A = Aat(f.tMs);
      for (let j = 0; j < 3; j++) {
        row.fill(0);
        row[0] = f.C[j]!;
        row[1 + j] = -1;
        row[4 + j] = -tau;
        row[7 + j] = 0.5 * tau * tau;
        const y = A[j]!;
        yy += y * y;
        m++;
        // Four of the ten entries are not zero.
        const nz = [0, 1 + j, 4 + j, 7 + j];
        for (const a of nz) {
          g[a]! += row[a]! * y;
          for (const b of nz) H[a * n + b]! += row[a]! * row[b]!;
        }
      }
    }
    const x = solveSPD(H, g, n);
    if (!x || !(x[0]! > 0)) return null;
    // Residual sum of squares: yᵀy − xᵀg (normal equations).
    let xg = 0;
    for (let a = 0; a < n; a++) xg += x[a]! * g[a]!;
    const rss = Math.max(0, yy - xg);
    const e0 = new Float64Array(n);
    e0[0] = 1;
    const c0 = solveSPD(H, e0, n);
    if (!c0) return null;
    const sigma = Math.sqrt((rss / Math.max(1, m - n)) * Math.max(0, c0[0]!));
    return { s: x[0]!, sigma, exc, rss };
  }

  /** Windows ending every stepMs back from the newest frame: [i0, i1] frame ranges. */
  private windows(): [number, number][] {
    const F = this.frames;
    const o = this.o;
    const out: [number, number][] = [];
    if (F.length < o.minFrames) return out;
    const tEnd = F[F.length - 1]!.tMs;
    for (let tw = tEnd; tw - o.windowMs >= F[0]!.tMs - 1e-6; tw -= o.stepMs) {
      let i1 = F.length - 1;
      while (i1 > 0 && F[i1]!.tMs > tw) i1--;
      let i0 = i1;
      while (i0 > 0 && F[i0 - 1]!.tMs >= tw - o.windowMs) i0--;
      if (i1 - i0 + 1 >= o.minFrames) out.push([i0, i1]);
    }
    return out;
  }

  /**
   * IMU − camera time offset from the accelerometer alone: the offset at which the visual
   * trajectory and the integrated acceleration fit best. Works with translation only (a
   * sideways sweep), where the gyroscope alignment (imu.ts TimeOffsetEstimator) has no
   * rotation to go by. Null when the fit has no clear minimum.
   */
  findOffset(imu: ImuBuffer, Rcd: Mat3, lo = -500, hi = 500): number | null {
    // Only windows the IMU covers at every offset searched, so all offsets are judged on the same data.
    const first = imu.samples[0]?.tMs ?? Infinity;
    const ws = this.windows().filter(([i0, i1]) => this.frames[i0]!.tMs + lo >= first && imu.covers(this.frames[i1]!.tMs + hi));
    if (ws.length < 2) return null;
    const cost = (off: number) => {
      let c = 0;
      let n = 0;
      for (const [i0, i1] of ws) {
        const r = this.solveWindow(imu, off, Rcd, i0, i1);
        if (!r) return Infinity;
        if (r.exc < this.o.minExcitation) continue;
        c += r.rss;
        n++;
      }
      return n >= 2 ? c / n : Infinity;
    };
    let best = NaN;
    let bc = Infinity;
    const coarse = new Map<number, number>();
    // Coarse 40 ms (the sweep's acceleration is slow), then 20 ms next to the best.
    const at = (off: number) => {
      if (!coarse.has(off)) coarse.set(off, cost(off));
      const c = coarse.get(off)!;
      if (c < bc) {
        bc = c;
        best = off;
      }
    };
    for (let off = lo; off <= hi; off += 40) at(off);
    if (!Number.isFinite(bc)) return null;
    const b0 = best;
    at(b0 - 20);
    at(b0 + 20);
    if (!Number.isFinite(bc)) return null;
    // A clear minimum: 40 ms away the fit is clearly worse on both sides.
    const val = (off: number) => {
      if (!coarse.has(off)) coarse.set(off, off < lo || off > hi ? Infinity : cost(off));
      return coarse.get(off)!;
    };
    const l = val(best - 40);
    const h = val(best + 40);
    if (Math.min(l, h) < 1.5 * bc) return null;
    let fine = best;
    for (let off = best - 15; off <= best + 15; off += 5) {
      const c = cost(off);
      if (c < bc) {
        bc = c;
        fine = off;
      }
    }
    return fine;
  }

  /** Combined estimate over the kept history; null without enough motion or IMU data. */
  estimate(imu: ImuBuffer, offsetMs: number, Rcd: Mat3): ScaleEstimate | null {
    const o = this.o;
    const res: { s: number; sigma: number; exc: number }[] = [];
    for (const [i0, i1] of this.windows()) {
      const r = this.solveWindow(imu, offsetMs, Rcd, i0, i1);
      if (r && r.exc >= o.minExcitation && Number.isFinite(r.sigma)) res.push(r);
    }
    if (!res.length) return null;
    // Robust combination: weighted mean of the windows near the median.
    const sorted = res.map((r) => r.s).sort((a, b) => a - b);
    const med = sorted[sorted.length >> 1]!;
    const keep = res.filter((r) => Math.abs(r.s - med) <= Math.max(0.15 * med, 3 * r.sigma));
    let w = 0;
    let ws = 0;
    let exc = 0;
    for (const r of keep) {
      const wi = 1 / Math.max(r.sigma, 0.005 * r.s) ** 2;
      w += wi;
      ws += wi * r.s;
      exc += r.exc / keep.length;
    }
    const s = ws / w;
    const formal = 1 / Math.sqrt(w);
    // Windows overlap (window / step) times: the spread between them is the honest error.
    let v = 0;
    for (const r of keep) v += (r.s - s) ** 2;
    const overlap = Math.max(1, o.windowMs / o.stepMs);
    const nIndep = Math.max(1, keep.length / overlap);
    const spread = keep.length > 1 ? Math.sqrt(v / (keep.length - 1)) / Math.sqrt(nIndep) : Infinity;
    // A single window has no spread: trust its formal error only with an extra margin.
    const sigmaAbs = Math.max(formal * Math.sqrt(overlap), keep.length > 2 ? spread : 2 * formal * Math.sqrt(overlap));
    return { scale: s, sigma: sigmaAbs / s, excitation: exc, windows: keep.length, offsetMs };
  }
}
