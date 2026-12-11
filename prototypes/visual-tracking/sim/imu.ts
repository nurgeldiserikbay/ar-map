/**
 * SYNTHETIC IMU stream from a ground-truth trajectory: what a phone browser
 * delivers (DeviceMotion / Generic Sensor API), with the errors that matter
 * for the tracker:
 *  - rate ~60 Hz with timestamp jitter;
 *  - a constant time offset between the IMU stamps and camera frame times;
 *  - white noise, constant bias plus a slow random walk on both sensors.
 * Angular velocity and acceleration come from finite differences of the
 * trajectory (smooth Catmull–Rom curves), so they are exact up to O(h²).
 *
 * Phones differ (bias, noise, rate, offset); these defaults are plausible
 * mid-range values, not measured ones. Device runs must measure them.
 */
import { cameraCenter, logSO3, mmul, mT, mvec, vadd, vscale, vsub, type Mat3, type Vec3 } from '../src/geometry.ts';
import { GRAVITY, cameraFromDevice, type ImuSample } from '../src/imu.ts';
import type { Trajectory } from './trajectory.ts';

export interface SimImuOptions {
  rateHz?: number;
  /** IMU stamp − camera stamp of the same instant, ms (positive: IMU stamped later). */
  offsetMs?: number;
  /** Uniform timestamp jitter ±, ms. */
  jitterMs?: number;
  /** White noise std per sample: rad/s, m/s². */
  gyroNoise?: number;
  accelNoise?: number;
  /** Constant bias magnitude per axis (random sign): rad/s, m/s². */
  gyroBias?: number;
  accelBias?: number;
  screenAngleDeg?: number;
  seed?: number;
}

export const DEFAULT_SIM_IMU: Required<SimImuOptions> = {
  rateHz: 60,
  offsetMs: 30,
  jitterMs: 3,
  gyroNoise: 0.02,
  accelNoise: 0.12,
  gyroBias: 0.012,
  accelBias: 0.08,
  screenAngleDeg: 0,
  seed: 11,
};

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Gaussian by Box–Muller. */
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(Math.max(1e-12, r()))) * Math.cos(2 * Math.PI * r());

/** map ← device rotation at time t (s). */
function Rwd(traj: Trajectory, t: number, Rcd: Mat3): Mat3 {
  // R_wd = R_wc · R_cd, R_wc = R_cwᵀ.
  return mmul(mT(traj.at(t).R), Rcd);
}

/** Whole IMU stream for the trajectory, sorted by IMU timestamp (ms). */
export function simulateImu(traj: Trajectory, o: SimImuOptions = {}): ImuSample[] {
  const c = { ...DEFAULT_SIM_IMU, ...o };
  const r = rng(c.seed);
  const Rcd = cameraFromDevice(c.screenAngleDeg);
  const g: Vec3 = [0, -GRAVITY, 0];
  const sgn = () => (r() < 0.5 ? -1 : 1);
  const bg: Vec3 = [sgn() * c.gyroBias, sgn() * c.gyroBias, sgn() * c.gyroBias];
  const ba: Vec3 = [sgn() * c.accelBias, sgn() * c.accelBias, sgn() * c.accelBias];
  const h = 0.004;
  const out: ImuSample[] = [];
  const n = Math.floor(traj.duration * c.rateHz);
  let lastStamp = -Infinity;
  for (let i = 1; i < n; i++) {
    const t = i / c.rateHz;
    // Angular velocity (device frame): Exp(ω·2h) = R_wd(t−h)ᵀ R_wd(t+h).
    const R0 = Rwd(traj, t - h, Rcd);
    const R1 = Rwd(traj, t + h, Rcd);
    const w = vscale(logSO3(mmul(mT(R0), R1)), 1 / (2 * h));
    // Acceleration of the camera centre (map frame), central second difference.
    const pm = cameraCenter(traj.at(t - h));
    const p0 = cameraCenter(traj.at(t));
    const pp = cameraCenter(traj.at(t + h));
    const a = vscale(vadd(vsub(pp, p0), vsub(pm, p0)), 1 / (h * h));
    const f = mvec(mT(Rwd(traj, t, Rcd)), vsub(a, g));
    const gyro: Vec3 = [0, 1, 2].map((k) => w[k]! + bg[k]! + c.gyroNoise * gauss(r)) as Vec3;
    const accel: Vec3 = [0, 1, 2].map((k) => f[k]! + ba[k]! + c.accelNoise * gauss(r)) as Vec3;
    let stamp = t * 1000 + c.offsetMs + (r() * 2 - 1) * c.jitterMs;
    if (stamp <= lastStamp) stamp = lastStamp + 0.1;
    lastStamp = stamp;
    out.push({ tMs: stamp, gyro, accel });
  }
  return out;
}

/** Ground-truth biases of a simulated stream (for tests). */
export function simulatedBiases(o: SimImuOptions = {}): { bg: Vec3; ba: Vec3 } {
  const c = { ...DEFAULT_SIM_IMU, ...o };
  const r = rng(c.seed);
  const sgn = () => (r() < 0.5 ? -1 : 1);
  const bg: Vec3 = [sgn() * c.gyroBias, sgn() * c.gyroBias, sgn() * c.gyroBias];
  const ba: Vec3 = [sgn() * c.accelBias, sgn() * c.accelBias, sgn() * c.accelBias];
  return { bg, ba };
}
