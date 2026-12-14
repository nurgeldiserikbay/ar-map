import { describe, expect, it } from 'vitest';
import { dilateMask, moverClasses, moverMask, onMover, stripMovers } from '../src/movers.ts';
import { DESC_WORDS } from '../src/descriptor.ts';
import type { PlacePrint } from '../src/place-print.ts';

describe('movers', () => {
  it('classes by label, category mask to mover mask', () => {
    const labels = ['background', 'aeroplane', 'chair', 'person', 'sofa', 'dog'];
    const mv = moverClasses(labels);
    expect(mv).toEqual([false, true, false, true, false, true]);
    const m = moverMask([0, 2, 3, 4, 5, 0], 3, 2, mv);
    expect(Array.from(m.data)).toEqual([0, 0, 1, 0, 1, 0]);
  });

  it('dilate and lookup by fraction of the picture', () => {
    const data = new Uint8Array(10 * 10);
    data[55] = 1;
    const d = dilateMask({ w: 10, h: 10, data }, 1);
    expect(d.data.reduce((a, v) => a + v, 0)).toBe(9);
    expect(onMover(d, 400, 400, 640, 640)).toBe(true); // cell (6, 6)
    expect(onMover(d, 100, 100, 640, 640)).toBe(false);
    expect(onMover(d, NaN, 1, 640, 640)).toBe(false);
  });

  it('strips print corners on movers, keeps descriptors aligned', () => {
    const n = 4;
    const p: PlacePrint = {
      version: 'place-print-v0',
      K: { fx: 300, fy: 300, cx: 160, cy: 120 } as PlacePrint['K'],
      camFromMap: { R: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] } as unknown as PlacePrint['camFromMap'],
      pts: Float32Array.from([10, 10, 300, 100, 20, 200, 310, 230]),
      desc: Uint32Array.from({ length: n * DESC_WORDS }, (_, i) => Math.floor(i / DESC_WORDS)),
    };
    const data = new Uint8Array(32 * 24);
    for (let y = 0; y < 24; y++) for (let x = 24; x < 32; x++) data[y * 32 + x] = 1;
    const s = stripMovers(p, { w: 32, h: 24, data }, 320, 240);
    expect(s.removed).toBe(2);
    expect(Array.from(s.pts)).toEqual([10, 10, 20, 200]);
    expect(s.desc[DESC_WORDS]).toBe(2);
  });
});
