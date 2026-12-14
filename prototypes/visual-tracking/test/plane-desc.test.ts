import { describe as suite, expect, it } from 'vitest';
import { planeAffine, planeFrame, surfaceNormal } from '../src/plane-desc.ts';
import { canDescribe, canDescribeAffine, describe, describeAffine, hamming } from '../src/descriptor.ts';
import { blur121, type Gray } from '../src/image.ts';
import { project, type Intrinsics } from '../src/camera.ts';
import { renderGray, tilesTexture, type Quad } from '../sim/scene.ts';
import { lookAtCV } from '../sim/trajectory.ts';
import type { Rt, Vec3 } from '../src/geometry.ts';

const W = 320;
const H = 240;
const f = W / 2 / Math.tan((65 / 2) * (Math.PI / 180));
const K: Intrinsics = { fx: f, fy: f, cx: (W - 1) / 2, cy: (H - 1) / 2, width: W, height: H } as Intrinsics;

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

/** A textured wall: the plane x = 0, facing +X, 6 m long (z −3..3), 3 m high. */
const wall: Quad = { origin: [0, 0, -3], u: [0, 0, 1], v: [0, 1, 0], su: 6, sv: 3, tex: tilesTexture(41, 0.31) };
const scene = { quads: [wall], background: 128 };

function image(T: Rt): Gray {
  const g = renderGray(K, T, scene, { noise: 0 });
  const src: Gray = { w: W, h: H, d: Float32Array.from(g) };
  return blur121(src, 2);
}

suite('plane-rectified descriptors', () => {
  it('finds the normal of a noisy wall and refuses a blob', () => {
    const r = rng(3);
    const pts: Vec3[] = [];
    for (let i = 0; i < 60; i++) pts.push([0.01 * (r() - 0.5), 1 + r(), r() - 0.5]);
    const n = surfaceNormal([0, 1.5, 0], pts, 0.8)!;
    expect(n).not.toBeNull();
    expect(Math.abs(n[0])).toBeGreaterThan(0.99);
    const blob: Vec3[] = [];
    for (let i = 0; i < 60; i++) blob.push([r() - 0.5, 1 + r(), r() - 0.5]);
    expect(surfaceNormal([0, 1.5, 0], blob, 0.8)).toBeNull();
    expect(surfaceNormal([0, 1.5, 0], pts.slice(0, 3), 0.8)).toBeNull();
  });

  it('plane → image affine matches the projection of nearby plane points', () => {
    const T = lookAtCV([2.5, 1.4, 1.5], [0, 1.2, 0]);
    const X: Vec3 = [0, 1.2, 0];
    const fr = planeFrame([1, 0, 0], 0.004);
    const A = planeAffine(K, T, X, fr)!;
    const p0 = project(K, T, X)!;
    for (const [a, b] of [[5, 0], [0, 5], [-4, 3]]) {
      const Y: Vec3 = [X[0] + fr.s * (a! * fr.u[0] + b! * fr.v[0]), X[1] + fr.s * (a! * fr.u[1] + b! * fr.v[1]), X[2] + fr.s * (a! * fr.u[2] + b! * fr.v[2])];
      const p = project(K, T, Y)!;
      expect(Math.abs(p.x - p0.x - (A[0]! * a! + A[1]! * b!))).toBeLessThan(0.05);
      expect(Math.abs(p.y - p0.y - (A[2]! * a! + A[3]! * b!))).toBeLessThan(0.05);
    }
    // Seen edge-on: refused.
    expect(planeAffine(K, lookAtCV([0.05, 1.2, 4], [0, 1.2, 0]), X, fr)).toBeNull();
  });

  it('the same wall point from 60° apart and 1.6× the distance: rectified bits agree, plain BRIEF does not', () => {
    const X: Vec3 = [0, 1.3, 0.2];
    const T1 = lookAtCV([2.0, 1.4, 0.3], X); // almost head-on, 2 m
    const T2 = lookAtCV([1.6, 1.5, -2.6], X); // ~60° to the side, 3.2 m
    const g1 = image(T1);
    const g2 = image(T2);
    const p1 = project(K, T1, X)!;
    const p2 = project(K, T2, X)!;
    const z1 = p1.z;
    const fr = planeFrame([1, 0, 0], z1 / K.fx);
    const A1 = planeAffine(K, T1, X, fr)!;
    const A2 = planeAffine(K, T2, X, fr)!;
    expect(canDescribeAffine(g1, p1.x, p1.y, A1) && canDescribeAffine(g2, p2.x, p2.y, A2)).toBe(true);
    const r1 = describeAffine(g1, p1.x, p1.y, A1);
    const r2 = describeAffine(g2, p2.x, p2.y, A2);
    const dRect = hamming(r1, 0, r2, 0);
    expect(canDescribe(g1, p1.x, p1.y) && canDescribe(g2, p2.x, p2.y)).toBe(true);
    const dPlain = hamming(describe(g1, p1.x, p1.y), 0, describe(g2, p2.x, p2.y), 0);
    expect(dRect).toBeLessThan(64); // the guided-match limit (51 here; random bits ≈ 128)
    expect(dPlain).toBeGreaterThan(dRect + 30); // 104 here
    // And a different wall point does not match the rectified descriptor.
    const Y: Vec3 = [0, 1.0, 0.9];
    const q2 = project(K, T2, Y)!;
    const other = describeAffine(g2, q2.x, q2.y, planeAffine(K, T2, Y, fr)!);
    expect(hamming(r1, 0, other, 0)).toBeGreaterThan(80);
  });
});
