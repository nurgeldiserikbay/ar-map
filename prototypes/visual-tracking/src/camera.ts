/**
 * Pinhole camera without lens distortion (phone video streams are already
 * undistorted by the ISP in the common case; not verified per device).
 * Intrinsics type is shared with marker-core.
 */
import type { Intrinsics } from '../../marker-core/src/pose.ts';
import { rtApply, vunit, type Rt, type Vec3 } from './geometry.ts';

export type { Intrinsics };

export interface Px {
  x: number;
  y: number;
}

/** Project a world point; returns null behind (or too close to) the camera. */
export function project(K: Intrinsics, camFromWorld: Rt, X: Vec3, minDepth = 1e-3): (Px & { z: number }) | null {
  const c = rtApply(camFromWorld, X);
  if (c[2] < minDepth) return null;
  return { x: (K.fx * c[0]) / c[2] + K.cx, y: (K.fy * c[1]) / c[2] + K.cy, z: c[2] };
}

/** Unit bearing vector in the CV camera frame of a pixel. */
export const bearing = (K: Intrinsics, p: Px): Vec3 => vunit([(p.x - K.cx) / K.fx, (p.y - K.cy) / K.fy, 1]);

/**
 * Intrinsics of the same camera at a different image size. Pixel centres are
 * at integer coordinates, so a pixel edge sits at −0.5: x' = (x + 0.5)·s − 0.5.
 */
export function scaleIntrinsics(K: Intrinsics, width: number, height: number): Intrinsics {
  const sx = width / K.width;
  const sy = height / K.height;
  return { fx: K.fx * sx, fy: K.fy * sy, cx: (K.cx + 0.5) * sx - 0.5, cy: (K.cy + 0.5) * sy - 0.5, width, height };
}

/** Pixel coordinates in an image scaled by s (same convention as scaleIntrinsics). */
export const scalePx = (p: Px, s: number): Px => ({ x: (p.x + 0.5) * s - 0.5, y: (p.y + 0.5) * s - 0.5 });

export const inImage = (K: Intrinsics, p: Px, border = 0) => p.x >= border && p.y >= border && p.x < K.width - border && p.y < K.height - border;
