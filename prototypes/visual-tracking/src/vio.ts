/**
 * Loosely coupled visual-inertial odometry: an error-state Kalman filter
 * (ESKF) driven by the gyroscope and accelerometer and corrected by the poses
 * of the visual tracker.
 *
 * What it is for (ADR P0-07 §4, "IMU only after the visual baseline"):
 *  - prediction of the next camera pose (KLT guesses, pose initialisation):
 *    fast turns that the constant-velocity model misses;
 *  - bridging short visual outages (blur, covered lens) with an inertial pose,
 *    flagged `limited`, for at most `bridgeMs` and only while its own
 *    position uncertainty is small;
 *  - gravity in the map frame and gyroscope / accelerometer biases.
 *
 * What it is NOT: tightly coupled VIO (MSCKF / VINS). The camera remains the
 * only source of position; the accelerometer only carries the pose between
 * visual fixes. Metric scale comes from the marker as before, never from the
 * accelerometer. Every number from it on phones must be measured (browser
 * sensor rates ~60 Hz, timestamps with jitter, unknown biases).
 *
 * State (nominal): p, v in the map frame, R = R_wd (map ← device), gyroscope
 * bias bg, accelerometer bias ba, gravity g in the map frame. Error state
 * δx = [δp δv δθ δbg δba δg] (18), rotation error on the right:
 * R_true = R · Exp(δθ). Gravity starts from the accelerometer average
 * (GravityEstimator) and is refined by the filter (its norm is kept at
 * GRAVITY): a gravity direction wrong by a few degrees would otherwise be
 * absorbed into the accelerometer bias, which is in the DEVICE frame and so
 * stops compensating it as soon as the phone turns.
 *
 * Time: everything in camera-clock ms. IMU samples are converted by the
 * caller (t_cam = t_imu − offset). Visual measurements are queued and applied
 * when the IMU stream has caught up with their time (delayed update), so no
 * IMU data is lost to sensor latency; predictions for the newest frame are
 * made on a copy of the state.
 */
import { expSO3, logSO3, mmul, mT, mvec, orthonormalize, solveSPD, vadd, vnorm, vscale, vsub, type Mat3, type Rt, type Vec3 } from './geometry.ts';
import { GRAVITY, camFromDevicePose, type ImuSample } from './imu.ts';

export interface VioConfig {
  /** Gyroscope white noise density, rad/s/√Hz. */
  gyroNoise: number;
  /** Accelerometer white noise density, m/s²/√Hz. */
  accelNoise: number;
  gyroBiasWalk: number;
  accelBiasWalk: number;
  /** Mahalanobis gate (6 dof) for a visual pose; above it the measurement is rejected. */
  gateChi2: number;
  /** Consecutive rejected visual poses after which the filter is re-initialised from vision. */
  maxRejects: number;
  /** Without a visual update for this long the filter is reset (ms). */
  maxBlindMs: number;
}

export const DEFAULT_VIO: VioConfig = {
  gyroNoise: 0.006,
  accelNoise: 0.08,
  gyroBiasWalk: 2e-4,
  accelBiasWalk: 2e-3,
  gateChi2: 60,
  maxRejects: 3,
  maxBlindMs: 2500,
};

const N = 18;

interface State {
  t: number;
  p: Vec3;
  v: Vec3;
  R: Mat3;
  bg: Vec3;
  ba: Vec3;
  g: Vec3;
  P: Float64Array<ArrayBuffer>;
  /** Last IMU reading at or before t (for midpoint interpolation). */
  prev: ImuSample | null;
}

const skew = (w: Vec3): Mat3 => [0, -w[2], w[1], w[2], 0, -w[0], -w[1], w[0], 0];

function cloneState(s: State): State {
  return { t: s.t, p: [...s.p] as Vec3, v: [...s.v] as Vec3, R: [...s.R], bg: [...s.bg] as Vec3, ba: [...s.ba] as Vec3, g: [...s.g] as Vec3, P: s.P.slice(), prev: s.prev };
}

/** C = A·B for N×N row-major. */
function mulN(A: Float64Array, B: Float64Array, out: Float64Array<ArrayBuffer> = new Float64Array(N * N)): Float64Array<ArrayBuffer> {
  out.fill(0);
  for (let i = 0; i < N; i++)
    for (let k = 0; k < N; k++) {
      const a = A[i * N + k]!;
      if (a === 0) continue;
      for (let j = 0; j < N; j++) out[i * N + j] = out[i * N + j]! + a * B[k * N + j]!;
    }
  return out;
}

function setBlock(M: Float64Array, r: number, c: number, B: Mat3, s = 1): void {
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) M[(r + i) * N + c + j] = s * B[i * 3 + j]!;
}

export interface VisualMeasurement {
  tMs: number;
  /** cam_from_map of the visual pose. */
  T: Rt;
  /** 1σ position (m) and rotation (rad) noise. */
  sigmaP: number;
  sigmaTh: number;
  /**
   * The pose is tied to the marker (absolute). Poses from the map alone drift
   * slowly, and that slow rotation drift looks exactly like a gyroscope bias:
   * such updates leave the biases alone (Schmidt "consider" states), so the
   * gyroscope stays an independent check of the visual rotation.
   */
  anchored?: boolean;
}

export class InertialFilter {
  readonly cfg: VioConfig;
  private x: State | null = null;
  private queue: ImuSample[] = [];
  private pending: VisualMeasurement[] = [];
  private lastVisualMs = -Infinity;
  private rejects = 0;
  /** Last IMU reading applied (held for extrapolation). */
  private lastImu: ImuSample | null = null;
  private prevMeas: VisualMeasurement | null = null;
  gravity: Vec3 | null = null;
  stats = { updates: 0, rejected: 0, resets: 0, imu: 0 };

  constructor(
    readonly Rcd: Mat3,
    cfg: Partial<VioConfig> = {},
  ) {
    this.cfg = { ...DEFAULT_VIO, ...cfg };
  }

  get initialized(): boolean {
    return !!this.x;
  }

  /** Gravity in the map frame as currently estimated (filter state, else the initial estimate). */
  get gravityMap(): Vec3 | null {
    return this.x ? ([...this.x.g] as Vec3) : this.gravity;
  }

  get biases(): { bg: Vec3; ba: Vec3 } | null {
    return this.x ? { bg: [...this.x.bg] as Vec3, ba: [...this.x.ba] as Vec3 } : null;
  }

  /** Last time a visual pose corrected the filter (camera clock, ms). */
  get lastVisualTime(): number {
    return this.lastVisualMs;
  }

  /** 1σ of the gyroscope bias estimate, rad/s (largest axis). */
  get gyroBiasSigma(): number | null {
    if (!this.x) return null;
    const P = this.x.P;
    return Math.sqrt(Math.max(P[9 * N + 9]!, P[10 * N + 10]!, P[11 * N + 11]!));
  }

  /**
   * The map frame was corrected by the rigid map transform D (X_new = D(X_old)):
   * carry the state over instead of restarting (keeps velocity and biases).
   */
  applyMapTransform(D: Rt): void {
    const x = this.x;
    if (x) {
      x.p = vadd(mvec(D.R, x.p), D.t);
      x.v = mvec(D.R, x.v);
      x.R = orthonormalize(mmul(D.R, x.R));
      x.g = mvec(D.R, x.g);
    }
    if (this.gravity) this.gravity = mvec(D.R, this.gravity);
    const Dinv = { R: mT(D.R), t: vscale(mvec(mT(D.R), D.t), -1) };
    const move = (m: VisualMeasurement) => {
      // cam_from_map_new = cam_from_map_old ∘ D⁻¹
      m.T = { R: mmul(m.T.R, Dinv.R), t: vadd(mvec(m.T.R, Dinv.t), m.T.t) };
    };
    this.pending.forEach(move);
    if (this.prevMeas) move(this.prevMeas);
  }

  reset(): void {
    if (this.x) {
      this.stats.resets++;
      // The bias is a property of the sensor, not of the map frame: keep it.
      this.initialGyroBias = [...this.x.bg] as Vec3;
      this.initialGyroBiasSigma = this.gyroBiasSigma ?? this.initialGyroBiasSigma;
    }
    this.x = null;
    this.pending = [];
    this.prevMeas = null;
    this.rejects = 0;
  }

  /** Initial gyroscope bias (e.g. from the time-offset estimator). */
  initialGyroBias: Vec3 = [0, 0, 0];
  /** Its 1σ, rad/s. */
  initialGyroBiasSigma = 0.02;

  /** IMU sample already converted to camera-clock time. */
  addImu(s: ImuSample): void {
    const last = this.queue[this.queue.length - 1] ?? this.lastImu;
    if (last && s.tMs <= last.tMs) return;
    this.queue.push(s);
    this.stats.imu++;
    this.drain();
  }

  addVisual(m: VisualMeasurement): void {
    if (!this.x) {
      this.tryInit(m);
      return;
    }
    this.pending.push(m);
    this.pending.sort((a, b) => a.tMs - b.tMs);
    this.drain();
  }

  /**
   * Pose predicted for camera time t (cam_from_map) with its 1σ position
   * uncertainty, from a copy of the state propagated with the held last IMU
   * reading beyond the newest sample. Null when not initialised.
   */
  predict(tMs: number): { T: Rt; sigmaP: number; sigmaTh: number; vel: Vec3 } | null {
    if (!this.x || !this.gravity) return null;
    const s = cloneState(this.x);
    // Apply pending visual measurements on the copy first (they are newer than the state).
    let qi = 0;
    for (const m of this.pending) {
      while (qi < this.queue.length && this.queue[qi]!.tMs <= m.tMs) {
        this.propagate(s, this.queue[qi]!, this.queue[qi]!.tMs);
        qi++;
      }
      const hold = this.queue[qi] ?? this.queue[this.queue.length - 1] ?? this.lastImu;
      if (hold) this.propagate(s, hold, m.tMs);
      this.update(s, m, false);
    }
    while (qi < this.queue.length && this.queue[qi]!.tMs <= tMs) {
      this.propagate(s, this.queue[qi]!, this.queue[qi]!.tMs);
      qi++;
    }
    const hold = this.queue[qi] ?? this.queue[this.queue.length - 1] ?? this.lastImu;
    if (hold && tMs > s.t) this.propagate(s, hold, tMs);
    const P = s.P;
    const sp = Math.sqrt(Math.max(0, (P[0]! + P[N + 1]! + P[2 * N + 2]!) / 3));
    const st = Math.sqrt(Math.max(0, (P[6 * N + 6]! + P[7 * N + 7]! + P[8 * N + 8]!) / 3));
    return { T: camFromDevicePose(s.R, s.p, this.Rcd), sigmaP: sp, sigmaTh: st, vel: [...s.v] as Vec3 };
  }

  /** Drop the state if vision has been away too long. */
  checkBlind(nowMs: number): void {
    if (this.x && nowMs - this.lastVisualMs > this.cfg.maxBlindMs) this.reset();
  }

  // ------------------------------------------------------------------ internals

  private tryInit(m: VisualMeasurement): void {
    const prev = this.prevMeas;
    this.prevMeas = m;
    if (!this.gravity || !prev || m.tMs - prev.tMs > 150 || m.tMs <= prev.tMs) return;
    const Rwc = mT(m.T.R);
    const p = vscale(mvec(Rwc, m.T.t), -1);
    const pPrev = vscale(mvec(mT(prev.T.R), prev.T.t), -1);
    const v = vscale(vsub(p, pPrev), 1000 / (m.tMs - prev.tMs));
    const P = new Float64Array(N * N);
    const d = [0.01, 0.01, 0.01, 0.15, 0.15, 0.15, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3];
    for (let i = 9; i < 12; i++) d[i] = this.initialGyroBiasSigma;
    d.forEach((x, i) => (P[i * N + i] = x * x));
    this.x = { t: m.tMs, p, v, R: orthonormalize(mmul(Rwc, this.Rcd)), bg: [...this.initialGyroBias] as Vec3, ba: [0, 0, 0], g: [...this.gravity] as Vec3, P, prev: null };
    this.lastVisualMs = m.tMs;
    this.rejects = 0;
    // IMU samples older than the state are useless now.
    this.queue = this.queue.filter((q) => q.tMs > m.tMs);
  }

  /** Advance the committed state through queued IMU samples, applying visual measurements at their times. */
  private drain(): void {
    const x = this.x;
    if (!x) {
      // Keep only a short history before initialisation.
      if (this.queue.length > 400) this.queue.splice(0, this.queue.length - 400);
      return;
    }
    while (this.queue.length) {
      const s = this.queue[0]!;
      const m = this.pending[0];
      if (m && m.tMs <= s.tMs) {
        if (m.tMs > x.t) this.propagate(x, s, m.tMs);
        this.pending.shift();
        this.applyVisual(x, m);
        continue;
      }
      if (s.tMs > x.t) this.propagate(x, s, s.tMs);
      this.lastImu = s;
      this.queue.shift();
    }
  }

  private applyVisual(x: State, m: VisualMeasurement): void {
    const ok = this.update(x, m, true);
    if (ok) {
      this.rejects = 0;
      this.lastVisualMs = m.tMs;
      this.stats.updates++;
    } else {
      this.stats.rejected++;
      if (++this.rejects >= this.cfg.maxRejects) {
        // Vision is the reference: restart the filter from it.
        this.reset();
        this.prevMeas = m;
      }
    }
  }

  /** Propagate state s to time t with the reading of sample `imu` (held constant). */
  private propagate(s: State, imu: ImuSample, t: number): void {
    const dt = (t - s.t) / 1000;
    if (dt <= 0) return;
    if (dt > 0.5) {
      s.t = t;
      s.prev = imu;
      return;
    }
    const g = s.g;
    // Readings are point samples: interpolate to the middle of the step.
    let gy = imu.gyro;
    let ac = imu.accel;
    const pr = s.prev;
    if (pr && imu.tMs > pr.tMs) {
      const u = Math.min(1, Math.max(0, ((s.t + t) / 2 - pr.tMs) / (imu.tMs - pr.tMs)));
      gy = vadd(vscale(pr.gyro, 1 - u), vscale(imu.gyro, u));
      ac = vadd(vscale(pr.accel, 1 - u), vscale(imu.accel, u));
    }
    if (t >= imu.tMs) s.prev = imu;
    const w = vsub(gy, s.bg);
    const a = vsub(ac, s.ba);
    // Rotate the (mid-step) specific force with the mid-step orientation: using the
    // start orientation biases the acceleration by ≈ g·|ω|·dt/2 during fast turns.
    const Rmid = mmul(s.R, expSO3(vscale(w, dt / 2)));
    const Ra = mvec(Rmid, a);
    const acc = vadd(Ra, g);
    s.p = vadd(vadd(s.p, vscale(s.v, dt)), vscale(acc, 0.5 * dt * dt));
    s.v = vadd(s.v, vscale(acc, dt));
    const dR = expSO3(vscale(w, dt));
    s.R = orthonormalize(mmul(s.R, dR));
    s.t = t;

    // Error-state transition.
    const F = new Float64Array(N * N);
    for (let i = 0; i < N; i++) F[i * N + i] = 1;
    for (let i = 0; i < 3; i++) F[i * N + 3 + i] = dt; // δp ← δv
    setBlock(F, 3, 6, mmul(Rmid, skew(a)), -dt); // δv ← δθ
    setBlock(F, 3, 12, Rmid, -dt); // δv ← δba
    setBlock(F, 6, 6, mT(dR)); // δθ ← δθ
    for (let i = 0; i < 3; i++) F[(6 + i) * N + 9 + i] = -dt; // δθ ← δbg
    for (let i = 0; i < 3; i++) F[(3 + i) * N + 15 + i] = dt; // δv ← δg
    const FP = mulN(F, s.P);
    const FT = new Float64Array(N * N);
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) FT[i * N + j] = F[j * N + i]!;
    const P = mulN(FP, FT, s.P);
    const c = this.cfg;
    const qv = c.accelNoise * c.accelNoise * dt;
    const qt = c.gyroNoise * c.gyroNoise * dt;
    const qbg = c.gyroBiasWalk * c.gyroBiasWalk * dt;
    const qba = c.accelBiasWalk * c.accelBiasWalk * dt;
    for (let i = 0; i < 3; i++) {
      P[(3 + i) * N + 3 + i] = P[(3 + i) * N + 3 + i]! + qv;
      P[(6 + i) * N + 6 + i] = P[(6 + i) * N + 6 + i]! + qt;
      P[(9 + i) * N + 9 + i] = P[(9 + i) * N + 9 + i]! + qbg;
      P[(12 + i) * N + 12 + i] = P[(12 + i) * N + 12 + i]! + qba;
    }
  }

  /** Pose update. Returns false when gated out (state unchanged). */
  private update(s: State, m: VisualMeasurement, gate: boolean): boolean {
    const Rwc = mT(m.T.R);
    const pm = vscale(mvec(Rwc, m.T.t), -1);
    const Rm = mmul(Rwc, this.Rcd);
    const rp = vsub(pm, s.p);
    const rth = logSO3(mmul(mT(s.R), Rm));
    const r = [...rp, ...rth];
    const idx = [0, 1, 2, 6, 7, 8];
    const P = s.P;
    const S = new Float64Array(36);
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) S[i * 6 + j] = P[idx[i]! * N + idx[j]!]!;
    for (let i = 0; i < 3; i++) {
      S[i * 6 + i] = S[i * 6 + i]! + m.sigmaP * m.sigmaP;
      S[(3 + i) * 6 + 3 + i] = S[(3 + i) * 6 + 3 + i]! + m.sigmaTh * m.sigmaTh;
    }
    const Sr = solveSPD(S, r, 6);
    if (!Sr) return false;
    const chi2 = r.reduce((a, x, i) => a + x * Sr[i]!, 0);
    if (gate && chi2 > this.cfg.gateChi2) return false;
    // K = P Hᵀ S⁻¹ (column by column: solve S · k_row = (P Hᵀ)_row).
    const K = new Float64Array(N * 6);
    for (let i = 0; i < N; i++) {
      const row = idx.map((j) => P[i * N + j]!);
      const k = solveSPD(S, row, 6);
      if (!k) return false;
      for (let j = 0; j < 6; j++) K[i * 6 + j] = k[j]!;
    }
    const consider = m.anchored === false;
    if (consider) for (let i = 9; i < 15; i++) for (let j = 0; j < 6; j++) K[i * 6 + j] = 0;
    const dx = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      let a = 0;
      for (let j = 0; j < 6; j++) a += K[i * 6 + j]! * r[j]!;
      dx[i] = a;
    }
    s.p = vadd(s.p, [dx[0]!, dx[1]!, dx[2]!]);
    s.v = vadd(s.v, [dx[3]!, dx[4]!, dx[5]!]);
    s.R = orthonormalize(mmul(s.R, expSO3([dx[6]!, dx[7]!, dx[8]!])));
    s.bg = vadd(s.bg, [dx[9]!, dx[10]!, dx[11]!]);
    s.ba = vadd(s.ba, [dx[12]!, dx[13]!, dx[14]!]);
    const gn = vadd(s.g, [dx[15]!, dx[16]!, dx[17]!]);
    s.g = vscale(gn, GRAVITY / vnorm(gn));
    // P ← (I − K H) P, symmetrised.
    const KH = new Float64Array(N * N);
    for (let i = 0; i < N; i++) for (let j = 0; j < 6; j++) KH[i * N + idx[j]!] = K[i * 6 + j]!;
    const IKH = new Float64Array(N * N);
    for (let i = 0; i < N * N; i++) IKH[i] = -KH[i]!;
    for (let i = 0; i < N; i++) IKH[i * N + i] = IKH[i * N + i]! + 1;
    let Pn = mulN(IKH, P);
    if (consider) {
      // Joseph form (K is not the optimal gain): P = (I−KH) P (I−KH)ᵀ + K R Kᵀ.
      const IKHt = new Float64Array(N * N);
      for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) IKHt[i * N + j] = IKH[j * N + i]!;
      Pn = mulN(Pn, IKHt);
      const rv = [m.sigmaP ** 2, m.sigmaP ** 2, m.sigmaP ** 2, m.sigmaTh ** 2, m.sigmaTh ** 2, m.sigmaTh ** 2];
      for (let i = 0; i < N; i++)
        for (let j = 0; j < N; j++) {
          let a = 0;
          for (let q = 0; q < 6; q++) a += K[i * 6 + q]! * rv[q]! * K[j * 6 + q]!;
          Pn[i * N + j] = Pn[i * N + j]! + a;
        }
    }
    for (let i = 0; i < N; i++)
      for (let j = i; j < N; j++) {
        const v = 0.5 * (Pn[i * N + j]! + Pn[j * N + i]!);
        P[i * N + j] = v;
        P[j * N + i] = v;
      }
    // Bias sanity: a phone gyroscope bias beyond ~0.2 rad/s or accelerometer beyond ~1.5 m/s² is a divergence.
    if (vnorm(s.bg) > 0.2 || vnorm(s.ba) > 1.5) {
      s.bg = vscale(s.bg, Math.min(1, 0.2 / vnorm(s.bg)));
      s.ba = vscale(s.ba, Math.min(1, 1.5 / vnorm(s.ba)));
    }
    return true;
  }
}
