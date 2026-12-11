/**
 * Synthetic camera video (Y4M) for Chromium's fake capture device: a printed
 * marker on the floor rendered by ray casting (marker-core/test/helpers.ts),
 * seen by a slowly moving camera. Ground truth is known exactly.
 */
import { writeFileSync } from 'node:fs';
import { markerGrid } from '../../marker-core/src/detector.ts';
import { apply, invert, norm, type Pose, type Vec3 } from '../../marker-core/src/math.ts';
import { lookAt, markerOnPlane, renderMarker } from '../../marker-core/test/helpers.ts';

export const FAKE = {
  width: 640,
  height: 480,
  f: 500,
  markerId: 0,
  sizeM: 0.17,
  frames: 30,
  marker: markerOnPlane([0, 0, -0.6], [0, 1, 0], 0.3),
  view: (i: number): Pose => lookAt([0.15 * Math.sin(i / 5), 1.0, 0.1 * Math.cos(i / 5)], [0, 0, -0.6]),
};

export const trueHfovDeg = () => (2 * Math.atan(FAKE.width / 2 / FAKE.f) * 180) / Math.PI;

/** Camera→marker distances over the clip, metres. */
export function trueDistances(): number[] {
  return Array.from({ length: FAKE.frames }, (_, i) => norm(apply(invert(FAKE.view(i)), FAKE.marker.t) as Vec3));
}

export function writeY4m(path: string): void {
  const { width: W, height: H } = FAKE;
  const K = { fx: FAKE.f, fy: FAKE.f, cx: W / 2, cy: H / 2, width: W, height: H };
  const grid = markerGrid(FAKE.markerId);
  const parts: Buffer[] = [Buffer.from(`YUV4MPEG2 W${W} H${H} F15:1 Ip A1:1 C420jpeg\n`)];
  for (let i = 0; i < FAKE.frames; i++) {
    const rgba = renderMarker(K, FAKE.view(i), FAKE.marker, FAKE.sizeM, grid);
    const y = Buffer.alloc(W * H);
    for (let p = 0; p < W * H; p++) y[p] = rgba[p * 4]!;
    parts.push(Buffer.from('FRAME\n'), y, Buffer.alloc((W / 2) * (H / 2) * 2, 128));
  }
  writeFileSync(path, Buffer.concat(parts));
}
