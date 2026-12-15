/**
 * Golden vectors for engine ports of hand occlusion (Unity C#: sdk/unity CoreTests
 * HandVectorTests). One 64 × 48 segmenter mask (a hand from the bottom edge, a person far
 * away, a blob at the left edge, noise), a depth function both sides compute the same way
 * (see depthAt), and the expected blobs, depths, picks, painted masks and cards.
 * Regenerate after an intended change: UPDATE_VECTORS=1 npx vitest run test/hand-vectors.test.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blobDepths, categoryToMask, foregroundClasses, HandOcclusion, maskBlobs, occluderCard, paintMask, pickOccluders } from '../src/hand-occluder.ts';

const FILE = join(import.meta.dirname, '..', '..', '..', 'sdk', 'vectors', 'hand-occlusion-v0.json');
const W = 64, H = 48;
const r9 = (x: number) => (Number.isNaN(x) ? null : Math.round(x * 1e9) / 1e9 + 0);

function mask(): Uint8Array {
  const m = new Uint8Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const hand = (x >= 36 && x < 46 && y >= 30) || (x - 41) ** 2 + (y - 28) ** 2 < 36;
      const person = x >= 20 && x < 26 && y >= 8 && y < 22;
      const left = x < 4 && y >= 10 && y < 20;
      const noise = x >= 55 && x < 57 && y >= 5 && y < 6;
      m[y * W + x] = hand || person || left || noise ? 1 : 0;
    }
  return m;
}

/** Same formula in C#: the hand (lower part) is near, the left strip unknown, the rest far. */
function depthAt(u: number, v: number): number {
  if (v > 0.55) return 0.35 + 0.1 * u;
  if (u < 0.1) return 0;
  return 2.5 + 0.2 * v;
}

const b64 = (a: Uint8Array) => Buffer.from(a).toString('base64');

function build() {
  const m = mask();
  const blobs = maskBlobs(m, W, H);
  const depths = blobDepths(blobs, W, H, depthAt);
  const withDepth = pickOccluders(blobs, depths);
  const noDepth = pickOccluders(blobs, null);
  const idx = (keep: typeof blobs) => keep.map((b) => blobs.indexOf(b));
  // Over time: no depth phone, then a phone with depth; lifetime stretched by a slow segmenter.
  const ho = new HandOcclusion();
  const timeline: unknown[] = [];
  const at = (t: number, what: string) => {
    const f = ho.current(t);
    timeline.push({ t, what, frame: f && { blobs: f.blobs, distanceM: r9(f.distanceM), mask: b64(f.mask) } });
  };
  ho.pushMask(m, W, H, 1000, 900, 200);
  at(1000, 'mask, no depth yet');
  at(1600, 'expired: lifetime max(450, 200 + 2 × 100)');
  ho.pushDepth(depthAt, 1700);
  at(1700, 'late depth reading does not revive an expired mask');
  ho.pushMask(m, W, H, 1800, 1500, 200);
  at(1800, 'mask with depth phone: waits for depth');
  ho.pushDepth(depthAt, 1810);
  at(1810, 'depth arrived');
  at(2600, 'still alive: 200 + 2 × 300 = 800');
  at(2700, 'expired');
  ho.clear();
  at(2700, 'cleared');
  const labels = ['background', 'aeroplane', 'cat', 'person', 'dog'];
  const fgDeep = foregroundClasses(labels);
  const fgSelfie = foregroundClasses(['background', 'hair', 'body']);
  return {
    version: 'hand-occlusion-v0',
    width: W,
    height: H,
    mask: b64(m),
    blobs: blobs.map((b) => ({ size: b.cells.length, first: b.cells[0], fromEdge: b.fromEdge, probes: b.probes })),
    depths: depths.map(r9),
    withDepth: { keep: idx(withDepth.keep), distanceM: r9(withDepth.distanceM), painted: b64(paintMask(withDepth.keep, W, H)) },
    noDepth: { keep: idx(noDepth.keep), distanceM: r9(noDepth.distanceM), painted: b64(paintMask(noDepth.keep, W, H, 2)) },
    timeline,
    classes: { labels, deeplab: fgDeep, selfie: fgSelfie, mask: Array.from(categoryToMask([0, 3, 2, 1, 4, 3], fgDeep)) },
    cards: [occluderCard(0.45, 0.6, 0.8), occluderCard(0.02, 0.6, 0.8)].map((c) => ({ distanceM: r9(c.distanceM), widthM: r9(c.widthM), heightM: r9(c.heightM) })),
  };
}

describe('hand occlusion golden vectors', () => {
  it('match the committed file (sdk/vectors/hand-occlusion-v0.json)', () => {
    const now = build();
    expect(now.withDepth.keep.length).toBeGreaterThan(0);
    if (process.env.UPDATE_VECTORS) writeFileSync(FILE, JSON.stringify(now) + '\n');
    expect(JSON.parse(readFileSync(FILE, 'utf8'))).toEqual(now);
  });
});
