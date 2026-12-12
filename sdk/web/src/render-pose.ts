/**
 * Pose for the render frame from tracking samples (game-agnostic).
 *
 * Trackers without platform world tracking (the VO runtime) give a camera
 * pose 15–30 times a second, some tens of milliseconds after the picture was
 * taken, while the game renders at 60 Hz over a live camera picture. Drawing
 * the latest sample as is ("hold") makes virtual objects lag behind the
 * picture and step at the tracking rate. This filter:
 *  - predicts the pose to the render time with the filtered linear and angular
 *    velocity, at most `maxHorizonMs` ahead (no runaway after a stall);
 *  - hides the step between the old prediction and a new sample by blending
 *    the difference out over `correctionMs` (exponential), so a correction is
 *    a short glide, not a jump; corrections larger than `snapM` / `snapDeg`
 *    (relocalisation, map change) are applied at once;
 *  - resets on `null` (tracking lost): nothing is extrapolated through a loss.
 * With a gyroscope (`pushGyro`: angular velocity in the pose's own frame,
 * already on the tracking clock and without bias, as the VO runtime's onGyro
 * gives it) the rotation is predicted by integrating the measured rates
 * instead of the velocity filtered from the samples: no lag on fast turns.
 * Mode 'hold' (latest sample) and 'interpolate' (between the last two samples,
 * one sample period late: smooth, but adds latency) exist for comparison.
 * Times are in ms on one monotonic clock (performance.now()). Poses are
 * RigidPose (spatial-frames-v1); the filter does not care which frames.
 */
import { qMul, type Quat, type RigidPose, type Vec3 } from './math.ts';

export type RenderPoseMode = 'predict' | 'interpolate' | 'hold';

export interface RenderPoseOptions {
  mode?: RenderPoseMode;
  /** Longest prediction past the newest sample, ms. Default 60. */
  maxHorizonMs?: number;
  /** Weight of a new velocity estimate (0..1]; lower = smoother, slower to react. Default 0.5. */
  velocityAlpha?: number;
  /** Time constant of blending a correction away, ms. Default 60 (tuned on bench/render-run.ts --grid). */
  correctionMs?: number;
  /** Corrections larger than this are not blended (a relocalisation is a jump). Defaults 0.25 m, 15°. */
  snapM?: number;
  snapDeg?: number;
  /** Samples further apart than this restart the velocity estimate, ms. Default 250. */
  gapMs?: number;
  /** Gyroscope used for rotation only while its newest reading is at most this old at render time, ms. Default 100. */
  gyroMaxAgeMs?: number;
}

interface Sample {
  tMs: number;
  pose: RigidPose;
}

const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];

function normalize(q: Quat): Quat {
  const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  const s = q[3] < 0 ? -1 / n : 1 / n; // shortest arc: w ≥ 0
  return [q[0] * s, q[1] * s, q[2] * s, q[3] * s];
}

/** Rotation vector (axis · angle, rad) of a unit quaternion. */
export function quatLog(q: Quat): Vec3 {
  const u = normalize(q);
  const s = Math.hypot(u[0], u[1], u[2]);
  if (s < 1e-12) return [2 * u[0], 2 * u[1], 2 * u[2]];
  const a = 2 * Math.atan2(s, u[3]);
  return [(u[0] / s) * a, (u[1] / s) * a, (u[2] / s) * a];
}

/** Unit quaternion of a rotation vector. */
export function quatExp(r: Vec3): Quat {
  const a = Math.hypot(r[0], r[1], r[2]);
  if (a < 1e-12) return normalize([r[0] / 2, r[1] / 2, r[2] / 2, 1]);
  const s = Math.sin(a / 2) / a;
  return [r[0] * s, r[1] * s, r[2] * s, Math.cos(a / 2)];
}

export function slerp(a: Quat, b: Quat, s: number): Quat {
  // a · exp(s · log(a⁻¹ b)): geodesic, shortest arc.
  const d = quatLog(qMul(conj(a), b));
  return normalize(qMul(a, quatExp([d[0] * s, d[1] * s, d[2] * s])));
}

const scale3 = (v: Vec3, s: number): Vec3 => [v[0] * s, v[1] * s, v[2] * s];
const add3 = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len3 = (v: Vec3) => Math.hypot(v[0], v[1], v[2]);

export class RenderPoseFilter {
  private readonly o: Required<RenderPoseOptions>;
  private last: Sample | null = null;
  private prev: Sample | null = null;
  /** Filtered velocities: m/ms (world frame) and rad/ms (rotation vector, world frame: q' = exp(ω h) q). */
  private v: Vec3 = [0, 0, 0];
  private w: Vec3 = [0, 0, 0];
  /** Correction being blended away: display = offset ⊕ base; set when a sample arrives. */
  private offT: Vec3 = [0, 0, 0];
  private offR: Vec3 = [0, 0, 0];
  private offAtMs = 0;
  /** Last pose handed out and when: the start of the next correction. */
  private shown: { tMs: number; pose: RigidPose } | null = null;
  /** Gyroscope readings (time ms, rad/ms in the pose's frame), time-ordered, last ~1 s. */
  private gyro: { tMs: number; w: Vec3 }[] = [];

  constructor(o: RenderPoseOptions = {}) {
    this.o = { mode: 'predict', maxHorizonMs: 60, velocityAlpha: 0.5, correctionMs: 60, snapM: 0.25, snapDeg: 15, gapMs: 250, gyroMaxAgeMs: 100, ...o };
  }

  /** Forget the poses (the gyroscope history is kept). */
  reset(): void {
    this.last = this.prev = this.shown = null;
    this.v = [0, 0, 0];
    this.w = [0, 0, 0];
    this.offT = [0, 0, 0];
    this.offR = [0, 0, 0];
  }

  /**
   * A tracking sample: pose at capture time `tMs`, handed over at `nowMs`
   * (default: tMs). `null` = no pose (lost): the filter resets.
   */
  push(tMs: number, pose: RigidPose | null, nowMs = tMs): void {
    if (!pose) {
      this.reset();
      return;
    }
    if (this.last && tMs <= this.last.tMs) return; // duplicate or out of order
    const s: Sample = { tMs, pose: { t: [...pose.t], q: normalize(pose.q) } };
    const before = this.o.mode === 'predict' && this.shown ? this.poseAt(nowMs) : null;
    const l = this.last;
    if (l && tMs - l.tMs <= this.o.gapMs) {
      const dt = tMs - l.tMs;
      const a = this.o.velocityAlpha;
      const vNew = scale3(sub3(s.pose.t, l.pose.t), 1 / dt);
      const wNew = scale3(quatLog(qMul(s.pose.q, conj(l.pose.q))), 1 / dt);
      this.v = add3(scale3(vNew, a), scale3(this.v, 1 - a));
      this.w = add3(scale3(wNew, a), scale3(this.w, 1 - a));
    } else {
      this.v = [0, 0, 0];
      this.w = [0, 0, 0];
    }
    this.prev = l;
    this.last = s;
    this.offT = [0, 0, 0];
    this.offR = [0, 0, 0];
    if (before) {
      const base = this.base(nowMs)!;
      const dT = sub3(before.t, base.t);
      const dR = quatLog(qMul(before.q, conj(base.q)));
      const jumpDeg = (len3(dR) * 180) / Math.PI;
      if (len3(dT) <= this.o.snapM && jumpDeg <= this.o.snapDeg) {
        this.offT = dT;
        this.offR = dR;
        this.offAtMs = nowMs;
      }
    }
  }

  /**
   * A gyroscope reading at `tMs` (tracking clock): angular velocity, rad/s,
   * in the frame of the pose (body frame: q(t+dt) = q(t) · exp(ω dt)).
   */
  pushGyro(tMs: number, omega: Vec3): void {
    if (!Number.isFinite(tMs) || !omega.every(Number.isFinite)) return;
    const g = this.gyro;
    if (g.length && tMs <= g[g.length - 1]!.tMs) return;
    g.push({ tMs, w: scale3(omega, 1 / 1000) });
    while (g.length > 2 && g[0]!.tMs < tMs - 1000) g.shift();
  }

  /** Rotation vector (body frame) integrated from the gyroscope over [a, b] ms; null without fresh readings. */
  private gyroDelta(a: number, b: number, renderMs: number): Vec3 | null {
    const g = this.gyro;
    if (!g.length || renderMs - g[g.length - 1]!.tMs > this.o.gyroMaxAgeMs || g[0]!.tMs > a) return null;
    // Zero-order hold: reading i holds from its time to the next one's.
    let q: Quat = [0, 0, 0, 1];
    for (let i = 0; i < g.length; i++) {
      const s0 = Math.max(a, g[i]!.tMs);
      const s1 = Math.min(b, i + 1 < g.length ? g[i + 1]!.tMs : Infinity);
      if (s1 > s0) q = qMul(q, quatExp(scale3(g[i]!.w, s1 - s0)));
    }
    return quatLog(q);
  }

  /** Pose to draw at render time `renderMs`; null before the first sample or after a loss. */
  at(renderMs: number): RigidPose | null {
    const p = this.poseAt(renderMs);
    if (p) this.shown = { tMs: renderMs, pose: p };
    return p;
  }

  private poseAt(renderMs: number): RigidPose | null {
    const base = this.base(renderMs);
    if (!base || this.o.mode !== 'predict') return base;
    const k = Math.exp(-Math.max(0, renderMs - this.offAtMs) / this.o.correctionMs);
    if (k < 1e-3) return base;
    return { t: add3(base.t, scale3(this.offT, k)), q: normalize(qMul(quatExp(scale3(this.offR, k)), base.q)) };
  }

  private base(renderMs: number): RigidPose | null {
    const l = this.last;
    if (!l) return null;
    if (this.o.mode === 'hold') return l.pose;
    if (this.o.mode === 'interpolate') {
      const p = this.prev;
      if (!p) return l.pose;
      // One sample period late: between prev and last at renderMs − period.
      const period = l.tMs - p.tMs;
      const s = Math.min(1, Math.max(0, (renderMs - period - p.tMs) / period));
      return { t: add3(p.pose.t, scale3(sub3(l.pose.t, p.pose.t), s)), q: slerp(p.pose.q, l.pose.q, s) };
    }
    const h = Math.min(this.o.maxHorizonMs, Math.max(0, renderMs - l.tMs));
    const t = add3(l.pose.t, scale3(this.v, h));
    const dr = h > 0 ? this.gyroDelta(l.tMs, l.tMs + h, renderMs) : null;
    if (dr) return { t, q: normalize(qMul(l.pose.q, quatExp(dr))) };
    return { t, q: normalize(qMul(quatExp(scale3(this.w, h)), l.pose.q)) };
  }
}
