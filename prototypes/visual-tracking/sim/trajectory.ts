/**
 * Ground-truth camera trajectories for SYNTHETIC tests and the bench.
 * A trajectory is a list of waypoints (time, eye position, look-at target);
 * between waypoints position and target are interpolated with a smooth
 * (non-uniform Catmull–Rom / Hermite) curve so velocities are continuous in
 * time, like a hand-held phone.
 */
import { vcross, vnorm, vscale, vsub, vunit, mvec, type Rt, type Vec3 } from '../src/geometry.ts';

/** cam_from_world (CV axes: x right, y down, z forward) of a camera at `eye` looking at `target`, world +Y up. */
export function lookAtCV(eye: Vec3, target: Vec3, rollRad = 0): Rt {
  const z = vunit(vsub(target, eye));
  let x = vcross(z, [0, 1, 0]);
  if (vnorm(x) < 1e-6) x = [1, 0, 0];
  x = vunit(x);
  let y = vcross(z, x);
  if (rollRad) {
    const c = Math.cos(rollRad);
    const s = Math.sin(rollRad);
    const x2: Vec3 = [x[0] * c + y[0] * s, x[1] * c + y[1] * s, x[2] * c + y[2] * s];
    y = vcross(z, x2);
    x = x2;
  }
  // R_cw rows are the camera axes in world coordinates.
  const R = [...x, ...y, ...z];
  return { R, t: vscale(mvec(R, eye), -1) };
}

export interface Waypoint {
  /** Seconds. */
  t: number;
  eye: Vec3;
  target: Vec3;
  roll?: number;
}

const same = (a: Vec3, b: Vec3) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

/**
 * Tangent (m/s) at waypoint k: non-uniform Catmull–Rom (difference of the
 * neighbours over their time span), zero where the camera stops (a waypoint
 * equal to a neighbour) and at the ends. This makes the path C¹ in TIME, so
 * velocity is continuous and the acceleration finite — required for the
 * synthetic IMU (sim/imu.ts): a velocity jump would be an infinite
 * acceleration that no accelerometer sample can represent.
 */
function tangent(ws: readonly Waypoint[], k: number, key: 'eye' | 'target'): Vec3 {
  if (k <= 0 || k >= ws.length - 1) return [0, 0, 0];
  const p = ws[k]![key];
  const a = ws[k - 1]!;
  const c = ws[k + 1]!;
  if (same(p, a[key]) || same(p, c[key])) return [0, 0, 0];
  const dt = c.t - a.t;
  return [0, 1, 2].map((i) => (c[key][i]! - a[key][i]!) / dt) as Vec3;
}

function interp(ws: readonly Waypoint[], t: number, key: 'eye' | 'target'): Vec3 {
  if (t <= ws[0]!.t) return ws[0]![key];
  const last = ws[ws.length - 1]!;
  if (t >= last.t) return last[key];
  let i = 0;
  while (ws[i + 1]!.t < t) i++;
  const b = ws[i]!;
  const c = ws[i + 1]!;
  const h = c.t - b.t;
  const s = (t - b.t) / h;
  const mb = tangent(ws, i, key);
  const mc = tangent(ws, i + 1, key);
  // Cubic Hermite with tangents in m/s scaled by the segment duration.
  const h00 = 2 * s ** 3 - 3 * s * s + 1;
  const h10 = s ** 3 - 2 * s * s + s;
  const h01 = -2 * s ** 3 + 3 * s * s;
  const h11 = s ** 3 - s * s;
  return [0, 1, 2].map((k) => h00 * b[key][k]! + h10 * h * mb[k]! + h01 * c[key][k]! + h11 * h * mc[k]!) as Vec3;
}

export class Trajectory {
  constructor(readonly waypoints: readonly Waypoint[]) {
    if (waypoints.length < 2) throw new RangeError('need ≥ 2 waypoints');
    for (let k = 1; k < waypoints.length; k++) if (!(waypoints[k]!.t > waypoints[k - 1]!.t)) throw new RangeError(`waypoint times must increase (${waypoints[k - 1]!.t} → ${waypoints[k]!.t})`);
  }
  get duration(): number {
    return this.waypoints[this.waypoints.length - 1]!.t;
  }
  /** Ground truth cam_from_world at time `t` seconds. */
  at(t: number): Rt {
    const ws = this.waypoints;
    let roll = 0;
    if (ws.some((w) => w.roll)) {
      let i = 0;
      while (i < ws.length - 1 && ws[i + 1]!.t < t) i++;
      const a = ws[i]!;
      const b = ws[Math.min(ws.length - 1, i + 1)]!;
      const s = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0;
      roll = (a.roll ?? 0) * (1 - s) + (b.roll ?? 0) * s;
    }
    return lookAtCV(interp(ws, t, 'eye'), interp(ws, t, 'target'), roll);
  }
  eye(t: number): Vec3 {
    return interp(this.waypoints, t, 'eye');
  }
}

export interface GaitOptions {
  /** Step frequency, Hz (walking ≈ 1.8–2.0). */
  stepHz?: number;
  /** Vertical bob of the hand-held phone, m (half peak-to-peak). */
  bobM?: number;
  /** Side-to-side sway, m (half peak-to-peak), at half the step frequency. */
  swayM?: number;
  /** Speed (m/s) at which the full gait applies; slower → proportionally less, standing → none. */
  fullSpeed?: number;
}

/**
 * A walk with the motion of a hand-held phone: vertical bob at the step frequency and sideways
 * sway at half of it, both scaled by the walking speed (none while standing). The view
 * direction is kept (the eye and the target move together). The smooth waypoint walks have
 * almost no acceleration, so an accelerometer sees nothing to tie the scale to; real walking
 * gives ±2–4 m/s² at every step.
 */
export class GaitTrajectory extends Trajectory {
  private readonly g: Required<GaitOptions>;
  constructor(waypoints: readonly Waypoint[], o: GaitOptions = {}) {
    super(waypoints);
    this.g = { stepHz: 1.9, bobM: 0.025, swayM: 0.02, fullSpeed: 0.6, ...o };
  }
  /** Offset added to the eye and the target at time t. */
  gaitOffset(t: number): Vec3 {
    const h = 0.05;
    const v = vscale(vsub(super.eye(Math.min(this.duration, t + h)), super.eye(Math.max(0, t - h))), 1 / (2 * h));
    const horiz: Vec3 = [v[0], 0, v[2]];
    const speed = vnorm(horiz);
    if (speed < 1e-6) return [0, 0, 0];
    const k = Math.min(1, speed / this.g.fullSpeed);
    const side = vunit(vcross(horiz, [0, 1, 0]));
    const w = 2 * Math.PI * this.g.stepHz * t;
    const bob = k * this.g.bobM * Math.sin(w);
    const sway = k * this.g.swayM * Math.sin(w / 2);
    return [side[0] * sway, bob, side[2] * sway];
  }
  override at(t: number): Rt {
    const base = super.at(t);
    const d = this.gaitOffset(t);
    // Pure translation of the camera centre: t' = t − R·d.
    const Rd = mvec(base.R, d);
    return { R: base.R, t: [base.t[0] - Rd[0], base.t[1] - Rd[1], base.t[2] - Rd[2]] };
  }
  override eye(t: number): Vec3 {
    const e = super.eye(t);
    const d = this.gaitOffset(t);
    return [e[0] + d[0], e[1] + d[1], e[2] + d[2]];
  }
}
