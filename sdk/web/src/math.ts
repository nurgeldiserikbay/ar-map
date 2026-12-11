/** Small vector/quaternion helpers shared by the adapter (no engine dependency). */
export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];
/** Rigid transform p_parent = R(q) p_child + t (spatial-frames-v1). */
export type RigidPose = { t: Vec3; q: Quat };

export function qRotate(q: Quat, v: Vec3): Vec3 {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}

export function qMul(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
}

export const finite = (xs: readonly number[]): boolean => xs.every(Number.isFinite);

/** Rejects non-finite values and non-unit quaternions (tolerance 1e-6, spatial-frames-v1). */
export function isRigid(p: RigidPose, tol = 1e-6): boolean {
  if (!p || p.t?.length !== 3 || p.q?.length !== 4 || !finite(p.t) || !finite(p.q)) return false;
  return Math.abs(Math.hypot(...p.q) - 1) <= tol;
}

/** Angle in (-π, π]. */
export function normalizeAngle(a: number): number {
  a %= 2 * Math.PI;
  if (a <= -Math.PI) a += 2 * Math.PI;
  else if (a > Math.PI) a -= 2 * Math.PI;
  return a;
}

export const IDENTITY_POSE: RigidPose = { t: [0, 0, 0], q: [0, 0, 0, 1] };

/** a ∘ b: T_x_from_z = T_x_from_y ∘ T_y_from_z. */
export function composePose(a: RigidPose, b: RigidPose): RigidPose {
  const r = qRotate(a.q, b.t);
  return { t: [a.t[0] + r[0], a.t[1] + r[1], a.t[2] + r[2]], q: qMul(a.q, b.q) };
}

/** T_y_from_x of T_x_from_y. */
export function invertPose(p: RigidPose): RigidPose {
  const qi: Quat = [-p.q[0], -p.q[1], -p.q[2], p.q[3]];
  const t = qRotate(qi, p.t);
  return { t: [-t[0], -t[1], -t[2]], q: qi };
}
