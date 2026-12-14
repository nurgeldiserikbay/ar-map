import { describe, expect, it } from 'vitest';
import { boxCorners, floorShadow, shadowSettings } from '../src/light-shadow.ts';
import type { LightEstimate } from '../src/light-estimate.ts';

const est = (main: LightEstimate['main'], intensity = 0.5): LightEstimate => ({
  intensity,
  color: [1, 1, 1],
  main,
  environment: Array.from({ length: 9 }, () => [0, 0, 0] as [number, number, number]),
  coverage: 0.6,
  frames: 50,
});

describe('shadows from the light estimate', () => {
  it('without a confident main light: soft contact shadow straight down', () => {
    for (const e of [est(null), est({ dir: [0.6, 0.6, 0], contrast: 3, confidence: 0.2 }), est({ dir: [0, -1, 0], contrast: 3, confidence: 0.9 })]) {
      const s = shadowSettings(e);
      expect(s.directional).toBe(false);
      expect(s.shineDir).toEqual([0, -1, 0]);
      expect(s.softness).toBeGreaterThan(0.7);
    }
  });

  it('a strong window gives a directional, darker and crisper shadow pointing away from it', () => {
    const s = shadowSettings(est({ dir: [0.8, 0.5, 0], contrast: 5, confidence: 0.9 }));
    expect(s.directional).toBe(true);
    expect(s.shineDir[0]).toBeLessThan(-0.5);
    expect(s.shineDir[1]).toBeLessThan(0);
    const soft = shadowSettings(est(null));
    expect(s.strength).toBeGreaterThan(soft.strength);
    expect(s.softness).toBeLessThan(soft.softness);
    expect(shadowSettings(est(null, 0.05)).strength).toBeLessThan(soft.strength);
  });

  it('a light near the horizon is raised to 20°', () => {
    const s = shadowSettings(est({ dir: [1, 0.05, 0], contrast: 4, confidence: 1 }));
    expect((Math.asin(-s.shineDir[1]) * 180) / Math.PI).toBeCloseTo(20, 5);
  });

  it('floor shadow of a box: under it straight down, stretched away from a 45° light', () => {
    const box = boxCorners([0, 0, 0], [1, 1, 1]);
    const down = floorShadow(box, [0, -1, 0]);
    expect(down.length).toBe(4);
    const xs = (h: [number, number][]) => h.map((p) => p[0]);
    expect(Math.min(...xs(down))).toBeCloseTo(0);
    expect(Math.max(...xs(down))).toBeCloseTo(1);
    const s = Math.SQRT1_2;
    const slant = floorShadow(box, [s, -s, 0]);
    expect(Math.max(...xs(slant))).toBeCloseTo(2);
    expect(Math.min(...xs(slant))).toBeCloseTo(0);
    expect(floorShadow(box, [0, 1, 0])).toEqual([]);
    const grown = floorShadow(box, [0, -1, 0], 0, 0.1);
    expect(Math.max(...xs(grown))).toBeGreaterThan(1.05);
    expect(Math.min(...xs(grown))).toBeLessThan(-0.05);
  });
});
