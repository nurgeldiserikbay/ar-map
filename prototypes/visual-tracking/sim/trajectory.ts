/**
 * Ground-truth camera trajectories for SYNTHETIC tests and the bench.
 * A trajectory is a list of waypoints (time, eye position, look-at target);
 * between waypoints position and target are interpolated with a smooth
 * (Catmull–Rom) curve so velocities are continuous, like a hand-held phone.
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

const cr = (p0: number, p1: number, p2: number, p3: number, s: number) =>
  0.5 * (2 * p1 + (-p0 + p2) * s + (2 * p0 - 5 * p1 + 4 * p2 - p3) * s * s + (-p0 + 3 * p1 - 3 * p2 + p3) * s * s * s);

function interp(ws: readonly Waypoint[], t: number, key: 'eye' | 'target'): Vec3 {
  if (t <= ws[0]!.t) return ws[0]![key];
  const last = ws[ws.length - 1]!;
  if (t >= last.t) return last[key];
  let i = 0;
  while (ws[i + 1]!.t < t) i++;
  const a = ws[Math.max(0, i - 1)]!;
  const b = ws[i]!;
  const c = ws[i + 1]!;
  const d = ws[Math.min(ws.length - 1, i + 2)]!;
  // Ease within the segment so the camera stops smoothly at duplicated waypoints.
  const s = (t - b.t) / (c.t - b.t);
  return [0, 1, 2].map((k) => cr(a[key][k]!, b[key][k]!, c[key][k]!, d[key][k]!, s)) as Vec3;
}

export class Trajectory {
  constructor(readonly waypoints: readonly Waypoint[]) {
    if (waypoints.length < 2) throw new RangeError('need ≥ 2 waypoints');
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
