/** Synthetic scene helpers shared by the tests: exact pinhole projection in WebXR view axes. */
import { apply, compose, cross, invert, norm, qRotate, quatFromMatrix, scale, type Pose, type Vec3 } from '../src/math.ts';
import { markerCorners, type Intrinsics, type Pt } from '../src/pose.ts';
import { gauss } from '../../../bench/src/synthetic.ts';

export const K640: Intrinsics = { fx: 500, fy: 500, cx: 320, cy: 240, width: 640, height: 480 };

const unit = (v: Vec3): Vec3 => scale(v, 1 / norm(v));

/** Pose F ← view for a camera at `at` looking at `target`, roll-free (view +Y as close to world up as possible). */
export function lookAt(at: Vec3, target: Vec3, rollRad = 0): Pose {
  const z = unit([at[0] - target[0], at[1] - target[1], at[2] - target[2]]); // view +Z points backwards
  let x = cross([0, 1, 0], z);
  if (norm(x) < 1e-6) x = [1, 0, 0];
  x = unit(x);
  let y = cross(z, x);
  if (rollRad) {
    const c = Math.cos(rollRad);
    const s = Math.sin(rollRad);
    const x2: Vec3 = [x[0] * c + y[0] * s, x[1] * c + y[1] * s, x[2] * c + y[2] * s];
    y = cross(z, x2);
    x = x2;
  }
  return { t: at, q: quatFromMatrix([x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]]) };
}

/**
 * Pose F ← marker for a marker centred at `pos` on a plane with outward normal
 * `n`. Page-up (+Y of the marker) is the projection of world +Y onto the plane,
 * or −Z for a floor marker; then rotated by `spin` about the normal.
 */
export function markerOnPlane(pos: Vec3, n: Vec3, spin = 0): Pose {
  const nz = unit(n);
  let up: Vec3 = [-nz[0] * nz[1], 1 - nz[1] * nz[1], -nz[2] * nz[1]];
  if (norm(up) < 1e-3) up = [nz[0] * nz[2], nz[1] * nz[2], -1 + nz[2] * nz[2]];
  const y0 = unit(up);
  const x0 = cross(y0, nz);
  const c = Math.cos(spin);
  const s = Math.sin(spin);
  const X: Vec3 = [x0[0] * c + y0[0] * s, x0[1] * c + y0[1] * s, x0[2] * c + y0[2] * s];
  const Y = cross(nz, X);
  return { t: pos, q: quatFromMatrix([X[0], Y[0], nz[0], X[1], Y[1], nz[1], X[2], Y[2], nz[2]]) };
}

/** Project a world point with a camera pose F ← view (WebXR axes: −Z forward, +Y up) to image pixels (rows down). */
export function projectView(K: Intrinsics, frameFromView: Pose, p: Vec3): Pt {
  const v = apply(invert(frameFromView), p);
  return { x: K.cx + (K.fx * v[0]) / -v[2], y: K.cy - (K.fy * v[1]) / -v[2] };
}

/** Detector-order (TL, TR, BR, BL) pixel corners of a marker, with optional Gaussian pixel noise. */
export function cornersPx(K: Intrinsics, frameFromView: Pose, frameFromMarker: Pose, sizeM: number, noisePx = 0, r?: () => number): Pt[] {
  return markerCorners(sizeM).map((c) => {
    const q = projectView(K, frameFromView, apply(frameFromMarker, c));
    return r && noisePx ? { x: q.x + gauss(r) * noisePx, y: q.y + gauss(r) * noisePx } : q;
  });
}

export function percentile(xs: number[], p: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]!;
}

/**
 * Render a grey RGBA image of a marker (with its white quiet zone) on a grey
 * background by casting a ray through every pixel. Camera pose in WebXR view
 * axes. No blur, no noise: detection range from this is an upper bound.
 */
export function renderMarker(K: Intrinsics, frameFromView: Pose, frameFromMarker: Pose, sizeM: number, grid: number[][]): Uint8ClampedArray {
  const n = grid.length;
  const img = new Uint8ClampedArray(K.width * K.height * 4);
  const markerFromView = compose(invert(frameFromMarker), frameFromView);
  const o = markerFromView.t;
  const h = sizeM / 2;
  const quiet = sizeM / n; // one module of white around the black border
  for (let v = 0; v < K.height; v++) {
    for (let u = 0; u < K.width; u++) {
      const dv: Vec3 = [(u + 0.5 - K.cx) / K.fx, -(v + 0.5 - K.cy) / K.fy, -1];
      const d = qRotate(markerFromView.q, dv);
      let g = 150;
      if (Math.abs(d[2]) > 1e-12) {
        const lam = -o[2] / d[2];
        if (lam > 0) {
          const x = o[0] + lam * d[0];
          const y = o[1] + lam * d[1];
          if (Math.abs(x) <= h && Math.abs(y) <= h) {
            const c = Math.min(n - 1, Math.floor(((x + h) / sizeM) * n));
            const r = Math.min(n - 1, Math.floor(((h - y) / sizeM) * n));
            g = grid[r]![c] ? 235 : 20;
          } else if (Math.abs(x) <= h + quiet && Math.abs(y) <= h + quiet) {
            g = 235;
          }
        }
      }
      const k = (v * K.width + u) * 4;
      img[k] = img[k + 1] = img[k + 2] = g;
      img[k + 3] = 255;
    }
  }
  return img;
}
