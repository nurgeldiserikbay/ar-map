import { describe, expect, it } from 'vitest';
import { HandOcclusion, categoryToMask, foregroundClasses, maskBlobs, occluderCard, paintMask, pickOccluders } from '../src/hand-occluder.ts';

const W = 64;
const H = 48;
/** A hand coming up from the bottom edge (x 10..19, y 30..47) and a person far away in the middle (x 40..49, y 10..25). */
function scene(): Uint8Array {
  const m = new Uint8Array(W * H);
  for (let y = 30; y < H; y++) for (let x = 10; x < 20; x++) m[y * W + x] = 1;
  for (let y = 10; y < 26; y++) for (let x = 40; x < 50; x++) m[y * W + x] = 1;
  m[5 * W + 5] = 1; // noise
  return m;
}
const depth = (u: number, v: number) => (u < 0.4 && v > 0.55 ? 0.4 : u > 0.55 && v < 0.6 ? 3.0 : NaN);

describe('hand occluder', () => {
  it('splits the mask into blobs, drops noise, marks edge blobs', () => {
    const b = maskBlobs(scene(), W, H);
    expect(b.length).toBe(2);
    expect(b.map((x) => x.cells.length).sort()).toEqual([160, 180]);
    const hand = b.find((x) => x.cells.length === 180)!;
    const far = b.find((x) => x.cells.length === 160)!;
    expect(hand.fromEdge).toBe(true);
    expect(far.fromEdge).toBe(false);
    expect(hand.probes.length).toBe(20);
  });

  it('without depth keeps only edge blobs at arm length', () => {
    const r = pickOccluders(maskBlobs(scene(), W, H), null);
    expect(r.keep.length).toBe(1);
    expect(r.keep[0]!.fromEdge).toBe(true);
    expect(r.distanceM).toBeCloseTo(0.45);
  });

  it('with depth keeps near blobs and drops a far person', () => {
    const o = new HandOcclusion();
    o.pushMask(scene(), W, H, 0);
    expect(o.current(10)?.blobs).toBe(1); // no depth yet: edge rule
    o.pushDepth(depth, 20);
    o.pushMask(scene(), W, H, 30);
    expect(o.current(30)).toBeNull(); // phone has depth: wait for the reading
    o.pushDepth(depth, 40);
    const f = o.current(50)!;
    expect(f.blobs).toBe(1);
    expect(f.distanceM).toBeCloseTo(0.4);
    expect(f.mask[40 * W + 15]).toBe(255);
    expect(f.mask[15 * W + 45]).toBe(0);
  });

  it('a near blob not at the edge counts with depth (someone leaning in)', () => {
    const r = pickOccluders(maskBlobs(scene(), W, H), [0.4, 0.9].reverse());
    expect(r.keep.length).toBe(2);
    expect(r.distanceM).toBeCloseTo(0.9);
  });

  it('mask expires, longer on a slow segmenter', () => {
    const o = new HandOcclusion();
    o.pushMask(scene(), W, H, 1000);
    expect(o.current(1400)).not.toBeNull();
    expect(o.current(1500)).toBeNull();
    o.pushMask(scene(), W, H, 2000, 1600, 300); // 400 ms latency, every 300 ms
    expect(o.current(3000)).not.toBeNull();
    expect(o.current(3200)).toBeNull();
    o.clear();
    expect(o.current(2001)).toBeNull();
  });

  it('paint grows the blob by a cell', () => {
    const b = maskBlobs(scene(), W, H);
    const p = paintMask([b.find((x) => x.fromEdge)!], W, H);
    expect(p[29 * W + 9]).toBe(255);
    expect(p[28 * W + 9]).toBe(0);
  });

  it('labels and card', () => {
    expect(foregroundClasses(['background', 'aeroplane', 'cat', 'person'])).toEqual([false, false, true, true]);
    expect(foregroundClasses(['background', 'hand'])).toEqual([false, true]);
    expect(Array.from(categoryToMask([0, 2, 3, 1], [false, false, true, true]))).toEqual([0, 1, 1, 0]);
    const c = occluderCard(0.5, 0.5, 0.375);
    expect(c.widthM).toBeCloseTo(0.7);
    expect(c.heightM).toBeCloseTo(0.525);
    expect(occluderCard(0.01, 1, 1, 0.1).distanceM).toBeCloseTo(0.15);
  });
});
