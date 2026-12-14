/**
 * Plane-rectified descriptors: a landmark that lies on a locally flat surface
 * (wall, facade, floor, paving) gets, besides its ordinary rotated BRIEF, a
 * descriptor sampled on the surface itself, in metric units and with a fixed
 * in-plane orientation (horizontal axis of the surface, or world X on a floor).
 * Seen later from another side or angle, the same pattern is projected
 * through the predicted pose and sampled again: the bits agree where the
 * ordinary descriptor, measured in image pixels, does not (opposite direction
 * on a street, 45° to a wall, twice the distance).
 *
 * The surface normal comes from neighbouring map points (PCA); points without
 * a clear plane keep only the ordinary descriptor.
 */
import type { Intrinsics } from './camera.ts';
import { symEigen, vnorm, type Rt, type Vec3 } from './geometry.ts';

export interface PlaneFrame {
  /** In-plane axes (unit), u horizontal where possible; normal = u × v. */
  u: Vec3;
  v: Vec3;
  n: Vec3;
  /** Metres per pattern unit. */
  s: number;
}

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => {
  const n = vnorm(a);
  return [a[0] / n, a[1] / n, a[2] / n];
};

/**
 * Normal of the surface around X from map points within `radiusM`: smallest
 * principal axis, accepted when the points are clearly planar (λmin below
 * `flatness` × λmid) and spread in two directions. Null otherwise.
 */
export function surfaceNormal(X: Vec3, points: Iterable<Vec3> | Float64Array, radiusM: number, minPoints = 8, flatness = 0.08): Vec3 | null {
  const r2 = radiusM * radiusM;
  const near: Vec3[] = [];
  if (points instanceof Float64Array) {
    // Packed xyz (fast path for the tracker's per-frame snapshot).
    for (let i = 0; i + 2 < points.length; i += 3) {
      const dx = points[i]! - X[0], dy = points[i + 1]! - X[1], dz = points[i + 2]! - X[2];
      if (dx * dx + dy * dy + dz * dz <= r2) near.push([points[i]!, points[i + 1]!, points[i + 2]!]);
    }
  } else {
    for (const p of points) {
      const dx = p[0] - X[0], dy = p[1] - X[1], dz = p[2] - X[2];
      if (dx * dx + dy * dy + dz * dz <= r2) near.push(p);
    }
  }
  if (near.length < minPoints) return null;
  let cx = 0, cy = 0, cz = 0;
  for (const p of near) {
    cx += p[0];
    cy += p[1];
    cz += p[2];
  }
  cx /= near.length;
  cy /= near.length;
  cz /= near.length;
  const C = new Float64Array(9);
  for (const p of near) {
    const d = [p[0] - cx, p[1] - cy, p[2] - cz];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i * 3 + j] = C[i * 3 + j]! + d[i]! * d[j]!;
  }
  const e = symEigen(C, 3); // ascending
  const [l0, l1] = [e.values[0]!, e.values[1]!];
  if (!(l1 > 0) || l0 > flatness * l1) return null;
  // The point itself must lie on that plane too.
  const n = unit(e.vectors[0]! as unknown as Vec3);
  const off = Math.abs(n[0] * (X[0] - cx) + n[1] * (X[1] - cy) + n[2] * (X[2] - cz));
  if (off > 0.15 * radiusM) return null;
  return n;
}

/** In-plane axes: u horizontal (up × n) on walls, world +X projected on floors and ceilings. */
export function planeFrame(n: Vec3, s: number): PlaneFrame {
  const up: Vec3 = [0, 1, 0];
  let u = cross(up, n);
  if (vnorm(u) < 0.3) u = cross(n, [0, 0, 1]); // near-horizontal surface: world X direction in the plane
  u = unit(u);
  const v = unit(cross(n, u));
  return { u, v, n, s };
}

/**
 * Local affine of plane → image at X for camera cam_from_world T: pattern
 * offset (a, b) ↦ pixel offset. Null when the surface is seen too obliquely
 * (|cos| between its normal and the viewing ray below `minCos`) or behind.
 */
export function planeAffine(K: Intrinsics, T: Rt, X: Vec3, f: PlaneFrame, minCos = 0.25): number[] | null {
  const R = T.R;
  const Xc: Vec3 = [
    R[0]! * X[0] + R[1]! * X[1] + R[2]! * X[2] + T.t[0],
    R[3]! * X[0] + R[4]! * X[1] + R[5]! * X[2] + T.t[1],
    R[6]! * X[0] + R[7]! * X[1] + R[8]! * X[2] + T.t[2],
  ];
  const z = Xc[2];
  if (!(z > 0.05)) return null;
  const nc: Vec3 = [R[0]! * f.n[0] + R[1]! * f.n[1] + R[2]! * f.n[2], R[3]! * f.n[0] + R[4]! * f.n[1] + R[5]! * f.n[2], R[6]! * f.n[0] + R[7]! * f.n[1] + R[8]! * f.n[2]];
  const ray = unit(Xc);
  if (Math.abs(nc[0] * ray[0] + nc[1] * ray[1] + nc[2] * ray[2]) < minCos) return null;
  const rot = (w: Vec3): Vec3 => [
    (R[0]! * w[0] + R[1]! * w[1] + R[2]! * w[2]) * f.s,
    (R[3]! * w[0] + R[4]! * w[1] + R[5]! * w[2]) * f.s,
    (R[6]! * w[0] + R[7]! * w[1] + R[8]! * w[2]) * f.s,
  ];
  const ru = rot(f.u);
  const rv = rot(f.v);
  const jx = (w: Vec3) => (K.fx / z) * (w[0] - (Xc[0] / z) * w[2]);
  const jy = (w: Vec3) => (K.fy / z) * (w[1] - (Xc[1] / z) * w[2]);
  return [jx(ru), jx(rv), jy(ru), jy(rv)];
}
