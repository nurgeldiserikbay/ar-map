/** MarkerDetector gives js-aruco2 typed work images; the detections must be the library's own. */
import aruco from 'js-aruco2';
import { describe, expect, it } from 'vitest';
import { DICTIONARY, MarkerDetector, markerGrid } from '../src/detector.ts';

type Lib = { AR: { Detector: new (c: object) => { detectImage(w: number, h: number, d: Uint8ClampedArray): { id: number; corners: { x: number; y: number }[]; hammingDistance: number }[] } } };

/** Markers on noisy grey, rotated and scaled, RGBA. */
function picture(w: number, h: number, marks: { id: number; x: number; y: number; side: number; deg: number }[], seed: number): Uint8ClampedArray {
  let a = seed;
  const rnd = () => ((a = (a * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const px = new Uint8ClampedArray(w * h * 4);
  const grids = marks.map((m) => markerGrid(m.id));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 170 + 25 * Math.sin(x / 17) * Math.cos(y / 23);
      marks.forEach((m, k) => {
        const c = Math.cos((m.deg * Math.PI) / 180);
        const s = Math.sin((m.deg * Math.PI) / 180);
        const u = (c * (x - m.x) + s * (y - m.y)) / m.side + 0.5;
        const t = (-s * (x - m.x) + c * (y - m.y)) / m.side + 0.5;
        const n = grids[k]!.length;
        if (u >= 0 && u < 1 && t >= 0 && t < 1) v = grids[k]![Math.floor(t * n)]![Math.floor(u * n)] ? 215 : 35;
      });
      v += 6 * (rnd() - 0.5);
      px.set([v, v * 0.97, v * 1.02, 255], (y * w + x) * 4);
    }
  }
  return px;
}

describe('MarkerDetector work buffers', () => {
  it('finds exactly what the library finds with its own arrays, also when the frame size changes', () => {
    const mine = new MarkerDetector();
    let found = 0;
    for (const [w, h, seed] of [[320, 240, 1], [240, 320, 2], [320, 240, 3], [160, 120, 4]] as const) {
      const img = picture(w, h, [{ id: 7, x: w * 0.35, y: h * 0.4, side: h * 0.3, deg: 12 * seed }, { id: 23, x: w * 0.75, y: h * 0.7, side: h * 0.25, deg: -20 * seed }], seed);
      const lib = new (aruco as unknown as Lib).AR.Detector({ dictionaryName: DICTIONARY, maxHammingDistance: 2 });
      const want = lib.detectImage(w, h, img).map((m) => ({ id: m.id, corners: m.corners.map((c) => ({ x: c.x, y: c.y })), hammingDistance: m.hammingDistance }));
      expect(mine.detect(w, h, img)).toEqual(want);
      expect(mine.detect(w, h, img)).toEqual(want);
      found += want.length;
    }
    expect(found).toBeGreaterThanOrEqual(6);
  });
});
