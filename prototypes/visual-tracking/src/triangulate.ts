/**
 * Two-view triangulation with known metric camera poses. Metric scale comes
 * from the poses (marker-anchored or tracked from marker-anchored landmarks),
 * never from an essential matrix (ADR P0-07 §2).
 */
import { bearing, project, type Intrinsics, type Px } from './camera.ts';
import { cameraCenter, mT, mvec, symEigen, vdot, vsub, vunit, type Rt, type Vec3 } from './geometry.ts';

export interface Triangulated {
  X: Vec3;
  /** Angle between the two viewing rays at the point, degrees. */
  parallaxDeg: number;
  /** Max reprojection error over both views, pixels. */
  reprojPx: number;
  /** Depth in the second view, metres. */
  depth: number;
}

/** Linear (DLT) two-view triangulation; null if behind a camera or degenerate. */
export function triangulate(K: Intrinsics, A: Rt, pa: Px, B: Rt, pb: Px): Triangulated | null {
  const rows: number[][] = [];
  for (const [T, p] of [
    [A, pa],
    [B, pb],
  ] as const) {
    const u = (p.x - K.cx) / K.fx;
    const v = (p.y - K.cy) / K.fy;
    const P = [T.R[0]!, T.R[1]!, T.R[2]!, T.t[0], T.R[3]!, T.R[4]!, T.R[5]!, T.t[1], T.R[6]!, T.R[7]!, T.R[8]!, T.t[2]];
    rows.push([0, 1, 2, 3].map((k) => u * P[8 + k]! - P[k]!));
    rows.push([0, 1, 2, 3].map((k) => v * P[8 + k]! - P[4 + k]!));
  }
  const M = new Float64Array(16);
  for (const r of rows) for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) M[i * 4 + j] = M[i * 4 + j]! + r[i]! * r[j]!;
  const h = symEigen(M, 4).vectors[0]!;
  if (Math.abs(h[3]!) < 1e-12) return null;
  const X: Vec3 = [h[0]! / h[3]!, h[1]! / h[3]!, h[2]! / h[3]!];
  const qa = project(K, A, X, 0.05);
  const qb = project(K, B, X, 0.05);
  if (!qa || !qb) return null;
  const ra = vunit(vsub(X, cameraCenter(A)));
  const rb = vunit(vsub(X, cameraCenter(B)));
  const parallaxDeg = (Math.acos(Math.max(-1, Math.min(1, vdot(ra, rb)))) * 180) / Math.PI;
  const reprojPx = Math.max(Math.hypot(qa.x - pa.x, qa.y - pa.y), Math.hypot(qb.x - pb.x, qb.y - pb.y));
  return { X, parallaxDeg, reprojPx, depth: qb.z };
}

/** Parallax (degrees) between the rays of the same pixel track seen from two poses, without triangulating. */
export function rayParallaxDeg(K: Intrinsics, A: Rt, pa: Px, B: Rt, pb: Px): number {
  const ra = mvec(mT(A.R), bearing(K, pa));
  const rb = mvec(mT(B.R), bearing(K, pb));
  return (Math.acos(Math.max(-1, Math.min(1, vdot(ra, rb)))) * 180) / Math.PI;
}
