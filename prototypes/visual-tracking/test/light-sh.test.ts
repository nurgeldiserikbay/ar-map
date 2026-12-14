import { describe, expect, it } from 'vitest';
import { shEvaluate, shFromSamples, shIrradiance, shToLeftHanded } from '../src/light-sh.ts';
import type { Vec3 } from '../src/geometry.ts';

function fib(n: number): Vec3[] {
  const ga = Math.PI * (3 - Math.sqrt(5));
  return Array.from({ length: n }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(1 - y * y);
    return [Math.cos(ga * i) * r, y, Math.sin(ga * i) * r] as Vec3;
  });
}

describe('spherical harmonics light', () => {
  const dirs = fib(256);
  it('a uniform environment is reproduced and gives irradiance π·L', () => {
    const sh = shFromSamples(dirs, dirs.map(() => [0.5, 0.4, 0.3]));
    const v = shEvaluate(sh, [0, 1, 0]);
    expect(v[0]).toBeCloseTo(0.5, 2);
    expect(v[2]).toBeCloseTo(0.3, 2);
    expect(shEvaluate(shIrradiance(sh), [1, 0, 0])[0]).toBeCloseTo(Math.PI * 0.5, 2);
  });

  it('sky above, dark floor: up is bright, irradiance on an upward face matches the integral', () => {
    const sh = shFromSamples(dirs, dirs.map((d) => (d[1] > 0 ? [1, 1, 1] : [0, 0, 0])));
    expect(shEvaluate(sh, [0, 1, 0])[0]).toBeGreaterThan(0.9);
    expect(shEvaluate(sh, [0, -1, 0])[0]).toBeLessThan(0.1);
    // Exact irradiance of an upward face under a bright upper hemisphere: π.
    expect(shEvaluate(shIrradiance(sh), [0, 1, 0])[0]).toBeCloseTo(Math.PI, 1);
  });

  it('unseen directions take the mean of the seen ones', () => {
    const sh = shFromSamples(dirs, dirs.map((d) => (d[0] > 0.5 ? [0.8, 0.8, 0.8] : null)));
    expect(shEvaluate(sh, [-1, 0, 0])[0]).toBeCloseTo(0.8, 2);
  });

  it('left-handed: the same radiance at the mirrored direction', () => {
    const sh = shFromSamples(dirs, dirs.map((d) => (d[2] > 0.3 && d[1] > 0 ? [1, 1, 1] : [0.1, 0.1, 0.1])));
    const d: Vec3 = [0.3, 0.5, 0.81];
    expect(shEvaluate(shToLeftHanded(sh), [d[0], d[1], -d[2]])[0]).toBeCloseTo(shEvaluate(sh, d)[0], 6);
  });
});
