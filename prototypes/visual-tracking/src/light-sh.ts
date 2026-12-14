/**
 * Environment light as 2nd-order spherical harmonics (9 coefficients per
 * colour channel), the form engines take for ambient / irradiance lighting
 * (Babylon SphericalPolynomial/SphericalHarmonics, Unity SphericalHarmonicsL2,
 * three.js LightProbe).
 *
 * Built from radiance samples over directions (the light estimator's 32
 * directions in the map frame). Directions never seen are filled with the
 * mean of the seen ones, so a half-scanned room gives a soft, plausible
 * environment instead of a black hemisphere.
 *
 * Basis and order: the real SH basis Y00, Y1-1, Y10, Y11, Y2-2, Y2-1, Y20,
 * Y21, Y22 (as in Ramamoorthi & Hanrahan 2001 and three.js SphericalHarmonics3),
 * over a direction (x, y, z) in the map frame (right-handed, +Y up).
 */
import type { Vec3 } from './geometry.ts';

/** 9 coefficients × [r, g, b]. */
export type ShRgb = [number, number, number][];

export function shBasis(d: Vec3): number[] {
  const [x, y, z] = d;
  return [
    0.282095,
    0.488603 * y,
    0.488603 * z,
    0.488603 * x,
    1.092548 * x * y,
    1.092548 * y * z,
    0.315392 * (3 * z * z - 1),
    1.092548 * x * z,
    0.546274 * (x * x - y * y),
  ];
}

/**
 * Radiance SH from samples. `dirs` should cover the sphere about evenly
 * (Fibonacci); `radiance[i]` is linear RGB or null where not seen.
 */
export function shFromSamples(dirs: Vec3[], radiance: ([number, number, number] | null)[]): ShRgb {
  const seen = radiance.filter((r): r is [number, number, number] => !!r);
  const fill: [number, number, number] = seen.length
    ? [0, 1, 2].map((c) => seen.reduce((s, r) => s + r[c]!, 0) / seen.length) as [number, number, number]
    : [0, 0, 0];
  const sh: ShRgb = Array.from({ length: 9 }, () => [0, 0, 0] as [number, number, number]);
  const w = (4 * Math.PI) / dirs.length;
  dirs.forEach((d, i) => {
    const r = radiance[i] ?? fill;
    const y = shBasis(d);
    for (let k = 0; k < 9; k++) for (let c = 0; c < 3; c++) sh[k]![c]! += w * r[c]! * y[k]!;
  });
  return sh;
}

/** Radiance in direction d. */
export function shEvaluate(sh: ShRgb, d: Vec3): [number, number, number] {
  const y = shBasis(d);
  const out: [number, number, number] = [0, 0, 0];
  for (let k = 0; k < 9; k++) for (let c = 0; c < 3; c++) out[c]! += sh[k]![c]! * y[k]!;
  return out;
}

/** Cosine-lobe convolution factors per band (π, 2π/3, π/4). */
const BAND = [Math.PI, (2 * Math.PI) / 3, (2 * Math.PI) / 3, (2 * Math.PI) / 3, Math.PI / 4, Math.PI / 4, Math.PI / 4, Math.PI / 4, Math.PI / 4];

/** Irradiance SH (radiance convolved with the cosine lobe): evaluate it at a surface normal, divide by π for diffuse albedo 1. */
export function shIrradiance(sh: ShRgb): ShRgb {
  return sh.map((c, k) => c.map((v) => v * BAND[k]!) as [number, number, number]);
}

/** Left-handed engine frame (z flipped): coefficients with odd z change sign. */
export function shToLeftHanded(sh: ShRgb): ShRgb {
  const flip = [1, 1, -1, 1, 1, -1, 1, -1, 1];
  return sh.map((c, k) => c.map((v) => v * flip[k]!) as [number, number, number]);
}
