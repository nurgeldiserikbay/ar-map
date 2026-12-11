import { describe, expect, it } from 'vitest';
import { MarkerDetector, markerGrid } from '../src/detector.ts';
import {
  MarkerAccumulator,
  flatFrameFromCorners,
  flatMarkerFrame,
  intrinsicsFromProjection,
  markerCorners,
  markerPoseFromCorners,
  projectCv,
  type Intrinsics,
} from '../src/marker.ts';
import { angleDiff, apply, compose, invert, qFromYaw, qMul, qNormalize, yawOf, type Pose, type Vec3 } from '../src/math.ts';
import { gauss, rng } from '../../../bench/src/synthetic.ts';

const K: Intrinsics = { fx: 500, fy: 500, cx: 320, cy: 240, width: 640, height: 480 };
let SIZE = 0.15;
const cvFromXr: Pose = { t: [0, 0, 0], q: [1, 0, 0, 0] };

/** Marker lying on the floor (session y = 0) at `pos`, printed +X pointing along session yaw `yaw`. */
function floorMarker(pos: Vec3, yaw: number): Pose {
  // marker +Z (out of paper) must become session +Y: rotate −90° about X, then yaw about Y.
  const lay = qNormalize([-Math.SQRT1_2, 0, 0, Math.SQRT1_2]);
  return { t: pos, q: qNormalize(qMul(qFromYaw(yaw), lay)) };
}

/** Phone 1.2 m above the floor, looking down and forward at the marker. */
function camera(at: Vec3, lookAt: Vec3): Pose {
  // Build view rotation: −Z towards target, +Y roughly up.
  const f = [lookAt[0] - at[0], lookAt[1] - at[1], lookAt[2] - at[2]] as Vec3;
  const fl = Math.hypot(...f);
  const z = f.map((v) => -v / fl) as Vec3; // view +Z points backwards
  const upW: Vec3 = [0, 1, 0];
  const x: Vec3 = [upW[1] * z[2] - upW[2] * z[1], upW[2] * z[0] - upW[0] * z[2], upW[0] * z[1] - upW[1] * z[0]];
  const xl = Math.hypot(...x);
  const xn = x.map((v) => v / xl) as Vec3;
  const y: Vec3 = [z[1] * xn[2] - z[2] * xn[1], z[2] * xn[0] - z[0] * xn[2], z[0] * xn[1] - z[1] * xn[0]];
  const m = [xn[0], y[0], z[0], xn[1], y[1], z[1], xn[2], y[2], z[2]];
  // quatFromMatrix is tested indirectly through round trips below.
  return { t: at, q: quatFromRows(m) };
}
import { quatFromMatrix as quatFromRows } from '../src/math.ts';

function projectCorners(sessionFromView: Pose, sessionFromMarker: Pose, noisePx = 0, r?: () => number) {
  const cvFromMarker = compose(cvFromXr, compose(invert(sessionFromView), sessionFromMarker));
  return markerCorners(SIZE).map((p) => {
    const q = projectCv(K, apply(cvFromMarker, p));
    return r ? { x: q.x + gauss(r) * noisePx, y: q.y + gauss(r) * noisePx } : q;
  });
}

describe('intrinsicsFromProjection', () => {
  it('inverts a WebXR-style projection matrix', () => {
    const w = 640;
    const h = 480;
    const n = 0.1;
    const f = 100;
    // Off-centre frustum to exercise P[8], P[9].
    const l = -0.06, r = 0.07, b = -0.05, t = 0.045;
    const P = new Float32Array(16);
    P[0] = (2 * n) / (r - l);
    P[5] = (2 * n) / (t - b);
    P[8] = (r + l) / (r - l);
    P[9] = (t + b) / (t - b);
    P[10] = -(f + n) / (f - n);
    P[11] = -1;
    P[14] = (-2 * f * n) / (f - n);
    const Ki = intrinsicsFromProjection(P, w, h);
    // A view-space point projected through P must land on the pixel the pinhole model gives.
    const pv: Vec3 = [0.3, -0.2, -2];
    const clipX = P[0]! * pv[0] + P[8]! * pv[2];
    const clipY = P[5]! * pv[1] + P[9]! * pv[2];
    const wC = -pv[2];
    const u = ((clipX / wC + 1) / 2) * w;
    const v = ((1 - clipY / wC) / 2) * h;
    const px = projectCv(Ki, [pv[0], -pv[1], -pv[2]]);
    expect(px.x).toBeCloseTo(u, 3);
    expect(px.y).toBeCloseTo(v, 3);
  });
});

describe('markerPoseFromCorners', () => {
  it('recovers an exact pose from noiseless corners', () => {
    const marker = floorMarker([0.4, 0, -1.2], 0.6);
    const view = camera([0, 1.2, 0], [0.4, 0, -1.2]);
    const { cameraFromMarker, reprojRmsPx } = markerPoseFromCorners(K, projectCorners(view, marker), SIZE);
    const est = compose(view, cameraFromMarker);
    expect(reprojRmsPx).toBeLessThan(1e-6);
    est.t.forEach((v, i) => expect(v).toBeCloseTo(marker.t[i]!, 6));
    const flat = flatMarkerFrame(est);
    expect(angleDiff(yawOf(flat.q), 0.6)).toBeCloseTo(0, 6);
  });

  it('ray method: averaged over frames, 0.5 px corner noise gives sub-centimetre origin and sub-degree yaw', () => {
    const r = rng(3);
    const marker = floorMarker([0.2, 0, -1.0], -1.1);
    const acc = new MarkerAccumulator(10);
    let est = null;
    for (let i = 0; i < 30 && !est; i++) {
      // Small hand motion between frames.
      const view = camera([0.02 * gauss(r), 1.2 + 0.02 * gauss(r), 0.02 * gauss(r)], [0.2, 0, -1.0]);
      const c = projectCorners(view, marker, 0.5, r);
      est = acc.push(flatFrameFromCorners(view, K, c, SIZE).frame);
    }
    expect(est).not.toBeNull();
    expect(Math.hypot(est!.frame.t[0] - 0.2, est!.frame.t[2] + 1.0)).toBeLessThan(0.01);
    expect(Math.abs(angleDiff(yawOf(est!.frame.q), -1.1)) * (180 / Math.PI)).toBeLessThan(1);
  });

  it('single-frame PnP tilt is ill-conditioned for a small marker (why the ray method is used)', () => {
    const r = rng(11);
    const marker = floorMarker([0.2, 0, -1.0], -1.1);
    const view = camera([0, 1.2, 0], [0.2, 0, -1.0]);
    let worst = 0;
    for (let i = 0; i < 50; i++) {
      const est = compose(view, markerPoseFromCorners(K, projectCorners(view, marker, 0.5, r), SIZE).cameraFromMarker);
      try {
        flatMarkerFrame(est, 90);
      } catch {
        /* ignore */
      }
      const n = apply({ t: [0, 0, 0], q: est.q }, [0, 0, 1]);
      worst = Math.max(worst, (Math.acos(Math.min(1, n[1])) * 180) / Math.PI);
    }
    expect(worst).toBeGreaterThan(10);
  });

  it('ray method single frame: exact without noise, rejects a tilted marker', () => {
    const marker = floorMarker([0.3, 0, -1.1], 2.0);
    const view = camera([0, 1.2, 0], [0.3, 0, -1.1]);
    const f = flatFrameFromCorners(view, K, projectCorners(view, marker), SIZE);
    expect(f.residualM).toBeLessThan(1e-9);
    expect(f.dropM).toBeCloseTo(1.2, 9);
    f.frame.t.forEach((v, i) => expect(v).toBeCloseTo(marker.t[i]!, 9));
    expect(angleDiff(yawOf(f.frame.q), 2.0)).toBeCloseTo(0, 9);
    // Same marker tilted 35° about its X axis (e.g. leaning against something).
    const tilted: Pose = { t: marker.t, q: qNormalize(qMul(marker.q, [Math.sin(0.3), 0, 0, Math.cos(0.3)])) };
    expect(() => flatFrameFromCorners(view, K, projectCorners(view, tilted), SIZE)).toThrow(/flat square/);
  });
});

describe('MarkerAccumulator', () => {
  it('ignores an outlier frame', () => {
    const acc = new MarkerAccumulator(5, 0.03, 3, 30);
    const good = (dx: number): Pose => ({ t: [1 + dx, 0, 2], q: qFromYaw(0.5) });
    let out = null;
    for (const p of [good(0), good(0.002), { t: [1.5, 0, 2], q: qFromYaw(2) } as Pose, good(-0.002), good(0.001), good(0)]) out = acc.push(p);
    expect(out!.used).toBe(5);
    expect(out!.frame.t[0]).toBeCloseTo(1, 2);
  });
});

/** Render a grey image of a floor with the marker, by ray casting every pixel. */
function renderMarker(view: Pose, marker: Pose, id: number): Uint8ClampedArray {
  const grid = markerGrid(id);
  const n = grid.length;
  const img = new Uint8ClampedArray(K.width * K.height * 4);
  const markerFromCv = invert(compose(cvFromXr, compose(invert(view), marker)));
  const o = apply(markerFromCv, [0, 0, 0]);
  for (let v = 0; v < K.height; v++) {
    for (let u = 0; u < K.width; u++) {
      const d0: Vec3 = [(u + 0.5 - K.cx) / K.fx, (v + 0.5 - K.cy) / K.fy, 1];
      const p1 = apply(markerFromCv, d0);
      const d: Vec3 = [p1[0] - o[0], p1[1] - o[1], p1[2] - o[2]];
      let g = 170;
      if (Math.abs(d[2]) > 1e-9) {
        const lam = -o[2] / d[2];
        if (lam > 0) {
          const x = o[0] + lam * d[0];
          const y = o[1] + lam * d[1];
          const h = SIZE / 2;
          const quiet = SIZE / n;
          if (Math.abs(x) <= h && Math.abs(y) <= h) {
            const c = Math.min(n - 1, Math.floor(((x + h) / SIZE) * n));
            const r = Math.min(n - 1, Math.floor(((h - y) / SIZE) * n));
            g = grid[r]![c] ? 255 : 0;
          } else if (Math.abs(x) <= h + quiet && Math.abs(y) <= h + quiet) {
            g = 255;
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

describe('end to end: rendered marker → js-aruco2 → pose', () => {
  it('detects the id, returns corners TL,TR,BR,BL and recovers the floor frame', () => {
    const marker = floorMarker([0.1, 0, -0.5], 0.9);
    const view = camera([0, 0.8, 0], [0.1, 0, -0.5]);
    const img = renderMarker(view, marker, 7);
    const dets = new MarkerDetector().detect(K.width, K.height, img);
    expect(dets.map((d) => d.id)).toEqual([7]);
    const truth = projectCorners(view, marker);
    dets[0]!.corners.forEach((c, i) => {
      expect(Math.hypot(c.x - truth[i]!.x, c.y - truth[i]!.y)).toBeLessThan(2);
    });
    const flat = flatFrameFromCorners(view, K, dets[0]!.corners, SIZE).frame;
    expect(Math.hypot(flat.t[0] - 0.1, flat.t[2] + 0.5)).toBeLessThan(0.02);
    expect(Math.abs(angleDiff(yawOf(flat.q), 0.9)) * (180 / Math.PI)).toBeLessThan(2);
  });

  it('a mirrored image is not identified as the same marker (orientation check works)', () => {
    const marker = floorMarker([0, 0, -0.5], 0);
    const view = camera([0, 0.8, 0], [0, 0, -0.5]);
    const img = renderMarker(view, marker, 7);
    const flipped = new Uint8ClampedArray(img.length);
    for (let v = 0; v < K.height; v++) flipped.set(img.subarray(v * K.width * 4, (v + 1) * K.width * 4), (K.height - 1 - v) * K.width * 4);
    expect(new MarkerDetector().detect(K.width, K.height, flipped).some((d) => d.id === 7)).toBe(false);
  });
});

describe.skipIf(!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env['PROBE'])('detection range probe (PROBE=1)', () => {
  it('prints detection vs distance', () => {
    for (const size of [0.15, 0.2]) {
      SIZE = size;
      for (const ahead of [0.3, 0.5, 0.7, 0.9, 1.1, 1.3]) {
        for (const h of [1.0, 1.3]) {
          const marker = floorMarker([0, 0, -ahead], 0.4);
          const view = camera([0, h, 0], [0, 0, -ahead]);
          const ok = new MarkerDetector().detect(K.width, K.height, renderMarker(view, marker, 7)).some((d) => d.id === 7);
          console.log(`size=${size} h=${h} ahead=${ahead} dist=${Math.hypot(h, ahead).toFixed(2)} ${ok ? 'OK' : 'miss'}`);
        }
      }
    }
    SIZE = 0.15;
  });
});
