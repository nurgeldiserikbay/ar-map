/**
 * Golden vectors for engine ports of the marker detector and marker pose (Unity C#:
 * sdk/unity CoreTests ArucoVectorTests). Small synthetic RGBA scenes (gzip + base64) with
 * printed ARUCO_MIP_36h12 markers — frontal, oblique and spun, two at once, noisy and
 * blurred, one with a flipped bit, and distractor squares only — and what js-aruco2
 * (through MarkerDetector) and markerPoseFromCorners return for them.
 * Regenerate after an intended change: UPDATE_VECTORS=1 npx vitest run test/aruco-vectors.test.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { markerGrid, MarkerDetector } from '../src/detector.ts';
import { compose, invert, qRotate, type Pose, type Vec3 } from '../src/math.ts';
import { markerPoseFromCorners, type Intrinsics } from '../src/pose.ts';
import { lookAt, markerOnPlane } from './helpers.ts';

const FILE = join(import.meta.dirname, '..', '..', '..', 'sdk', 'vectors', 'aruco-v0.json');
const K: Intrinsics = { fx: 220, fy: 220, cx: 120, cy: 90, width: 240, height: 180 };
const SIZE = 0.15;
const r9 = (x: number) => Math.round(x * 1e9) / 1e9 + 0;

interface Placed { id: number; pose: Pose; flip?: [number, number] }

/** Deterministic LCG in [0, 1). */
function lcg(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

/** Ray-cast render of markers (with white quiet zone) and grey distractor squares on a tinted background. */
function render(view: Pose, markers: Placed[], opts: { noise?: number; blur?: boolean; squares?: Pose[]; seed?: number } = {}): Uint8Array {
  const W = K.width, H = K.height;
  const grey = new Float64Array(W * H);
  const planes = [
    ...markers.map((m) => {
      const g = markerGrid(m.id);
      if (m.flip) g[m.flip[0]]![m.flip[1]] = 1 - g[m.flip[0]]![m.flip[1]]!;
      return { pose: m.pose, grid: g as number[][] | null };
    }),
    ...(opts.squares ?? []).map((pose) => ({ pose, grid: null })),
  ];
  for (let v = 0; v < H; v++)
    for (let u = 0; u < W; u++) {
      const dv: Vec3 = [(u + 0.5 - K.cx) / K.fx, -(v + 0.5 - K.cy) / K.fy, -1];
      let best = Infinity, g = 140 + 30 * (u / W);
      for (const p of planes) {
        const mv = compose(invert(p.pose), view);
        const o = mv.t, d = qRotate(mv.q, dv);
        if (Math.abs(d[2]) < 1e-12) continue;
        const lam = -o[2] / d[2];
        if (!(lam > 0) || lam >= best) continue;
        const x = o[0] + lam * d[0], y = o[1] + lam * d[1], h = SIZE / 2;
        if (p.grid) {
          const n = p.grid.length, quiet = (3 * SIZE) / n; // paper margin around the printed quiet zone
          if (Math.abs(x) <= h && Math.abs(y) <= h) {
            const c = Math.min(n - 1, Math.floor(((x + h) / SIZE) * n));
            const r = Math.min(n - 1, Math.floor(((h - y) / SIZE) * n));
            best = lam; g = p.grid[r]![c] ? 230 : 25;
          } else if (Math.abs(x) <= h + quiet && Math.abs(y) <= h + quiet) { best = lam; g = 230; }
        } else if (Math.abs(x) <= h && Math.abs(y) <= h) { best = lam; g = 40; }
      }
      grey[v * W + u] = g;
    }
  let out = grey;
  if (opts.blur) {
    out = new Float64Array(W * H);
    for (let v = 0; v < H; v++)
      for (let u = 0; u < W; u++) {
        let s = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const x = u + dx, y = v + dy;
          if (x >= 0 && y >= 0 && x < W && y < H) { s += grey[y * W + x]!; n++; }
        }
        out[v * W + u] = s / n;
      }
  }
  const rnd = lcg(opts.seed ?? 1);
  const rgba = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const g = out[i]! + (opts.noise ? (rnd() - 0.5) * 2 * opts.noise : 0);
    const c = (x: number) => Math.max(0, Math.min(255, Math.round(x)));
    rgba[i * 4] = c(g * 1.05); rgba[i * 4 + 1] = c(g); rgba[i * 4 + 2] = c(g * 0.9); rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

const wall = (x: number, y: number, spin = 0) => markerOnPlane([x, y, 0], [0, 0, 1], spin);

function scenes() {
  const front = lookAt([0, 0, 0.7], [0, 0, 0]);
  return [
    { name: 'frontal', rgba: render(front, [{ id: 0, pose: wall(0, 0) }]) },
    { name: 'oblique-spun', rgba: render(lookAt([0.45, 0.1, 0.5], [0, 0, 0]), [{ id: 17, pose: wall(0, 0, 0.5) }]) },
    { name: 'two', rgba: render(lookAt([0, 0, 0.9], [0, 0, 0]), [{ id: 3, pose: wall(-0.13, 0, 0) }, { id: 249, pose: wall(0.13, 0.02, 3.1) }]) },
    { name: 'noisy-blurred', rgba: render(lookAt([-0.2, -0.15, 0.6], [0, 0, 0]), [{ id: 42, pose: wall(0, 0, -1.2) }], { noise: 18, blur: true, seed: 7 }) },
    { name: 'flipped-bit', rgba: render(front, [{ id: 5, pose: wall(0, 0, 0.2), flip: [3, 4] }]) },
    { name: 'distractors', rgba: render(lookAt([0, 0, 0.8], [0, 0, 0]), [], { squares: [wall(-0.12, 0), wall(0.1, 0.05, 0.4)], noise: 6, seed: 3 }) },
  ];
}

/** gzip whose header does not depend on the system: zlib writes its own OS byte (3 on Linux, 10 on Windows). */
function gzipBase64(bytes: Uint8Array): string {
  const z = gzipSync(Buffer.from(bytes), { level: 9 });
  z[9] = 3;
  return z.toString('base64');
}

function build() {
  const det = new MarkerDetector();
  const flipCv: Pose = { t: [0, 0, 0], q: [1, 0, 0, 0] };
  return {
    note: 'Golden vectors for engine ports of the printed-marker detector (js-aruco2 2.0.0, ARUCO_MIP_36h12, maxHammingDistance 2) and markerPoseFromCorners. Images: RGBA rows top→bottom, gzip+base64. Pose: CV camera (x right, y down, z forward) ← marker. Generated by prototypes/marker-core/test/aruco-vectors.test.ts.',
    intrinsics: K,
    markerSizeM: SIZE,
    scenes: scenes().map((s) => ({
      name: s.name,
      width: K.width,
      height: K.height,
      rgbaGzipBase64: gzipBase64(s.rgba),
      markers: det.detect(K.width, K.height, s.rgba).map((m) => {
        const p = markerPoseFromCorners(K, m.corners, SIZE);
        const cv = compose(flipCv, p.cameraFromMarker);
        return {
          id: m.id,
          hammingDistance: m.hammingDistance,
          corners: m.corners.map((c) => [c.x, c.y]),
          cvFromMarker: { t: cv.t.map(r9), q: cv.q.map(r9) },
          reprojRmsPx: r9(p.reprojRmsPx),
        };
      }),
    })),
  };
}

describe('aruco vectors', () => {
  it('match the checked-in file', () => {
    const v = build();
    // Sanity: what each scene is for.
    const ids = v.scenes.map((s) => s.markers.map((m) => m.id).sort((a, b) => a - b));
    expect(ids).toEqual([[0], [17], [3, 249], [42], [5], []]);
    expect(v.scenes[4]!.markers[0]!.hammingDistance).toBe(1);
    // gzip round trip
    expect(Buffer.from(gunzipSync(Buffer.from(v.scenes[0]!.rgbaGzipBase64, 'base64'))).length).toBe(K.width * K.height * 4);
    const text = JSON.stringify(v, null, 1) + '\n';
    if (process.env.UPDATE_VECTORS) writeFileSync(FILE, text);
    expect(JSON.parse(readFileSync(FILE, 'utf8'))).toEqual(JSON.parse(text));
  });
});
