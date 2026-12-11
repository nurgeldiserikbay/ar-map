/**
 * Marker pose on a floor, a wall or an arbitrarily tilted surface, from the
 * four corner rays. Works in any reference frame F whose +Y is up (gravity):
 * the WebXR session frame, or a camera-gravity frame built from the phone's
 * accelerometer (gravity.ts).
 *
 * Idea: for a candidate plane normal n, cast the corner rays onto the plane
 * n·(p − c) = −1 (unit distance from the camera centre c), rescale so the mean
 * side equals the known marker size, and fit a square. The misfit is a metric
 * residual in metres. Floor: n is known (up). Wall: n is horizontal, one
 * unknown angle. Free: two unknown angles. The residual is minimised over
 * the unknowns.
 *
 * Conditioning (see test/surface.test.ts): floor is the best (no unknowns);
 * wall adds one weakly-constrained angle; free tilt is ill-conditioned for a
 * small marker, exactly like PnP, and must be averaged over many frames.
 */
import { FrameError, cross, dot, frameFromOriginAndHeading, norm, qRotate, quatFromMatrix, scale, sub, type Pose, type Vec3 } from './math.ts';
import { markerCorners, type Intrinsics, type Pt } from './pose.ts';

export type Surface = 'floor' | 'wall' | 'free';
export const SURFACES: readonly Surface[] = ['floor', 'wall', 'free'];

export interface SurfaceFit {
  /** F ← marker (marker frame: +X right, +Y up the page, +Z out of the paper). */
  frameFromMarker: Pose;
  /** RMS corner misfit to a perfect square, metres. */
  residualM: number;
  /** Distance from the camera centre to the marker plane, metres. */
  distanceM: number;
}

const unit = (v: Vec3): Vec3 => scale(v, 1 / norm(v));

/** Corner rays in F from pixel corners, the camera pose F ← view (WebXR view axes) and intrinsics. */
export function cornerRays(frameFromView: Pose, K: Intrinsics, cornersPx: readonly Pt[]): Vec3[] {
  return cornersPx.map((c) => unit(qRotate(frameFromView.q, [(c.x - K.cx) / K.fx, -(c.y - K.cy) / K.fy, -1])));
}

/** Fit the square on the plane with normal `n` (unit, facing the camera). Returns null if a ray misses the plane. */
export function fitOnPlane(camera: Vec3, rays: readonly Vec3[], n: Vec3, sizeM: number): SurfaceFit | null {
  const den = rays.map((d) => -dot(n, d));
  if (den.some((x) => x < 1e-3)) return null;
  const at = (i: number, D: number): Vec3 => [
    camera[0] + (rays[i]![0] * D) / den[i]!,
    camera[1] + (rays[i]![1] * D) / den[i]!,
    camera[2] + (rays[i]![2] * D) / den[i]!,
  ];
  let side1 = 0;
  for (let i = 0; i < 4; i++) side1 += norm(sub(at(i, 1), at((i + 1) % 4, 1))) / 4;
  const D = sizeM / side1;
  const P = [0, 1, 2, 3].map((i) => at(i, D));
  const c: Vec3 = scale(P.reduce((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]] as Vec3, [0, 0, 0] as Vec3), 1 / 4);
  // In-plane basis: e2 = "up the page" guess (projection of +Y, or of a fallback axis), e1 = e2 × n.
  let upIn = sub([0, 1, 0], scale(n, n[1]));
  if (norm(upIn) < 1e-3) upIn = sub([0, 0, -1], scale(n, -n[2])); // floor: page-up along −Z by convention
  const e2 = unit(upIn);
  const e1 = cross(e2, n);
  const Q = markerCorners(sizeM).map(([x, y]) => [x, y] as [number, number]);
  let sc = 0;
  let ss = 0;
  const local = P.map((p) => {
    const d = sub(p, c);
    return [dot(d, e1), dot(d, e2)] as [number, number];
  });
  local.forEach(([px, py], i) => {
    const [qx, qy] = Q[i]!;
    sc += px * qx + py * qy;
    ss += py * qx - px * qy;
  });
  const th = Math.atan2(ss, sc);
  const ct = Math.cos(th);
  const st = Math.sin(th);
  let se = 0;
  local.forEach(([px, py], i) => {
    const [qx, qy] = Q[i]!;
    se += (qx * ct - qy * st - px) ** 2 + (qx * st + qy * ct - py) ** 2;
  });
  // Marker axes in F.
  const X = unit([e1[0] * ct + e2[0] * st, e1[1] * ct + e2[1] * st, e1[2] * ct + e2[2] * st]);
  const Y = cross(n, X);
  const R = [X[0], Y[0], n[0], X[1], Y[1], n[1], X[2], Y[2], n[2]];
  return { frameFromMarker: { t: c, q: quatFromMatrix(R) }, residualM: Math.sqrt(se / 4), distanceM: D };
}

/** Golden-section minimisation on [a, b]. */
function golden(f: (x: number) => number, a: number, b: number, iters = 60): number {
  const g = (Math.sqrt(5) - 1) / 2;
  let c = b - g * (b - a);
  let d = a + g * (b - a);
  let fc = f(c);
  let fd = f(d);
  for (let i = 0; i < iters; i++) {
    if (fc < fd) {
      b = d;
      d = c;
      fd = fc;
      c = b - g * (b - a);
      fc = f(c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + g * (b - a);
      fd = f(d);
    }
  }
  return (a + b) / 2;
}

export const MAX_RESIDUAL_FRACTION = 0.08;

/**
 * Marker pose on the given surface type. `camera` is the camera centre in F.
 * Throws FrameError when no plane fits a square well enough.
 */
export function fitSurface(surface: Surface, camera: Vec3, rays: readonly Vec3[], sizeM: number): SurfaceFit {
  const cost = (n: Vec3) => fitOnPlane(camera, rays, n, sizeM)?.residualM ?? Number.POSITIVE_INFINITY;
  let best: SurfaceFit | null = null;
  if (surface === 'floor') {
    best = fitOnPlane(camera, rays, [0, 1, 0], sizeM);
  } else {
    // Mean ray: the plane must face it.
    const m = unit(rays.reduce((s, d) => [s[0] + d[0], s[1] + d[1], s[2] + d[2]] as Vec3, [0, 0, 0] as Vec3));
    if (surface === 'wall') {
      const base = Math.atan2(-m[0], -m[2]); // normal pointing back at the camera
      const nOf = (phi: number): Vec3 => [Math.sin(phi), 0, Math.cos(phi)];
      // Coarse scan then golden refinement within ±80° of facing the camera.
      let bestPhi = base;
      let bestCost = Number.POSITIVE_INFINITY;
      for (let k = -16; k <= 16; k++) {
        const phi = base + (k * 5 * Math.PI) / 180;
        const c = cost(nOf(phi));
        if (c < bestCost) {
          bestCost = c;
          bestPhi = phi;
        }
      }
      const phi = golden((p) => cost(nOf(p)), bestPhi - (5 * Math.PI) / 180, bestPhi + (5 * Math.PI) / 180);
      best = fitOnPlane(camera, rays, nOf(phi), sizeM);
    } else {
      // Normal parametrised by two angles around −m (facing the camera).
      const z = scale(m, -1);
      const a = unit(Math.abs(z[1]) < 0.9 ? cross([0, 1, 0], z) : cross([1, 0, 0], z));
      const b = cross(z, a);
      const nOf = (u: number, v: number): Vec3 => unit([z[0] + u * a[0] + v * b[0], z[1] + u * a[1] + v * b[1], z[2] + u * a[2] + v * b[2]]);
      let bu = 0;
      let bv = 0;
      let bc = Number.POSITIVE_INFINITY;
      for (let i = -10; i <= 10; i++) {
        for (let j = -10; j <= 10; j++) {
          const c = cost(nOf(i * 0.25, j * 0.25));
          if (c < bc) {
            bc = c;
            bu = i * 0.25;
            bv = j * 0.25;
          }
        }
      }
      // Coordinate descent with shrinking steps.
      for (let step = 0.125; step > 1e-5; step /= 2) {
        let improved = true;
        while (improved) {
          improved = false;
          for (const [du, dv] of [
            [step, 0],
            [-step, 0],
            [0, step],
            [0, -step],
          ] as const) {
            const c = cost(nOf(bu + du, bv + dv));
            if (c < bc) {
              bc = c;
              bu += du;
              bv += dv;
              improved = true;
            }
          }
        }
      }
      best = fitOnPlane(camera, rays, nOf(bu, bv), sizeM);
    }
  }
  if (!best) throw new FrameError('marker-not-flat', 'corner rays do not hit the plane');
  if (best.residualM > MAX_RESIDUAL_FRACTION * sizeM) {
    throw new FrameError('marker-not-flat', `corners do not fit a square on a ${surface} (misfit ${(best.residualM * 100).toFixed(1)} cm)`);
  }
  return best;
}

/**
 * Gravity-aligned frame attached to a marker on any surface: origin at the
 * marker centre, +Y up, +X = horizontal projection of the marker's +X (or of
 * its normal if +X is nearly vertical). This is what bindings store.
 */
export function gravityFrameOfMarker(frameFromMarker: Pose): Pose {
  const X = qRotate(frameFromMarker.q, [1, 0, 0]);
  const heading = Math.hypot(X[0], X[2]) > 0.3 ? X : qRotate(frameFromMarker.q, [0, 0, 1]);
  return frameFromOriginAndHeading(frameFromMarker.t, heading);
}
