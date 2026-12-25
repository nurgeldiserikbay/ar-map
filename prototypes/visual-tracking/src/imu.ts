/**
 * IMU (gyroscope + accelerometer) for the P0-07 tracker: axes, buffering,
 * camera ↔ IMU time offset and gyroscope bias estimation.
 *
 * DOM-free (runs in the worker, in Node and in the future C++ core).
 *
 * Device frame D (W3C DeviceMotion / Generic Sensor API, Android sensor
 * coordinates): +X right, +Y towards the top of the screen, +Z out of the
 * screen towards the user, in the device's NATURAL orientation (portrait on a
 * phone). The rear camera looks along −Z.
 *
 * Accelerometer = specific force INCLUDING gravity (a phone lying face up
 * reads ≈ (0, 0, +9.81)): f = R_dw · (a_w − g_w).
 *
 * Time: every timestamp here is in ms of the page's monotonic clock
 * (performance.now()). Sensor timestamps are when the browser stamped the
 * reading, not exactly when the sensor measured it, and camera frame times are
 * when the frame reached the page: the two streams are offset by an unknown,
 * device-dependent amount (tens of ms). `TimeOffsetEstimator` measures it by
 * aligning gyroscope rotation with the rotation found by the camera.
 */
import { expSO3, logSO3, mmul, mT, mvec, orthonormalize, vadd, vnorm, vscale, vsub, type Mat3, type Rt, type Vec3 } from './geometry.ts';

export interface ImuSample {
  /** Monotonic time of the reading (sensor timestamp where available), ms. */
  tMs: number;
  /** Angular velocity, rad/s, device frame. */
  gyro: Vec3;
  /** Specific force including gravity, m/s², device frame. */
  accel: Vec3;
}

export const GRAVITY = 9.80665;

/**
 * Rotation camera(CV) ← device of the rear camera for a screen rotated by
 * `screenAngleDeg` (screen.orientation.angle: 0 portrait, 90 landscape with
 * the top of the phone to the left, 270 to the right). The video the page
 * gets is already rotated to the screen, so image +X is screen-right.
 */
export function cameraFromDevice(screenAngleDeg = 0): Mat3 {
  const a = (screenAngleDeg * Math.PI) / 180;
  const c = Math.round(Math.cos(a) * 1e9) / 1e9;
  const s = Math.round(Math.sin(a) * 1e9) / 1e9;
  // x_c = screen right = c·x_d − s·y_d; y_c = −screen up = −(s·x_d + c·y_d); z_c = −z_d.
  return [c, -s, 0, -s, -c, 0, 0, 0, -1];
}

/** Time-ordered sample buffer, bounded by age. */
export class ImuBuffer {
  private s: ImuSample[] = [];
  constructor(readonly keepMs = 5000) {}

  /** Out-of-order or duplicate samples are dropped (counted). */
  dropped = 0;

  push(x: ImuSample): void {
    if (!x.gyro.every(Number.isFinite) || !x.accel.every(Number.isFinite) || !Number.isFinite(x.tMs)) {
      this.dropped++;
      return;
    }
    const last = this.s[this.s.length - 1];
    if (last && x.tMs <= last.tMs) {
      this.dropped++;
      return;
    }
    this.s.push(x);
    const cut = x.tMs - this.keepMs;
    let k = 0;
    while (k < this.s.length && this.s[k]!.tMs < cut) k++;
    if (k > 64) this.s.splice(0, k);
  }

  get length(): number {
    return this.s.length;
  }
  get last(): ImuSample | undefined {
    return this.s[this.s.length - 1];
  }
  get samples(): readonly ImuSample[] {
    return this.s;
  }

  /** Index of the first sample later than t (length when there is none). */
  indexAfter(t: number): number {
    return firstAfter(this.s, t);
  }

  /** Samples with t0 < tMs ≤ t1. */
  range(t0: number, t1: number): ImuSample[] {
    return this.s.slice(this.indexAfter(t0), this.indexAfter(t1));
  }

  /** Mean sample rate over the buffer, Hz. */
  rateHz(): number {
    const n = this.s.length;
    if (n < 2) return 0;
    return ((n - 1) * 1000) / (this.s[n - 1]!.tMs - this.s[0]!.tMs);
  }

  /** Is the buffer complete up to time t (IMU-clock)? */
  covers(t: number): boolean {
    return !!this.last && this.last.tMs >= t;
  }

  /** Gyroscope reading at time t, linearly interpolated (held beyond the ends). */
  gyroAt(t: number): Vec3 | null {
    const s = this.s;
    if (!s.length) return null;
    if (t <= s[0]!.tMs) return s[0]!.gyro;
    if (t >= s[s.length - 1]!.tMs) return s[s.length - 1]!.gyro;
    let lo = 0;
    let hi = s.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (s[m]!.tMs <= t) lo = m;
      else hi = m;
    }
    const a = s[lo]!;
    const b = s[hi]!;
    const u = (t - a.tMs) / (b.tMs - a.tMs);
    return vadd(vscale(a.gyro, 1 - u), vscale(b.gyro, u));
  }

  /**
   * Integrated device rotation between IMU-clock times t0 and t1:
   * R_wd(t1) = R_wd(t0) · ΔR. Samples are point readings of the rate at
   * their timestamps; between them the rate is interpolated linearly
   * (midpoint rule per segment), beyond the last sample it is held. Returns
   * null without samples.
   */
  integrateGyro(t0: number, t1: number, bias: Vec3 = [0, 0, 0]): Mat3 | null {
    if (!this.s.length || t1 < t0) return null;
    let R: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    if (t1 === t0) return R;
    // Breakpoints: t0, every sample time inside (t0, t1), t1.
    const ts = [t0];
    for (let i = this.indexAfter(t0); i < this.s.length && this.s[i]!.tMs < t1; i++) ts.push(this.s[i]!.tMs);
    ts.push(t1);
    for (let k = 0; k + 1 < ts.length; k++) {
      const a = ts[k]!;
      const b = ts[k + 1]!;
      const w = this.gyroAt((a + b) / 2)!;
      R = mmul(R, expSO3(vscale(vsub(w, bias), (b - a) / 1000)));
    }
    return orthonormalize(R);
  }
}

/** Index of the first sample later than t (samples in time order). */
function firstAfter(s: readonly ImuSample[], t: number): number {
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (s[m]!.tMs > t) hi = m;
    else lo = m + 1;
  }
  return lo;
}

/**
 * The buffer's gyroscope integrated once from its first sample (no bias), for many queries of
 * the same samples: `between(t0, t1)` equals ImuBuffer.integrateGyro(t0, t1) up to rounding, but
 * takes two partial steps and two products instead of a product per sample. The time-offset
 * search asks for thousands of windows over one buffer.
 */
export class GyroIntegral {
  /** P[i] = rotation from sample 0 to sample i. */
  private readonly P: Mat3[] = [];

  constructor(private readonly s: readonly ImuSample[]) {
    let R: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    for (let i = 0; i < s.length; i++) {
      if (i > 0) R = mmul(R, this.step(i, s[i - 1]!.tMs, s[i]!.tMs));
      // The product of a thousand rotations drifts off SO(3) by rounding only; keep it exact.
      if (i % 256 === 255) R = orthonormalize(R);
      this.P.push(R);
    }
  }

  /**
   * Rotation over [a, b], inside the interval that ends at sample i (i = 0: before the first
   * sample, i = length: after the last one, where the reading is held): the rate at the middle.
   */
  private step(i: number, a: number, b: number): Mat3 {
    const s = this.s;
    const dt = (b - a) / 1000;
    const p = s[i - 1];
    const q = s[i];
    if (!p || !q) return expSO3(vscale((p ?? q)!.gyro, dt));
    const u = ((a + b) / 2 - p.tMs) / (q.tMs - p.tMs);
    const v = 1 - u;
    return expSO3([(p.gyro[0] * v + q.gyro[0] * u) * dt, (p.gyro[1] * v + q.gyro[1] * u) * dt, (p.gyro[2] * v + q.gyro[2] * u) * dt]);
  }

  /** Device rotation between IMU-clock times t0 and t1 (see ImuBuffer.integrateGyro); null without samples. */
  between(t0: number, t1: number): Mat3 | null {
    const s = this.s;
    if (!s.length || t1 < t0) return null;
    const i = firstAfter(s, t0);
    // Samples strictly inside (t0, t1): i … j − 1.
    let j = firstAfter(s, t1);
    if (j > 0 && s[j - 1]!.tMs === t1) j--;
    if (i >= j) return this.step(i, t0, t1);
    const head = this.step(i, t0, s[i]!.tMs);
    const tail = this.step(j, s[j - 1]!.tMs, t1);
    return mmul(mmul(head, mmul(mT(this.P[i]!), this.P[j - 1]!)), tail);
  }
}

/** Rotation of a cam_from_world transform after the device turned by ΔR_d (device frame). */
export function rotateCamByGyro(camFromWorld: Mat3, dRd: Mat3, Rcd: Mat3): Mat3 {
  // R_wc' = R_wc · R_cd · ΔR · R_dc  →  R_cw' = R_cd · ΔRᵀ · R_dc · R_cw
  return orthonormalize(mmul(mmul(mmul(Rcd, mT(dRd)), mT(Rcd)), camFromWorld));
}

interface VisFrame {
  /** Camera-clock time, ms. */
  t: number;
  /** map ← device rotation from the visual pose. */
  Rwd: Mat3;
}

export interface TimeOffsetEstimate {
  /** IMU clock − camera clock, ms: the IMU reading for camera time t is stamped t + offsetMs. */
  offsetMs: number;
  /** Gyroscope bias, rad/s, device frame. */
  bias: Vec3;
  /** RMS of the remaining rotation-rate mismatch over the windows, rad/s. */
  rmsRadS: number;
  /** Windows used and the total visual rotation in them, rad. */
  pairs: number;
  excitationRad: number;
  /** Cost ratio at ±20 ms vs the minimum (≥ 1.5 = the offset is observable). */
  sharpness: number;
  /**
   * 1σ uncertainty of offsetMs from the cost curvature (least-squares Fisher
   * estimate, overlapping windows counted once), ms.
   */
  sigmaMs: number;
  confident: boolean;
}

/**
 * Camera ↔ IMU time offset and gyroscope bias from the camera's own rotation.
 * Visual orientations of good frames are grouped into windows of ~0.5 s; for
 * each candidate offset the gyroscope is integrated over every shifted window
 * and compared with the visual rotation. The bias is the mean remaining rate,
 * the cost the spread. Coarse-to-fine search, parabolic refinement. Longer
 * windows than one frame pair matter: the effect of an offset δ on a window
 * is ≈ (ω(end) − ω(start))·δ, which grows with the window, while the noise
 * of the integrated gyroscope grows only with its square root.
 * The estimate is `confident` only with enough rotation and a sharp minimum.
 */
export class TimeOffsetEstimator {
  private frames: VisFrame[] = [];
  private est: TimeOffsetEstimate | null = null;
  private lastSolveMs = -Infinity;

  constructor(
    readonly opts = {
      /** Search range of the offset, ms. */
      minMs: -120,
      maxMs: 120,
      /**
       * Searched when the range above gives no confident estimate: on phones the camera frame
       * time can lag capture far more (2026-12-20: no phone run ever synced at ±120 ms).
       */
      wideMinMs: -500,
      wideMaxMs: 500,
      /** Window length and step, ms. */
      windowMs: 500,
      windowStepMs: 100,
      /** Total visual rotation in the windows needed for a confident estimate, rad. */
      minExcitationRad: 0.5,
      /** Re-solve at most this often, ms (camera clock). */
      everyMs: 1500,
      /** History kept, ms. */
      keepMs: 20000,
      /** Accept an estimate only if the mismatch is below this, rad/s. */
      maxRmsRadS: 0.1,
      /** Accept when the offset is known to this 1σ, ms... */
      maxSigmaMs: 12,
      /**
       * ... or, up to slowSigmaMs, when the rotation it costs at the speed seen so far, |ω|·σ, is below
       * this, rad: motion too slow to pin the offset down is also motion where the offset matters
       * little, and it is refined as the camera turns more. Waiting for 12 ms left slow walks without
       * the gyroscope for 5–20 s, or for good.
       */
      maxSlipRad: 0.004,
      slowSigmaMs: 20,
    },
  ) {}

  get estimate(): TimeOffsetEstimate | null {
    return this.est;
  }

  /** Stored good frames: camera time and world_from_device rotation (oldest first). */
  get history(): readonly { t: number; Rwd: Mat3 }[] {
    return this.frames;
  }

  /** Orientation of a good visual frame (cam_from_world rotation) at camera time t. */
  addFrame(t: number, Rcw: Mat3, Rcd: Mat3): void {
    const last = this.frames[this.frames.length - 1];
    if (last && t <= last.t) return;
    this.frames.push({ t, Rwd: mmul(mT(Rcw), Rcd) });
    const cut = t - this.opts.keepMs;
    while (this.frames.length && this.frames[0]!.t < cut) this.frames.shift();
  }

  /** Compatibility: a visual rotation between two good frames. */
  addVisual(t0: number, R0: Mat3, t1: number, R1: Mat3, Rcd: Mat3): void {
    const last = this.frames[this.frames.length - 1];
    if (!last || last.t !== t0) this.addFrame(t0, R0, Rcd);
    this.addFrame(t1, R1, Rcd);
  }

  /** Windows of contiguous frames (no gap > 200 ms) of about windowMs. */
  private windows(buf: ImuBuffer, minMs = this.opts.minMs, maxMs = this.opts.maxMs): { t0: number; t1: number; w: Vec3 }[] {
    const o = this.opts;
    const out: { t0: number; t1: number; w: Vec3 }[] = [];
    const fr = this.frames;
    const first = buf.samples[0]?.tMs ?? Infinity;
    let i = 0;
    let nextStart = -Infinity;
    for (; i < fr.length; i++) {
      if (fr[i]!.t < nextStart) continue;
      let j = i;
      while (j + 1 < fr.length && fr[j + 1]!.t - fr[j]!.t <= 200 && fr[j + 1]!.t - fr[i]!.t <= o.windowMs) j++;
      if (j === i || fr[j]!.t - fr[i]!.t < o.windowMs * 0.6) continue;
      const a = fr[i]!;
      const b = fr[j]!;
      if (a.t + minMs < first || !buf.covers(b.t + maxMs)) continue;
      out.push({ t0: a.t, t1: b.t, w: logSO3(mmul(mT(a.Rwd), b.Rwd)) });
      nextStart = a.t + o.windowStepMs;
    }
    return out;
  }

  /** Re-estimate when due. Returns the current estimate. */
  update(buf: ImuBuffer, nowMs: number): TimeOffsetEstimate | null {
    if (nowMs - this.lastSolveMs < this.opts.everyMs) return this.est;
    const o = this.opts;
    const ws = this.windows(buf);
    if (ws.length < 10) return this.est;
    this.lastSolveMs = nowMs;
    const gyro = new GyroIntegral(buf.samples);
    let est = this.solve(gyro, ws, o.minMs, o.maxMs, 8);
    if (!est.confident) {
      // Wide search (coarser first step): kept only when it is confident.
      const ww = this.windows(buf, o.wideMinMs, o.wideMaxMs);
      if (ww.length >= 10) {
        const wide = this.solve(gyro, ww, o.wideMinMs, o.wideMaxMs, 16);
        if (wide.confident) est = wide;
      }
    }
    this.est = est;
    return this.est;
  }

  private solve(gyro: GyroIntegral, ws: { t0: number; t1: number; w: Vec3 }[], minMs: number, maxMs: number, step: number): TimeOffsetEstimate {
    const o = this.opts;
    const exc = ws.reduce((a, p) => a + vnorm(p.w), 0) * (o.windowStepMs / o.windowMs);
    const scan = (from: number, to: number, st: number) => {
      const c: { off: number; cost: number }[] = [];
      for (let off = from; off <= to + 1e-9; off += st) c.push({ off, cost: this.costAt(gyro, ws, off).cost });
      let k = 0;
      for (let i = 1; i < c.length; i++) if (c[i]!.cost < c[k]!.cost) k = i;
      return { c, k };
    };
    const coarse = scan(minMs, maxMs, step);
    let c0 = coarse.c[coarse.k]!.off;
    if (step > 8) {
      const mid = scan(Math.max(minMs, c0 - step), Math.min(maxMs, c0 + step), 8);
      c0 = mid.c[mid.k]!.off;
    }
    const fine = scan(Math.max(minMs, c0 - 8), Math.min(maxMs, c0 + 8), 1);
    const { c, k } = fine;
    let off = c[k]!.off;
    if (k > 0 && k < c.length - 1) {
      const a = c[k - 1]!.cost;
      const b = c[k]!.cost;
      const d = c[k + 1]!.cost;
      const den = a - 2 * b + d;
      if (den > 1e-15) off += (0.5 * (a - d)) / den;
    }
    const fin = this.costAt(gyro, ws, off);
    const lo = this.costAt(gyro, ws, off - 20).cost;
    const hi = this.costAt(gyro, ws, off + 20).cost;
    const sharpness = fin.cost > 0 ? Math.min(lo, hi) / fin.cost : Infinity;
    const rms = Math.sqrt(fin.cost);
    // cost(δ) ≈ cost0 + a·δ², var(δ) ≈ cost0 / (N_eff · a).
    const a = (lo + hi - 2 * fin.cost) / (2 * 20 * 20);
    const nEff = Math.max(1, ws.length * (o.windowStepMs / o.windowMs));
    const sigmaMs = a > 0 ? Math.sqrt(fin.cost / (nEff * a)) : Infinity;
    const slipRad = (exc / Math.max(1e-3, (ws.length * o.windowStepMs) / 1000)) * (sigmaMs / 1000);
    return {
      offsetMs: off,
      bias: fin.bias,
      rmsRadS: rms,
      pairs: ws.length,
      excitationRad: exc,
      sharpness,
      sigmaMs,
      confident: exc >= o.minExcitationRad && rms <= o.maxRmsRadS && (sigmaMs <= o.maxSigmaMs || (sigmaMs <= o.slowSigmaMs && slipRad <= o.maxSlipRad)),
    };
  }

  private costAt(gyro: GyroIntegral, ws: { t0: number; t1: number; w: Vec3 }[], off: number): { cost: number; bias: Vec3 } {
    const d: { r: Vec3; dt: number }[] = [];
    let sum: Vec3 = [0, 0, 0];
    let tsum = 0;
    for (const p of ws) {
      const g = gyro.between(p.t0 + off, p.t1 + off);
      if (!g) continue;
      const dt = (p.t1 - p.t0) / 1000;
      const r = vsub(logSO3(g), p.w);
      d.push({ r, dt });
      sum = vadd(sum, r);
      tsum += dt;
    }
    if (!d.length || tsum <= 0) return { cost: Infinity, bias: [0, 0, 0] };
    const bias = vscale(sum, 1 / tsum);
    let c = 0;
    for (const x of d) {
      const e = vscale(vsub(x.r, vscale(bias, x.dt)), 1 / x.dt);
      c += e[0] * e[0] + e[1] * e[1] + e[2] * e[2];
    }
    return { cost: c / d.length, bias };
  }
}

/** Accelerometer gravity direction in the map frame, averaged over quiet moments while the pose is known. */
export class GravityEstimator {
  private sum: Vec3 = [0, 0, 0];
  private n = 0;
  /** g_w, m/s² (norm GRAVITY), map frame; null until enough samples. */
  gravity: Vec3 | null = null;

  constructor(readonly minSamples = 30) {}

  /** f: accelerometer sample, R_wd: device orientation in the map at its time, w: gyro (rad/s). */
  add(f: Vec3, Rwd: Mat3, w: Vec3): void {
    const n = vnorm(f);
    if (Math.abs(n - GRAVITY) > 0.4 || vnorm(w) > 0.5) return; // moving: specific force ≠ −gravity
    this.sum = vadd(this.sum, vscale(mvec(Rwd, f), -1));
    this.n++;
    if (this.n >= this.minSamples) {
      const s = vnorm(this.sum);
      if (s > 0) this.gravity = vscale(this.sum, GRAVITY / s);
    }
  }

  get samples(): number {
    return this.n;
  }
}

/** cam_from_world of a device pose (R_wd, position p) for the rear camera (lever arm ignored, ~1 cm). */
export function camFromDevicePose(Rwd: Mat3, p: Vec3, Rcd: Mat3): Rt {
  const Rcw = mT(mmul(Rwd, mT(Rcd)));
  return { R: Rcw, t: vscale(mvec(Rcw, p), -1) };
}
