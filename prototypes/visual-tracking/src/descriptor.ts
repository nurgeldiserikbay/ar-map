/**
 * Binary descriptors for relocalization (landmark ↔ image matching when the
 * KLT tracks are gone): rotated BRIEF, 256 bits, like ORB but without the
 * learned pair set. Orientation from the intensity centroid makes it tolerant
 * to phone roll. Pairs come from a fixed seeded Gaussian pattern so the
 * descriptor is reproducible across platforms (a C++ port must reuse
 * BRIEF_PAIRS exactly).
 *
 * The descriptor is computed on a blurred image (blur121 × 2), as BRIEF
 * expects, at the pixel scale of level 0. No scale invariance: relocalization
 * works from viewpoints at a similar distance to where landmarks were created.
 */
import { sample, type Gray } from './image.ts';

export const DESC_WORDS = 8; // 256 bits
export const PATCH_RADIUS = 15;
/** Farthest pattern offset per axis, before the rotation or the affine map. */
export const AFFINE_REACH = PATCH_RADIUS - 2;
/** describe() reads pixels up to this far from the point: the rotated pattern (√2) and the bilinear neighbour. */
export const DESC_REACH = Math.ceil(AFFINE_REACH * Math.SQRT2) + 2;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 256 test pairs (x1, y1, x2, y2), isotropic Gaussian σ = R/2.5, clipped to the patch disc. */
export const BRIEF_PAIRS: Int8Array = (() => {
  const r = mulberry32(0x0b51ef);
  const g = () => {
    const u = Math.max(r(), 1e-12);
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
  };
  const out = new Int8Array(256 * 4);
  const lim = AFFINE_REACH;
  for (let i = 0; i < out.length; i++) {
    let v = 0;
    do v = Math.round(g() * (PATCH_RADIUS / 2.5));
    while (Math.abs(v) > lim);
    out[i] = v;
  }
  return out;
})();

/** Orientation (radians) by intensity centroid in a disc of radius PATCH_RADIUS. */
export function orientation(g: Gray, x: number, y: number): number {
  let m10 = 0;
  let m01 = 0;
  const R = PATCH_RADIUS;
  const xi = Math.round(x);
  const yi = Math.round(y);
  for (let j = -R; j <= R; j++) {
    const span = Math.floor(Math.sqrt(R * R - j * j));
    const row = (yi + j) * g.w;
    for (let i = -span; i <= span; i++) {
      const v = g.d[row + xi + i]!;
      m10 += i * v;
      m01 += j * v;
    }
  }
  return Math.atan2(m01, m10);
}

export const canDescribe = (g: Gray, x: number, y: number) => x >= PATCH_RADIUS + 2 && y >= PATCH_RADIUS + 2 && x < g.w - PATCH_RADIUS - 2 && y < g.h - PATCH_RADIUS - 2;

/** 256-bit rotated BRIEF at (x, y) of a pre-blurred image. Caller checks canDescribe. */
export function describe(g: Gray, x: number, y: number, out = new Uint32Array(DESC_WORDS)): Uint32Array {
  const a = orientation(g, x, y);
  const c = Math.cos(a);
  const s = Math.sin(a);
  out.fill(0);
  const P = BRIEF_PAIRS;
  for (let i = 0; i < 256; i++) {
    const x1 = P[4 * i]!, y1 = P[4 * i + 1]!, x2 = P[4 * i + 2]!, y2 = P[4 * i + 3]!;
    const v1 = sample(g, x + c * x1 - s * y1, y + s * x1 + c * y1);
    const v2 = sample(g, x + c * x2 - s * y2, y + s * x2 + c * y2);
    if (v1 < v2) out[i >> 5] = out[i >> 5]! | (1 << (i & 31));
  }
  return out;
}

export function popcount32(v: number): number {
  v = v - ((v >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24) & 0xff;
}

export function hamming(a: Uint32Array, ai: number, b: Uint32Array, bi: number): number {
  let d = 0;
  for (let k = 0; k < DESC_WORDS; k++) d += popcount32(a[ai + k]! ^ b[bi + k]!);
  return d;
}

export interface Match {
  /** Index in the query set. */
  q: number;
  /** Index in the train set. */
  t: number;
  dist: number;
}

/**
 * Brute-force matching with Lowe's ratio test and a cross check. Descriptor
 * sets are packed (DESC_WORDS words per descriptor).
 */
export function matchDescriptors(query: Uint32Array, train: Uint32Array, maxDist = 64, ratio = 0.8): Match[] {
  const nq = query.length / DESC_WORDS;
  const nt = train.length / DESC_WORDS;
  const bestT = new Int32Array(nq).fill(-1);
  const bestD = new Int32Array(nq).fill(1 << 30);
  const second = new Int32Array(nq).fill(1 << 30);
  const bestQforT = new Int32Array(nt).fill(-1);
  const bestDforT = new Int32Array(nt).fill(1 << 30);
  for (let i = 0; i < nq; i++) {
    for (let j = 0; j < nt; j++) {
      const d = hamming(query, i * DESC_WORDS, train, j * DESC_WORDS);
      if (d < bestD[i]!) {
        second[i] = bestD[i]!;
        bestD[i] = d;
        bestT[i] = j;
      } else if (d < second[i]!) second[i] = d;
      if (d < bestDforT[j]!) {
        bestDforT[j] = d;
        bestQforT[j] = i;
      }
    }
  }
  const out: Match[] = [];
  for (let i = 0; i < nq; i++) {
    const j = bestT[i]!;
    if (j < 0 || bestD[i]! > maxDist || bestD[i]! >= ratio * second[i]! || bestQforT[j] !== i) continue;
    out.push({ q: i, t: j, dist: bestD[i]! });
  }
  return out;
}

/**
 * BRIEF with the test pattern mapped through a 2×2 affine A = [a, b, c, d]
 * (pattern offset (u, v) → pixel offset (a·u + b·v, c·u + d·v)) instead of the
 * intensity-centroid rotation. With A taken from the local plane → image
 * mapping of a known surface, the same surface patch gives the same bits from
 * very different viewpoints (plane-rectified descriptor). Caller checks
 * `canDescribeAffine`.
 */
export function describeAffine(g: Gray, x: number, y: number, A: readonly number[], out = new Uint32Array(DESC_WORDS)): Uint32Array {
  const a = A[0]!, b = A[1]!, c = A[2]!, d = A[3]!;
  out.fill(0);
  const P = BRIEF_PAIRS;
  for (let i = 0; i < 256; i++) {
    const x1 = P[4 * i]!, y1 = P[4 * i + 1]!, x2 = P[4 * i + 2]!, y2 = P[4 * i + 3]!;
    const v1 = sample(g, x + a * x1 + b * y1, y + c * x1 + d * y1);
    const v2 = sample(g, x + a * x2 + b * y2, y + c * x2 + d * y2);
    if (v1 < v2) out[i >> 5] = out[i >> 5]! | (1 << (i & 31));
  }
  return out;
}

/** Whether the affine pattern around (x, y) stays inside the image. */
export function canDescribeAffine(g: Gray, x: number, y: number, A: readonly number[]): boolean {
  const r = AFFINE_REACH;
  const ex = r * (Math.abs(A[0]!) + Math.abs(A[1]!)) + 1;
  const ey = r * (Math.abs(A[2]!) + Math.abs(A[3]!)) + 1;
  return x - ex >= 0 && y - ey >= 0 && x + ex < g.w - 1 && y + ey < g.h - 1;
}
