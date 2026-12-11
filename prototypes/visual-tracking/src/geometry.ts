/**
 * Small dense linear algebra and rigid-body geometry for the tracker.
 * Dependency-free on purpose: every routine here has a direct C++ counterpart
 * for the future portable core (ADR adr-core-and-tracking.md), and is covered
 * by test/geometry.test.ts.
 *
 * Conventions (spatial-frames-v1):
 *  - Map frame M: right-handed, metres, +Y up when the marker lies on the floor
 *    (see marker.ts for how it is attached to the printed marker).
 *  - Camera "CV" frame: +X right, +Y down, +Z forward (pinhole, pixels).
 *    Graphics camera (+X right, +Y up, −Z forward) = CV · diag(1, −1, −1).
 *  - Rt is cam_from_world: x_cam = R · x_world + t, R row-major 3×3.
 *  - Pose (public output) is {t, q} parent_from_child, q = [x, y, z, w].
 */
import { quatFromMatrix, type Pose, type Quat, type Vec3 } from '../../marker-core/src/math.ts';

export type { Pose, Quat, Vec3 };
export type Mat3 = number[];

export interface Rt {
  R: Mat3;
  t: Vec3;
}

export const I3: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export const vadd = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const vsub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const vscale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const vdot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const vcross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const vnorm = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const vunit = (a: Vec3): Vec3 => vscale(a, 1 / vnorm(a));

export function mmul(A: Mat3, B: Mat3): Mat3 {
  const C = new Array<number>(9);
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++) C[r * 3 + c] = A[r * 3]! * B[c]! + A[r * 3 + 1]! * B[3 + c]! + A[r * 3 + 2]! * B[6 + c]!;
  return C;
}

export const mvec = (A: Mat3, v: Vec3): Vec3 => [
  A[0]! * v[0] + A[1]! * v[1] + A[2]! * v[2],
  A[3]! * v[0] + A[4]! * v[1] + A[5]! * v[2],
  A[6]! * v[0] + A[7]! * v[1] + A[8]! * v[2],
];

export const mT = (A: Mat3): Mat3 => [A[0]!, A[3]!, A[6]!, A[1]!, A[4]!, A[7]!, A[2]!, A[5]!, A[8]!];

export const mdet = (A: Mat3): number =>
  A[0]! * (A[4]! * A[8]! - A[5]! * A[7]!) - A[1]! * (A[3]! * A[8]! - A[5]! * A[6]!) + A[2]! * (A[3]! * A[7]! - A[4]! * A[6]!);

/** Rodrigues: rotation matrix of the rotation vector w (axis · angle). */
export function expSO3(w: Vec3): Mat3 {
  const th = vnorm(w);
  if (th < 1e-10) {
    // First order; renormalised below by callers that accumulate.
    return [1, -w[2], w[1], w[2], 1, -w[0], -w[1], w[0], 1];
  }
  const k = vscale(w, 1 / th);
  const c = Math.cos(th);
  const s = Math.sin(th);
  const v = 1 - c;
  const [x, y, z] = k;
  return [
    c + x * x * v, x * y * v - z * s, x * z * v + y * s,
    y * x * v + z * s, c + y * y * v, y * z * v - x * s,
    z * x * v - y * s, z * y * v + x * s, c + z * z * v,
  ];
}

/** Rotation vector of a rotation matrix (inverse of expSO3), robust near 0 and π. */
export function logSO3(R: Mat3): Vec3 {
  const cos = Math.max(-1, Math.min(1, (R[0]! + R[4]! + R[8]! - 1) / 2));
  const th = Math.acos(cos);
  if (th < 1e-7) return [(R[7]! - R[5]!) / 2, (R[2]! - R[6]!) / 2, (R[3]! - R[1]!) / 2];
  if (Math.PI - th < 1e-4) {
    // Near π: axis from the diagonal.
    const xx = Math.sqrt(Math.max(0, (R[0]! + 1) / 2));
    const yy = Math.sqrt(Math.max(0, (R[4]! + 1) / 2));
    const zz = Math.sqrt(Math.max(0, (R[8]! + 1) / 2));
    let axis: Vec3;
    if (xx >= yy && xx >= zz) axis = [xx, (R[1]! + R[3]!) / (4 * xx), (R[2]! + R[6]!) / (4 * xx)];
    else if (yy >= zz) axis = [(R[1]! + R[3]!) / (4 * yy), yy, (R[5]! + R[7]!) / (4 * yy)];
    else axis = [(R[2]! + R[6]!) / (4 * zz), (R[5]! + R[7]!) / (4 * zz), zz];
    return vscale(vunit(axis), th);
  }
  const k = th / (2 * Math.sin(th));
  return [(R[7]! - R[5]!) * k, (R[2]! - R[6]!) * k, (R[3]! - R[1]!) * k];
}

/** Angle of a rotation matrix, radians. */
export const rotAngle = (R: Mat3): number => Math.acos(Math.max(-1, Math.min(1, (R[0]! + R[4]! + R[8]! - 1) / 2)));

/** Re-orthonormalise a nearly orthonormal matrix (Gram–Schmidt on rows). */
export function orthonormalize(R: Mat3): Mat3 {
  const r0 = vunit([R[0]!, R[1]!, R[2]!]);
  let r1: Vec3 = [R[3]!, R[4]!, R[5]!];
  r1 = vunit(vsub(r1, vscale(r0, vdot(r0, r1))));
  const r2 = vcross(r0, r1);
  return [...r0, ...r1, ...r2];
}

export const rtApply = (T: Rt, x: Vec3): Vec3 => vadd(mvec(T.R, x), T.t);
export const rtCompose = (A: Rt, B: Rt): Rt => ({ R: mmul(A.R, B.R), t: vadd(mvec(A.R, B.t), A.t) });
export function rtInverse(T: Rt): Rt {
  const Rt_ = mT(T.R);
  return { R: Rt_, t: vscale(mvec(Rt_, T.t), -1) };
}
export const rtCopy = (T: Rt): Rt => ({ R: [...T.R], t: [...T.t] as Vec3 });
export const rtIdentity = (): Rt => ({ R: [...I3], t: [0, 0, 0] });

/** Camera centre in world coordinates of a cam_from_world transform. */
export const cameraCenter = (T: Rt): Vec3 => vscale(mvec(mT(T.R), T.t), -1);

/** Translation (m) and rotation (rad) difference of two cam_from_world transforms, measured on camera centres. */
export function rtDistance(A: Rt, B: Rt): { dt: number; dr: number } {
  return { dt: vnorm(vsub(cameraCenter(A), cameraCenter(B))), dr: rotAngle(mmul(A.R, mT(B.R))) };
}

export function matFromQuat(q: Quat): Mat3 {
  const [x, y, z, w] = q;
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ];
}

export const poseFromRt = (T: Rt): Pose => ({ t: [...T.t] as Vec3, q: quatFromMatrix(T.R) });
export const rtFromPose = (p: Pose): Rt => ({ R: matFromQuat(p.q), t: [...p.t] as Vec3 });

/** CV camera ↔ graphics camera basis, diag(1, −1, −1) (its own inverse). */
const C_GL: Mat3 = [1, 0, 0, 0, -1, 0, 0, 0, -1];

/** Public pose map_from_cameraGL (graphics camera axes) of an internal cam_from_world (CV) transform. */
export function mapFromCameraGL(camFromWorld: Rt): Pose {
  const w = rtInverse(camFromWorld);
  return poseFromRt({ R: mmul(w.R, C_GL), t: w.t });
}

/** Inverse of mapFromCameraGL. */
export function camFromWorldOfGL(p: Pose): Rt {
  const w = rtFromPose(p);
  return rtInverse({ R: mmul(w.R, C_GL), t: w.t });
}

/**
 * Interpolate between two transforms: s = 0 → A, s = 1 → B (geodesic on the
 * rotation, linear on the camera centre).
 */
export function rtInterpolate(A: Rt, B: Rt, s: number): Rt {
  const dR = mmul(B.R, mT(A.R));
  const R = orthonormalize(mmul(expSO3(vscale(logSO3(dR), s)), A.R));
  const c = vadd(vscale(cameraCenter(A), 1 - s), vscale(cameraCenter(B), s));
  return { R, t: vscale(mvec(R, c), -1) };
}

/**
 * Constant-velocity prediction: extrapolate the motion prev → last by the
 * ratio `alpha` = dt_next / dt_last (cam_from_world transforms).
 */
export function rtExtrapolate(prev: Rt, last: Rt, alpha: number): Rt {
  const dR = mmul(last.R, mT(prev.R));
  const dt = vsub(last.t, mvec(dR, prev.t));
  const Rs = expSO3(vscale(logSO3(dR), alpha));
  return { R: orthonormalize(mmul(Rs, last.R)), t: vadd(mvec(Rs, last.t), vscale(dt, alpha)) };
}

// ---------------------------------------------------------------- dense solvers

/** Solve A x = b for symmetric positive definite A (n×n row-major) by Cholesky. Returns null if not PD. */
export function solveSPD(A: ArrayLike<number>, b: ArrayLike<number>, n: number): Float64Array | null {
  const L = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = A[i * n + j]!;
      for (let k = 0; k < j; k++) s -= L[i * n + k]! * L[j * n + k]!;
      if (i === j) {
        if (!(s > 0)) return null;
        L[i * n + i] = Math.sqrt(s);
      } else L[i * n + j] = s / L[j * n + j]!;
    }
  }
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = b[i]!;
    for (let k = 0; k < i; k++) s -= L[i * n + k]! * y[k]!;
    y[i] = s / L[i * n + i]!;
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i]!;
    for (let k = i + 1; k < n; k++) s -= L[k * n + i]! * x[k]!;
    x[i] = s / L[i * n + i]!;
  }
  return x;
}

/**
 * Eigen-decomposition of a symmetric n×n matrix by cyclic Jacobi rotations.
 * Returns eigenvalues ascending and the matching eigenvectors as rows.
 */
export function symEigen(Ain: ArrayLike<number>, n: number): { values: number[]; vectors: number[][] } {
  const A = Float64Array.from(Ain as ArrayLike<number>);
  const V = new Float64Array(n * n);
  for (let i = 0; i < n; i++) V[i * n + i] = 1;
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += A[p * n + q]! ** 2;
    if (off < 1e-30) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = A[p * n + q]!;
        if (Math.abs(apq) < 1e-300) continue;
        const app = A[p * n + p]!;
        const aqq = A[q * n + q]!;
        const theta = (aqq - app) / (2 * apq);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = A[k * n + p]!;
          const akq = A[k * n + q]!;
          A[k * n + p] = c * akp - s * akq;
          A[k * n + q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = A[p * n + k]!;
          const aqk = A[q * n + k]!;
          A[p * n + k] = c * apk - s * aqk;
          A[q * n + k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = V[k * n + p]!;
          const vkq = V[k * n + q]!;
          V[k * n + p] = c * vkp - s * vkq;
          V[k * n + q] = s * vkp + c * vkq;
        }
      }
    }
  }
  const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => A[a * n + a]! - A[b * n + b]!);
  return {
    values: idx.map((i) => A[i * n + i]!),
    vectors: idx.map((i) => Array.from({ length: n }, (_, k) => V[k * n + i]!)),
  };
}

/**
 * Rigid transform (R, t) minimising Σ|R a_i + t − b_i|² (Horn's quaternion
 * method). Needs ≥ 3 non-collinear points. Returns b_from_a.
 */
export function absoluteOrientation(a: readonly Vec3[], b: readonly Vec3[]): Rt {
  const n = a.length;
  let ca: Vec3 = [0, 0, 0];
  let cb: Vec3 = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    ca = vadd(ca, a[i]!);
    cb = vadd(cb, b[i]!);
  }
  ca = vscale(ca, 1 / n);
  cb = vscale(cb, 1 / n);
  let Sxx = 0, Sxy = 0, Sxz = 0, Syx = 0, Syy = 0, Syz = 0, Szx = 0, Szy = 0, Szz = 0;
  for (let i = 0; i < n; i++) {
    const p = vsub(a[i]!, ca);
    const q = vsub(b[i]!, cb);
    Sxx += p[0] * q[0]; Sxy += p[0] * q[1]; Sxz += p[0] * q[2];
    Syx += p[1] * q[0]; Syy += p[1] * q[1]; Syz += p[1] * q[2];
    Szx += p[2] * q[0]; Szy += p[2] * q[1]; Szz += p[2] * q[2];
  }
  const N = [
    Sxx + Syy + Szz, Syz - Szy, Szx - Sxz, Sxy - Syx,
    Syz - Szy, Sxx - Syy - Szz, Sxy + Syx, Szx + Sxz,
    Szx - Sxz, Sxy + Syx, -Sxx + Syy - Szz, Syz + Szy,
    Sxy - Syx, Szx + Sxz, Syz + Szy, -Sxx - Syy + Szz,
  ];
  const e = symEigen(N, 4);
  const v = e.vectors[3]!; // largest eigenvalue: quaternion [w, x, y, z]
  const R = matFromQuat([v[1]!, v[2]!, v[3]!, v[0]!]);
  return { R, t: vsub(cb, mvec(R, ca)) };
}
