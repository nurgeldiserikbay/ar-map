/**
 * Printed-marker relocalization: pose of a square fiducial on the floor from
 * its four image corners, and a gravity-aligned room frame derived from it.
 * Pure math, no WebXR types, unit-tested with synthetic projections.
 *
 * Marker frame (as printed, looking at the paper): origin at the centre,
 * +X to the right, +Y up the page, +Z out of the paper. Corners are given in
 * the order the detector returns them: top-left, top-right, bottom-right,
 * bottom-left of the printed marker.
 *
 * Camera frames:
 *  - "CV" camera: x right, y down, z forward (pinhole model, pixels).
 *  - WebXR view space: x right, y up, looking along −z.
 *  cameraXR = Rx(180°) · cameraCV.
 */
import {
  FrameError,
  apply,
  compose,
  cross,
  dot,
  frameFromOriginAndHeading,
  norm,
  qRotate,
  quatFromMatrix,
  scale,
  sub,
  type Pose,
  type Vec3,
} from './math.ts';

export interface Intrinsics {
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  width: number;
  height: number;
}

export interface Pt {
  x: number;
  y: number;
}

/**
 * Pinhole intrinsics of an image of size width×height that is aligned with a
 * WebXR view whose projection matrix is `p` (column-major, as XRView.projectionMatrix).
 * Image rows go top → bottom.
 */
export function intrinsicsFromProjection(p: ArrayLike<number>, width: number, height: number): Intrinsics {
  return {
    fx: (p[0]! * width) / 2,
    fy: (p[5]! * height) / 2,
    cx: ((1 - p[8]!) * width) / 2,
    cy: ((1 + p[9]!) * height) / 2,
    width,
    height,
  };
}

/** Marker corners in the marker frame, detector order (TL, TR, BR, BL). */
export function markerCorners(sizeM: number): Vec3[] {
  const h = sizeM / 2;
  return [
    [-h, h, 0],
    [h, h, 0],
    [h, -h, 0],
    [-h, -h, 0],
  ];
}

/** Project a point given in the CV camera frame to pixels. */
export function projectCv(K: Intrinsics, p: Vec3): Pt {
  return { x: (K.fx * p[0]) / p[2] + K.cx, y: (K.fy * p[1]) / p[2] + K.cy };
}

/** Solve A x = b (n×n, row-major) by Gaussian elimination with partial pivoting. */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[piv]![c]!)) piv = r;
    if (Math.abs(M[piv]![c]!) < 1e-12) throw new RangeError('singular system');
    [M[c], M[piv]] = [M[piv]!, M[c]!];
    for (let r = c + 1; r < n; r++) {
      const f = M[r]![c]! / M[c]![c]!;
      for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r]![n]!;
    for (let k = r + 1; k < n; k++) s -= M[r]![k]! * x[k]!;
    x[r] = s / M[r]![r]!;
  }
  return x;
}

/** Homography (row-major 3×3, h22 = 1) mapping 4 source points to 4 destination points. */
export function homography4(src: readonly Pt[], dst: readonly Pt[]): number[] {
  if (src.length !== 4 || dst.length !== 4) throw new RangeError('need 4 correspondences');
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i]!;
    const { x: u, y: v } = dst[i]!;
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  return [...solve(A, b), 1];
}

export interface MarkerPose {
  /** cameraXR ← marker. */
  cameraFromMarker: Pose;
  /** RMS reprojection error of the 4 corners, pixels. */
  reprojRmsPx: number;
}

/**
 * Planar pose from a homography (Zhang's decomposition), refined to the nearest
 * rotation by Gram–Schmidt on the first two columns. Adequate for a single
 * square marker seen at moderate obliquity; outliers are rejected downstream.
 */
export function markerPoseFromCorners(K: Intrinsics, cornersPx: readonly Pt[], sizeM: number): MarkerPose {
  const obj = markerCorners(sizeM).map(([x, y]) => ({ x, y }));
  const norm2 = cornersPx.map((c) => ({ x: (c.x - K.cx) / K.fx, y: (c.y - K.cy) / K.fy }));
  const H = homography4(obj, norm2);
  let h1: Vec3 = [H[0]!, H[3]!, H[6]!];
  let h2: Vec3 = [H[1]!, H[4]!, H[7]!];
  let h3: Vec3 = [H[2]!, H[5]!, H[8]!];
  const lambda = 2 / (norm(h1) + norm(h2));
  h1 = scale(h1, lambda);
  h2 = scale(h2, lambda);
  h3 = scale(h3, lambda);
  // The marker must be in front of the camera (z > 0 in CV frame).
  if (h3[2] < 0) {
    h1 = scale(h1, -1);
    h2 = scale(h2, -1);
    h3 = scale(h3, -1);
  }
  const r1 = scale(h1, 1 / norm(h1));
  const r2raw = sub(h2, scale(r1, dot(r1, h2)));
  const r2 = scale(r2raw, 1 / norm(r2raw));
  const r3 = cross(r1, r2);
  // Columns r1 r2 r3 → row-major matrix.
  const Rcv = [r1[0], r2[0], r3[0], r1[1], r2[1], r3[1], r1[2], r2[2], r3[2]];
  const cvFromMarker: Pose = { t: h3, q: quatFromMatrix(Rcv) };

  let se = 0;
  markerCorners(sizeM).forEach((p, i) => {
    const pr = projectCv(K, apply(cvFromMarker, p));
    se += (pr.x - cornersPx[i]!.x) ** 2 + (pr.y - cornersPx[i]!.y) ** 2;
  });
  const xrFromCv: Pose = { t: [0, 0, 0], q: [1, 0, 0, 0] };
  return { cameraFromMarker: compose(xrFromCv, cvFromMarker), reprojRmsPx: Math.sqrt(se / 4) };
}

export const MAX_MARKER_TILT_DEG = 20;

/**
 * Gravity-aligned frame of a marker lying on the floor: origin at the marker
 * centre, +X = horizontal projection of the marker's +X, +Y up.
 * Throws FrameError if the marker normal is more than `maxTiltDeg` from vertical
 * (not on the floor, or a bad pose).
 */
export function flatMarkerFrame(sessionFromMarker: Pose, maxTiltDeg = MAX_MARKER_TILT_DEG): Pose {
  const normal = qRotate(sessionFromMarker.q, [0, 0, 1]);
  const tilt = (Math.acos(Math.max(-1, Math.min(1, normal[1]))) * 180) / Math.PI;
  if (tilt > maxTiltDeg) {
    throw new FrameError('marker-not-flat', `marker normal is ${tilt.toFixed(0)}° from vertical, need ≤ ${maxTiltDeg}°`);
  }
  return frameFromOriginAndHeading(sessionFromMarker.t, qRotate(sessionFromMarker.q, [1, 0, 0]));
}

/** Yaw of a gravity-aligned frame (rotation about +Y), radians. */
function yawOfFlat(p: Pose): number {
  return 2 * Math.atan2(p.q[1], p.q[3]);
}

export interface FlatEstimate {
  frame: Pose;
  /** Horizontal spread (RMS) of the accepted origins, metres. */
  spreadM: number;
  /** Spread of the accepted yaws, degrees. */
  spreadYawDeg: number;
  used: number;
}

/**
 * Collects per-frame flat marker frames and returns a robust average once
 * `needed` estimates agree with their median within the given tolerances.
 * Averaging over frames reduces corner-detection noise; the median gate
 * rejects occasional bad detections (blur, partial occlusion).
 */
export class MarkerAccumulator {
  private samples: Pose[] = [];
  constructor(
    readonly needed = 10,
    readonly tolM = 0.03,
    readonly tolYawDeg = 3,
    readonly window = 30,
  ) {}

  push(flat: Pose): FlatEstimate | null {
    this.samples.push(flat);
    if (this.samples.length > this.window) this.samples.shift();
    if (this.samples.length < this.needed) return null;
    const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
    const mx = med(this.samples.map((s) => s.t[0]));
    const my = med(this.samples.map((s) => s.t[1]));
    const mz = med(this.samples.map((s) => s.t[2]));
    // Circular median approximation: median of yaw differences to the first sample.
    const y0 = yawOfFlat(this.samples[0]!);
    const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    const myaw = y0 + med(this.samples.map((s) => wrap(yawOfFlat(s) - y0)));
    const tolYaw = (this.tolYawDeg * Math.PI) / 180;
    const ok = this.samples.filter(
      (s) => Math.hypot(s.t[0] - mx, s.t[2] - mz) <= this.tolM && Math.abs(s.t[1] - my) <= this.tolM && Math.abs(wrap(yawOfFlat(s) - myaw)) <= tolYaw,
    );
    if (ok.length < this.needed) return null;
    const n = ok.length;
    const t: Vec3 = [0, 0, 0];
    let sinS = 0;
    let cosS = 0;
    for (const s of ok) {
      t[0] += s.t[0] / n;
      t[1] += s.t[1] / n;
      t[2] += s.t[2] / n;
      sinS += Math.sin(yawOfFlat(s));
      cosS += Math.cos(yawOfFlat(s));
    }
    const yaw = Math.atan2(sinS, cosS);
    const spreadM = Math.sqrt(ok.reduce((a, s) => a + (s.t[0] - t[0]) ** 2 + (s.t[2] - t[2]) ** 2, 0) / n);
    const spreadYawDeg = (Math.sqrt(ok.reduce((a, s) => a + wrap(yawOfFlat(s) - yaw) ** 2, 0) / n) * 180) / Math.PI;
    return { frame: { t, q: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)] }, spreadM, spreadYawDeg, used: n };
  }

  reset(): void {
    this.samples = [];
  }
}

export interface FlatFromRays {
  /** Gravity-aligned marker frame in session coordinates (origin = marker centre on the floor). */
  frame: Pose;
  /** Height of the marker plane below the camera, metres. */
  dropM: number;
  /** RMS misfit of the 4 corners to a perfect square of the given size, metres. */
  residualM: number;
}

/** Max RMS corner misfit, as a fraction of the marker size, before a detection is rejected as not lying flat. */
export const MAX_SQUARE_RESIDUAL = 0.08;

/**
 * Floor-marker frame from the 4 corner rays, using gravity from the tracker
 * instead of the marker's own (ill-conditioned) tilt:
 *  1. cast the corner rays onto a horizontal plane 1 m below the camera;
 *  2. the mean side length there gives the true drop: drop = size / side₁;
 *  3. a 2D Procrustes fit of the known square gives origin and yaw.
 * A small marker's tilt from a single homography is ambiguous (tens of degrees
 * with sub-pixel noise), but its position and heading on a known-horizontal
 * plane are well conditioned. A marker that is not flat shows up as a large
 * residual and is rejected.
 */
export function flatFrameFromCorners(sessionFromView: Pose, K: Intrinsics, cornersPx: readonly Pt[], sizeM: number): FlatFromRays {
  const cam = sessionFromView.t;
  const dirs = cornersPx.map((c) => {
    const xr: Vec3 = [(c.x - K.cx) / K.fx, -(c.y - K.cy) / K.fy, -1];
    return qRotate(sessionFromView.q, xr);
  });
  if (dirs.some((d) => d[1] > -1e-3)) throw new FrameError('marker-not-flat', 'a corner ray does not point down to the floor');
  const at = (d: Vec3, drop: number): Vec3 => [cam[0] + (d[0] * drop) / -d[1], cam[1] - drop, cam[2] + (d[2] * drop) / -d[1]];
  const unit = dirs.map((d) => at(d, 1));
  let side1 = 0;
  for (let i = 0; i < 4; i++) {
    const a = unit[i]!;
    const b = unit[(i + 1) % 4]!;
    side1 += Math.hypot(a[0] - b[0], a[2] - b[2]) / 4;
  }
  const drop = sizeM / side1;
  const P = dirs.map((d) => at(d, drop));
  // Square corners in the flat marker frame: (x, 0, −y) of TL, TR, BR, BL.
  const Q = markerCorners(sizeM).map(([x, y]) => [x, -y] as [number, number]);
  const cx = P.reduce((s, p) => s + p[0], 0) / 4;
  const cz = P.reduce((s, p) => s + p[2], 0) / 4;
  let sc = 0;
  let ss = 0;
  P.forEach((p, i) => {
    const px = p[0] - cx;
    const pz = p[2] - cz;
    const [qx, qz] = Q[i]!;
    sc += px * qx + pz * qz;
    ss += px * qz - pz * qx;
  });
  // R_y(θ)·(x, z) = (x cos θ + z sin θ, −x sin θ + z cos θ)
  const theta = Math.atan2(ss, sc);
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  let se = 0;
  P.forEach((p, i) => {
    const [qx, qz] = Q[i]!;
    se += (cx + qx * c + qz * s - p[0]) ** 2 + (cz - qx * s + qz * c - p[2]) ** 2;
  });
  const residualM = Math.sqrt(se / 4);
  if (residualM > MAX_SQUARE_RESIDUAL * sizeM) {
    throw new FrameError('marker-not-flat', `corners do not fit a flat square (misfit ${(residualM * 100).toFixed(1)} cm)`);
  }
  return { frame: { t: [cx, cam[1] - drop, cz], q: [0, Math.sin(theta / 2), 0, Math.cos(theta / 2)] }, dropM: drop, residualM };
}
