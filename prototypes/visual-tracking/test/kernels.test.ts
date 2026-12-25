/**
 * The fast forms of the per-frame kernels against their plain definitions: the blur and the
 * corner detector must be equal to the last bit (the C++ core is held to the same numbers),
 * the gyroscope integral up to rounding.
 */
import { describe, expect, it } from 'vitest';
import { CORNER_MIN_SCORE_DARK, cornerMinScore, detectCorners, noiseSigma, occupancy, shiTomasi } from '../src/features.ts';
import { logSO3, mmul, mT, vnorm } from '../src/geometry.ts';
import { TileBlur, blur121, makeGray, type Gray } from '../src/image.ts';
import { DESC_REACH, canDescribe, describe as brief } from '../src/descriptor.ts';
import { GyroIntegral, ImuBuffer } from '../src/imu.ts';
import { simulateImu } from '../sim/imu.ts';
import { scenario } from '../sim/scenarios.ts';

function rng(a: number): () => number {
  return () => {
    a = (a * 1103515245 + 12345) & 0x7fffffff;
    return a / 0x7fffffff;
  };
}

/** Blocks of random brightness plus noise: corners of every strength. */
function image(w: number, h: number, seed: number): Gray {
  const r = rng(seed);
  const g = makeGray(w, h);
  const blocks = Array.from({ length: 400 }, () => r() * 255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) g.d[y * w + x] = blocks[(((y / 11) | 0) * 31 + ((x / 13) | 0)) % 400]! + 4 * r();
  return g;
}

/** [1 2 1]/4 with the edge pixel repeated, written from the definition. */
function blurPlain(src: Gray, passes: number): Gray {
  let cur = src;
  for (let p = 0; p < passes; p++) {
    const at = (g: Gray, x: number, y: number) => g.d[Math.min(g.h - 1, Math.max(0, y)) * g.w + Math.min(g.w - 1, Math.max(0, x))]!;
    const row = makeGray(src.w, src.h);
    const col = makeGray(src.w, src.h);
    for (let y = 0; y < src.h; y++) for (let x = 0; x < src.w; x++) row.d[y * src.w + x] = (at(cur, x - 1, y) + 2 * at(cur, x, y) + at(cur, x + 1, y)) / 4;
    for (let y = 0; y < src.h; y++) for (let x = 0; x < src.w; x++) col.d[y * src.w + x] = (at(row, x, y - 1) + 2 * at(row, x, y) + at(row, x, y + 1)) / 4;
    cur = col;
  }
  return cur;
}

describe('blur121', () => {
  it('equals the definition, with new, reused and in-place output, also after another size', () => {
    for (const [w, h] of [[97, 61], [40, 80], [97, 61]] as const) {
      const g = image(w, h, w);
      const want = blurPlain(g, 2);
      expect(blur121(g, 2).d).toEqual(want.d);
      const out = makeGray(w, h);
      expect(blur121(g, 2, out)).toBe(out);
      expect(out.d).toEqual(want.d);
      const same = { w, h, d: g.d.slice() };
      expect(blur121(same, 2, same).d).toEqual(want.d);
    }
  });
});

describe('TileBlur', () => {
  it('equals blur121 wherever it was asked for, on every frame', () => {
    const t = new TileBlur();
    for (const [w, h, seed] of [[97, 61, 1], [97, 61, 2], [64, 96, 3], [33, 35, 4]] as const) {
      const g = image(w, h, seed);
      const want = blur121(g, 2);
      const r = rng(seed);
      t.start(g);
      for (let k = 0; k < 12; k++) {
        const x = r() * (w - 1);
        const y = r() * (h - 1);
        const rx = r() * 12;
        const ry = r() * 12;
        const out = t.around(x, y, rx, ry);
        for (let j = Math.max(0, Math.ceil(y - ry)); j <= Math.min(h - 1, y + ry); j++)
          for (let i = Math.max(0, Math.ceil(x - rx)); i <= Math.min(w - 1, x + rx); i++) if (out.d[j * w + i] !== want.d[j * w + i]) throw new Error(`${w}x${h} (${i}, ${j}): ${out.d[j * w + i]} ≠ ${want.d[j * w + i]}`);
      }
      expect(t.all().d).toEqual(want.d);
    }
  });

  it('covers everything a descriptor reads (DESC_REACH)', () => {
    const g = image(160, 120, 5);
    const full = blur121(g, 2);
    const r = rng(9);
    for (let k = 0; k < 200; k++) {
      const x = r() * 159;
      const y = r() * 119;
      if (!canDescribe(g, x, y)) continue;
      const t = new TileBlur();
      t.start(g);
      expect(brief(t.around(x, y, DESC_REACH), x, y)).toEqual(brief(full, x, y));
    }
  });
});

describe('detectCorners', () => {
  it('scoring only the free cells gives the corners of the full score map', () => {
    for (const [w, h, cell] of [[160, 120, 12], [121, 163, 17], [160, 120, 24]] as const) {
      const g = image(w, h, cell);
      const full = shiTomasi(g);
      const all = detectCorners(g, { cell }, full);
      expect(all.length).toBeGreaterThan(10);
      expect(detectCorners(g, { cell })).toEqual(all);
      const occupied = occupancy(w, h, cell, all.filter((_, i) => i % 3 !== 0));
      const o = { cell, occupied, border: 10, max: 20 };
      expect(detectCorners(g, o)).toEqual(detectCorners(g, o, full));
    }
  });

  it('the threshold follows the light: unchanged in good light, k² lower in a dim image, never below the noise', () => {
    const lit = (v: number) => {
      const g = makeGray(70, 50);
      g.d.fill(v);
      return g;
    };
    for (const v of [90, 128, 255]) expect(cornerMinScore(lit(v), 90)).toBe(60);
    expect(cornerMinScore(lit(45), 90)).toBeCloseTo(15, 10);
    expect(cornerMinScore(lit(45), 90, 40)).toBeCloseTo(10, 10);
    expect(cornerMinScore(lit(5), 90)).toBe(CORNER_MIN_SCORE_DARK);
    expect(cornerMinScore(lit(5), 0)).toBe(60); // off
  });

  it('the threshold stays above the sensor noise of a dark blank wall, and never above the usual one', () => {
    for (const [sigma, seed] of [[2, 1], [3, 2], [5, 3], [9, 4]] as const) {
      const r = rng(seed);
      const g = makeGray(320, 240);
      for (let i = 0; i < g.d.length; i++) g.d[i] = Math.round(40 + sigma * Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r()));
      const min = cornerMinScore(g, 60);
      expect(min).toBeLessThanOrEqual(60);
      expect(noiseSigma(g)).toBeGreaterThan(0.85 * sigma);
      expect(noiseSigma(g)).toBeLessThan(1.15 * sigma);
      if (sigma <= 5) expect(detectCorners(g, { cell: 16, minScore: min, max: 999, border: 10 }).length).toBeLessThan(3);
    }
  });
});

describe('GyroIntegral', () => {
  it('equals ImuBuffer.integrateGyro, also across and beyond the ends of the buffer', () => {
    const buf = new ImuBuffer(1e9);
    for (const s of simulateImu(scenario('walk-1m').traj)) buf.push(s);
    const S = buf.samples;
    const g = new GyroIntegral(S);
    const t0 = S[0]!.tMs;
    const t1 = buf.last!.tMs;
    const r = rng(7);
    const spans: [number, number][] = [
      [t0 - 90, t0 - 30], [t0 - 40, t0 + 200], [t1 - 200, t1 + 40], [t1 + 5, t1 + 50], // held readings
      [S[10]!.tMs, S[40]!.tMs], [S[10]!.tMs, S[11]!.tMs], [S[10]!.tMs + 1, S[10]!.tMs + 3], [S[5]!.tMs, S[5]!.tMs],
    ];
    for (let i = 0; i < 300; i++) {
      const a = t0 - 50 + r() * (t1 - t0);
      spans.push([a, a + r() * 600]);
    }
    for (const [a, b] of spans) {
      const d = mmul(mT(buf.integrateGyro(a, b)!), g.between(a, b)!);
      expect(vnorm(logSO3(d))).toBeLessThan(1e-7);
    }
    expect(g.between(5, 4)).toBeNull();
    expect(new GyroIntegral([]).between(0, 1)).toBeNull();
  });
});
