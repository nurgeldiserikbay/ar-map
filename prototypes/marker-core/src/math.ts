/**
 * Minimal rigid-transform math for the P0-02 prototype.
 *
 * EXPERIMENTAL CONVENTIONS (isolated here until P0-01 is approved by review):
 *  - Units: metres, radians internally (degrees only in UI/records).
 *  - All frames are right-handed with +Y up (gravity-aligned), as WebXR
 *    `local-floor` and three.js. This is NOT ENU (ENU is +Z up). Conversion to
 *    ENU/geo frames is out of scope for a single unreferenced room.
 *  - Quaternions are [x, y, z, w] (same order as WebXR DOMPointReadOnly and
 *    docs/anchor-format.md), unit length, Hamilton product, active rotation:
 *    v' = q v q*.
 *  - A Pose {t, q} maps child coordinates into parent coordinates:
 *    p_parent = q · p_child + t. Naming: `sessionFromRoom` maps room → session.
 *
 * Room frame (method "reference-points-2pt"):
 *  - origin = floor mark R1 (as hit-tested on the floor);
 *  - +X = horizontal projection of the direction R1 → R2;
 *  - +Y = up (gravity from the platform tracker);
 *  - +Z = X × Y.
 */

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

export interface Pose {
  t: Vec3;
  q: Quat;
}

export const IDENTITY: Pose = { t: [0, 0, 0], q: [0, 0, 0, 1] };

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const norm = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const horizontalNorm = (a: Vec3): number => Math.hypot(a[0], a[2]);

export function qNormalize(q: Quat): Quat {
  const n = Math.hypot(q[0], q[1], q[2], q[3]);
  if (!(n > 1e-12)) throw new RangeError('zero quaternion');
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}

export function qMul(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export const qConj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];

export function qRotate(q: Quat, v: Vec3): Vec3 {
  // v' = v + 2w(u×v) + 2u×(u×v), u = (x, y, z)
  const u: Vec3 = [q[0], q[1], q[2]];
  const w = q[3];
  const uv = cross(u, v);
  const uuv = cross(u, uv);
  return [v[0] + 2 * (w * uv[0] + uuv[0]), v[1] + 2 * (w * uv[1] + uuv[1]), v[2] + 2 * (w * uv[2] + uuv[2])];
}

/** Rotation by `angle` radians about +Y (counter-clockwise looking down from +Y). */
export function qFromYaw(angle: number): Quat {
  return [0, Math.sin(angle / 2), 0, Math.cos(angle / 2)];
}

/**
 * Yaw (rotation about +Y) of a quaternion, radians in (-π, π].
 * Defined as the heading of the rotated +X axis projected onto the XZ plane.
 */
export function yawOf(q: Quat): number {
  const x = qRotate(q, [1, 0, 0]);
  return Math.atan2(-x[2], x[0]);
}

/** Smallest signed difference a − b of two angles, radians in (-π, π]. */
export function angleDiff(a: number, b: number): number {
  let d = (a - b) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d <= -Math.PI) d += 2 * Math.PI;
  return d;
}

export function apply(p: Pose, v: Vec3): Vec3 {
  return add(qRotate(p.q, v), p.t);
}

/** (a ∘ b): first b, then a. If a = parentFromMid and b = midFromChild, result = parentFromChild. */
export function compose(a: Pose, b: Pose): Pose {
  return { t: apply(a, b.t), q: qNormalize(qMul(a.q, b.q)) };
}

export function invert(p: Pose): Pose {
  const qi = qConj(p.q);
  return { t: scale(qRotate(qi, p.t), -1), q: qi };
}

export const MIN_BASELINE_M = 0.5;
export const MAX_HEIGHT_DIFF_M = 0.1;

export class FrameError extends Error {
  constructor(
    readonly code: 'baseline-too-short' | 'marks-not-level' | 'marker-not-flat',
    message: string,
  ) {
    super(message);
    this.name = 'FrameError';
  }
}

/**
 * Build the room frame from two floor marks given in session coordinates.
 * Returns sessionFromRoom. Throws FrameError for degenerate input:
 *  - horizontal distance R1–R2 below MIN_BASELINE_M (yaw would be too noisy);
 *  - height difference above MAX_HEIGHT_DIFF_M (marks are not both on the floor).
 */
export function frameFromTwoFloorPoints(r1: Vec3, r2: Vec3): Pose {
  const d = sub(r2, r1);
  const baseline = horizontalNorm(d);
  if (baseline < MIN_BASELINE_M) {
    throw new FrameError('baseline-too-short', `R1–R2 is ${baseline.toFixed(2)} m, need ≥ ${MIN_BASELINE_M} m`);
  }
  if (Math.abs(d[1]) > MAX_HEIGHT_DIFF_M) {
    throw new FrameError('marks-not-level', `R1 and R2 differ in height by ${Math.abs(d[1]).toFixed(2)} m`);
  }
  // Rotation about +Y that maps room +X to the horizontal direction (dx, 0, dz):
  // R_y(θ)·(1,0,0) = (cos θ, 0, −sin θ)  ⇒  θ = atan2(−dz, dx).
  const theta = Math.atan2(-d[2], d[0]);
  return { t: [r1[0], r1[1], r1[2]], q: qFromYaw(theta) };
}

/**
 * First-order prediction of the horizontal RMS error that frame re-registration
 * adds to a point at room coordinates (x, z), when each mark is aimed at with
 * isotropic horizontal noise `sigmaTap` per axis (n1 at R1, n2 at R2) and the
 * marks are `baseline` = L metres apart along room +X.
 *
 * Origin error is n1; yaw error is δθ ≈ −(n2z − n1z)/L. Rotating (x, z) by δθ
 * adds (δθ·z, −δθ·x). Because n1 enters both terms, they are correlated:
 *
 *   e_x = n1x + (z/L)·n1z − (z/L)·n2z
 *   e_z = (1 − x/L)·n1z + (x/L)·n2z
 *   E|e|² = σ² · [1 + 2z²/L² + (1 − x/L)² + x²/L²]
 *
 * Points between the marks (0 ≤ x ≤ L, z ≈ 0) are best constrained; error
 * grows linearly with distance perpendicular to the baseline. Does not include
 * tracker drift or the error of the anchor-creation tap. Verified against a
 * Monte Carlo simulation in test/math.test.ts. Used to sanity-check measured
 * results and to choose mark placement (long baseline, targets near it).
 */
export function predictedReRegistrationRms(sigmaTap: number, baseline: number, x: number, z: number): number {
  const L = baseline;
  return sigmaTap * Math.sqrt(1 + (2 * z * z) / (L * L) + (1 - x / L) ** 2 + (x * x) / (L * L));
}

export function poseIsFinite(p: Pose): boolean {
  return [...p.t, ...p.q].every(Number.isFinite);
}

/** Row-major 3×3 rotation matrix → unit quaternion [x, y, z, w] (Shepperd's method). */
export function quatFromMatrix(m: readonly number[]): Quat {
  const [m00, m01, m02, m10, m11, m12, m20, m21, m22] = m as [number, number, number, number, number, number, number, number, number];
  const tr = m00 + m11 + m22;
  let q: Quat;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    q = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s];
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s];
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s];
  }
  return qNormalize(q);
}

/**
 * Gravity-aligned frame with the given origin and heading: +X = horizontal
 * projection of `heading`, +Y up. Same construction as the two-point frame.
 */
export function frameFromOriginAndHeading(origin: Vec3, heading: Vec3): Pose {
  if (horizontalNorm(heading) < 1e-6) throw new FrameError('marker-not-flat', 'heading is vertical');
  return { t: [origin[0], origin[1], origin[2]], q: qFromYaw(Math.atan2(-heading[2], heading[0])) };
}
