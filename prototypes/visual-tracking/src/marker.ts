/**
 * The printed marker defines the metric map frame M and the scale:
 *  - origin at the marker centre;
 *  - +X = the marker's +X (to the right on the printed page);
 *  - +Y = the marker's normal (out of the paper) = up for a marker on the floor;
 *  - +Z = X × Y = towards the bottom edge of the page.
 * So M is right-handed and Y-up when the marker lies flat on the floor
 * (spatial-frames-v1 "marker-gravity frame"). On a wall Y is horizontal: the
 * frame is still metric and consistent, just not gravity-aligned. Gravity
 * alignment from the accelerometer is a later step (see docs).
 *
 * Marker pose: homography (marker-core) as the initial guess, then
 * Gauss–Newton on the 4 corners in this package's PnP. A single small marker
 * has a two-fold tilt ambiguity near fronto-parallel views; the tracker
 * resolves it with landmarks once the map exists, and rejects detections with
 * a high reprojection error.
 */
import { markerPoseFromCorners } from '../../marker-core/src/pose.ts';
import type { Intrinsics, Px } from './camera.ts';
import { sample, type Gray } from './image.ts';
import { mmul, rtCompose, rtFromPose, type Rt, type Vec3 } from './geometry.ts';
import { refinePose, type Corr, type RefineResult } from './pnp.ts';

/** Corners in the map frame, detector order (TL, TR, BR, BL of the printed marker). */
export function markerCornersInMap(sizeM: number): Vec3[] {
  const h = sizeM / 2;
  return [
    [-h, 0, -h],
    [h, 0, -h],
    [h, 0, h],
    [-h, 0, h],
  ];
}

/** marker_from_map rotation: marker (x, y, z) = (X, −Z, Y). */
const MARKER_FROM_MAP: Rt = { R: [1, 0, 0, 0, 0, -1, 0, 1, 0], t: [0, 0, 0] };
/** CV camera from WebXR-style view (x right, y up, −z forward): diag(1, −1, −1). */
const CV_FROM_VIEW = [1, 0, 0, 0, -1, 0, 0, 0, -1];

export interface MarkerPose {
  /** cam_from_map (CV axes). */
  T: Rt;
  rmsPx: number;
  /** Mean side length, pixels. */
  sidePx: number;
  corrs: Corr[];
  refine: RefineResult;
}

export const meanSidePx = (c: readonly Px[]) => {
  let s = 0;
  for (let i = 0; i < 4; i++) s += Math.hypot(c[(i + 1) % 4]!.x - c[i]!.x, c[(i + 1) % 4]!.y - c[i]!.y) / 4;
  return s;
};

export function markerCorrs(corners: readonly Px[], sizeM: number, weight = 1): Corr[] {
  return markerCornersInMap(sizeM).map((X, i) => ({ X, p: corners[i]!, w: weight }));
}

/** Metric camera pose from the four marker corners; null when degenerate. */
export function markerPose(K: Intrinsics, corners: readonly Px[], sizeM: number): MarkerPose | null {
  let viewFromMarker;
  try {
    viewFromMarker = markerPoseFromCorners(K, corners, sizeM).cameraFromMarker;
  } catch {
    return null;
  }
  const v = rtFromPose(viewFromMarker);
  const camFromMarker: Rt = { R: mmul(CV_FROM_VIEW, v.R), t: [v.t[0], -v.t[1], -v.t[2]] };
  const init = rtCompose(camFromMarker, MARKER_FROM_MAP);
  if (!init.R.every(Number.isFinite) || !init.t.every(Number.isFinite)) return null;
  const corrs = markerCorrs(corners, sizeM);
  const refine = refinePose(K, corrs, init, { inlierPx: 4, huberPx: 100, iterations: 15 });
  if (refine.nInliers < 4) return null;
  return { T: refine.T, rmsPx: refine.rmsPx, sidePx: meanSidePx(corners), corrs, refine };
}

/**
 * Sub-pixel marker corners. js-aruco2 returns integer corners (±0.5 px), which
 * at 30–60 px marker sides is a 1–3 % range error. Refine: along each side,
 * find the black→white edge across the side (parabolic peak of the intensity
 * derivative), fit a line (total least squares), intersect adjacent lines.
 * Returns null when the edges are not found (blur, occlusion): the caller
 * then keeps the integer corners or drops the detection.
 */
export function refineMarkerCorners(g: Gray, corners: readonly Px[]): Px[] | null {
  const side = meanSidePx(corners);
  const module = side / 8; // 6×6 code + 1-module black border on each side (ARUCO_MIP_36h12)
  const reach = Math.max(1, Math.min(4, 0.45 * module));
  const lines: { c: [number, number]; d: [number, number] }[] = [];
  for (let k = 0; k < 4; k++) {
    const p0 = corners[k]!;
    const p1 = corners[(k + 1) % 4]!;
    const len = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    if (len < 8) return null;
    const dx = (p1.x - p0.x) / len;
    const dy = (p1.y - p0.y) / len;
    const nx = -dy;
    const ny = dx;
    const pts: [number, number][] = [];
    const nS = Math.min(40, Math.max(6, Math.floor(len * 0.7)));
    for (let i = 0; i < nS; i++) {
      const s = 0.15 + (0.7 * i) / (nS - 1);
      const qx = p0.x + s * (p1.x - p0.x);
      const qy = p0.y + s * (p1.y - p0.y);
      let best = 0;
      let bk = 0;
      const prof: number[] = [];
      const step = 0.5;
      const m = Math.ceil((reach + 1) / step);
      for (let j = -m; j <= m; j++) {
        const x = qx + j * step * nx;
        const y = qy + j * step * ny;
        if (x < 1 || y < 1 || x > g.w - 2 || y > g.h - 2) return null;
        prof.push(sample(g, x, y));
      }
      for (let j = 1; j < prof.length - 1; j++) {
        const off = (j - m) * step;
        if (Math.abs(off) > reach) continue;
        const dv = Math.abs(prof[j + 1]! - prof[j - 1]!);
        if (dv > best) {
          best = dv;
          bk = j;
        }
      }
      if (bk <= 1 || bk >= prof.length - 2 || best < 20) continue;
      const a = Math.abs(prof[bk]! - prof[bk - 2]!);
      const c = Math.abs(prof[bk + 2]! - prof[bk]!);
      const den = a - 2 * best + c;
      const delta = Math.abs(den) > 1e-9 ? (0.5 * (a - c)) / den : 0;
      const off = (bk - m + Math.max(-0.5, Math.min(0.5, delta))) * step;
      pts.push([qx + off * nx, qy + off * ny]);
    }
    if (pts.length < 4) return null;
    let mx = 0;
    let my = 0;
    for (const [x, y] of pts) {
      mx += x / pts.length;
      my += y / pts.length;
    }
    let sxx = 0;
    let sxy = 0;
    let syy = 0;
    for (const [x, y] of pts) {
      sxx += (x - mx) ** 2;
      sxy += (x - mx) * (y - my);
      syy += (y - my) ** 2;
    }
    const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    lines.push({ c: [mx, my], d: [Math.cos(ang), Math.sin(ang)] });
  }
  const out: Px[] = [];
  for (let k = 0; k < 4; k++) {
    // Corner k is the intersection of side k−1 (corner k−1 → k) and side k (k → k+1).
    const A = lines[(k + 3) % 4]!;
    const B = lines[k]!;
    const det = A.d[0] * -B.d[1] - A.d[1] * -B.d[0];
    if (Math.abs(det) < 0.2) return null;
    const rx = B.c[0] - A.c[0];
    const ry = B.c[1] - A.c[1];
    const s = (rx * -B.d[1] - ry * -B.d[0]) / det;
    const p = { x: A.c[0] + s * A.d[0], y: A.c[1] + s * A.d[1] };
    if (Math.hypot(p.x - corners[k]!.x, p.y - corners[k]!.y) > 2.5) return null;
    out.push(p);
  }
  return out;
}
