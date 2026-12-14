import { describe, expect, it } from 'vitest';
import { MarkerDetector } from '../../marker-core/src/detector.ts';
import { rng } from '../../../bench/src/synthetic.ts';
import { project, scaleIntrinsics, scalePx } from '../src/camera.ts';
import { DESC_WORDS, describe as describeAt, hamming, matchDescriptors, popcount32 } from '../src/descriptor.ts';
import { detectCorners, occupancy } from '../src/features.ts';
import { rtDistance, vnorm, vsub, type Vec3 } from '../src/geometry.ts';
import { Pyramid, blur121, downsample, makeGray, rgbaToGray, type Gray } from '../src/image.ts';
import { AffineTemplate, trackPoints } from '../src/klt.ts';
import { markerCornersInMap, markerPose, refineMarkerCorners } from '../src/marker.ts';
import { rayParallaxDeg, triangulate } from '../src/triangulate.ts';
import { floorMarker, grayToRgba, raycast, renderGray, room, type Scene } from '../sim/scene.ts';
import { lookAtCV } from '../sim/trajectory.ts';

const KF = { fx: 502.4, fy: 502.4, cx: 319.5, cy: 239.5, width: 640, height: 480 };
const K = scaleIntrinsics(KF, 320, 240);
const scene: Scene = { quads: [floorMarker(7, 0.18), ...room({ seed: 3 })], background: 128 };
const flat: Scene = { quads: [floorMarker(7, 0.18), ...room({ texture: 'flat' })], background: 128 };

function frame(T: ReturnType<typeof lookAtCV>, sc = scene, seed = 1): { full: Gray; half: Gray; rgba: Uint8ClampedArray } {
  const g = renderGray(KF, T, sc, { noise: 2, rng: rng(seed) });
  const rgba = grayToRgba(g);
  const full = rgbaToGray(rgba, 640, 480);
  return { full, half: downsample(full), rgba };
}

describe('image and features', () => {
  it('downsample keeps the pixel-centre convention of scaleIntrinsics', () => {
    const T = lookAtCV([0.2, 1.3, 1.1], [0, 0, 0]);
    const { half } = frame(T);
    // The marker centre projects to the same place in both conventions.
    const c = project(K, T, [0, 0, 0])!;
    const v = half.d[Math.round(c.y) * 320 + Math.round(c.x)]!;
    expect(v).toBeGreaterThan(0);
    expect(scalePx({ x: 1, y: 1 }, 0.5)).toEqual({ x: 0.25, y: 0.25 });
    expect(K.cx).toBeCloseTo(159.5, 9);
  });
  it('finds corners on texture, none on flat walls', () => {
    const tex = frame(lookAtCV([0, 1.3, 0.5], [0.5, 1.0, -4])).half;
    const fl = frame(lookAtCV([0, 1.3, 0.5], [0.5, 1.0, -4]), flat).half;
    expect(detectCorners(tex).length).toBeGreaterThan(80);
    expect(detectCorners(fl).length).toBeLessThan(5);
  });
  it('occupancy grid skips covered cells', () => {
    const occ = occupancy(100, 100, 25, [{ x: 10, y: 10 }, { x: 99, y: 99 }]);
    expect([...occ].reduce((a, b) => a + b, 0)).toBe(2);
    const g = makeGray(100, 100);
    expect(detectCorners(g, { cell: 25, occupied: occ })).toEqual([]);
  });
});

describe('KLT and template refinement', () => {
  it('tracks a 4 px shift with sub-pixel accuracy and survives a brightness step', () => {
    const T1 = lookAtCV([0, 1.3, 1.2], [0, 0, 0]);
    const T2 = lookAtCV([0.03, 1.3, 1.2], [0.02, 0, 0]);
    const a = frame(T1).half;
    const b = frame(T2, scene, 2).half;
    for (let i = 0; i < b.d.length; i++) b.d[i] = b.d[i]! + 12; // auto-exposure step
    const pa = new Pyramid(3).build(a);
    const pb = new Pyramid(3).build(b);
    const pts = detectCorners(a).slice(0, 60);
    const res = trackPoints(pa.levels, pb.levels, pts, null);
    let n = 0;
    let err = 0;
    res.forEach((r, i) => {
      if (!r.ok) return;
      const X = raycast(K, T1, scene, pts[i]!.x, pts[i]!.y)!;
      const t = project(K, T2, X)!;
      err += Math.hypot(r.x - t.x, r.y - t.y);
      n++;
    });
    expect(n).toBeGreaterThan(45);
    expect(err / n).toBeLessThan(0.25);
  });
  it('template alignment removes frame-to-frame drift over 40 frames', () => {
    const eye = (i: number): Vec3 => [-0.3 + 0.015 * i, 1.35, 1.2 - 0.004 * i];
    let prev = new Pyramid(3);
    let cur = new Pyramid(3);
    let pts: { x: number; y: number }[] = [];
    let X: (Vec3 | null)[] = [];
    let tpl: AffineTemplate[] = [];
    let raw: { x: number; y: number }[] = [];
    const errs = { raw: 0, tpl: 0, n: 0 };
    for (let i = 0; i <= 40; i++) {
      const T = lookAtCV(eye(i), [0, 0, 0]);
      cur.build(frame(T, scene, 100 + i).half);
      if (i === 0) {
        pts = detectCorners(cur.levels[0]!).slice(0, 50);
        raw = pts.map((p) => ({ ...p }));
        X = pts.map((p) => raycast(K, T, scene, p.x, p.y));
        tpl = pts.map((p) => new AffineTemplate(cur.levels[0]!, p.x, p.y));
      } else {
        const a = trackPoints(prev.levels, cur.levels, raw, null);
        raw = a.map((r) => ({ x: r.x, y: r.y }));
        const b = trackPoints(prev.levels, cur.levels, pts, null);
        pts = b.map((r, k) => tpl[k]!.align(cur.levels[0]!, r.x, r.y) ?? { x: NaN, y: NaN });
        if (i === 40) {
          pts.forEach((p, k) => {
            if (!Number.isFinite(p.x) || !a[k]!.ok || !X[k]) return;
            const t = project(K, T, X[k]!)!;
            errs.tpl += Math.hypot(p.x - t.x, p.y - t.y);
            errs.raw += Math.hypot(raw[k]!.x - t.x, raw[k]!.y - t.y);
            errs.n++;
          });
        }
      }
      [prev, cur] = [cur, prev];
    }
    expect(errs.n).toBeGreaterThan(15);
    expect(errs.tpl / errs.n).toBeLessThan(0.25);
    expect(errs.tpl).toBeLessThan(errs.raw * 0.6);
  }, 30_000);
});

describe('descriptors', () => {
  it('popcount and hamming', () => {
    expect(popcount32(0xffffffff)).toBe(32);
    expect(popcount32(0x80000001)).toBe(2);
    const a = new Uint32Array(DESC_WORDS).fill(0);
    const b = new Uint32Array(DESC_WORDS).fill(0);
    b[3] = 0b1011;
    expect(hamming(a, 0, b, 0)).toBe(3);
  });
  it('matches the same points across a viewpoint change with roll', () => {
    const T1 = lookAtCV([0, 1.3, 1.0], [0.3, 0, -1]);
    const T2 = lookAtCV([0.15, 1.3, 0.95], [0.4, 0, -1], 0.35);
    const a = blur121(frame(T1).half, 2);
    const b = blur121(frame(T2, scene, 2).half, 2);
    const pa = detectCorners(frame(T1).half, { border: 18 });
    const pb = detectCorners(frame(T2, scene, 2).half, { border: 18 });
    const da = new Uint32Array(pa.length * DESC_WORDS);
    const db = new Uint32Array(pb.length * DESC_WORDS);
    pa.forEach((p, i) => da.set(describeAt(a, p.x, p.y), i * DESC_WORDS));
    pb.forEach((p, i) => db.set(describeAt(b, p.x, p.y), i * DESC_WORDS));
    const m = matchDescriptors(da, db, 70, 0.85);
    let good = 0;
    for (const x of m) {
      const X = raycast(K, T1, scene, pa[x.q]!.x, pa[x.q]!.y)!;
      const t = project(K, T2, X)!;
      if (Math.hypot(t.x - pb[x.t]!.x, t.y - pb[x.t]!.y) < 2.5) good++;
    }
    expect(m.length).toBeGreaterThan(15);
    expect(good / m.length).toBeGreaterThan(0.6);
  });
});

describe('triangulation', () => {
  it('recovers a point and reports parallax; pure rotation has none', () => {
    const A = lookAtCV([0, 1.3, 1.2], [0, 0, 0]);
    const B = lookAtCV([0.3, 1.3, 1.2], [0, 0, 0]);
    const X: Vec3 = [0.2, 0, -0.3];
    const t = triangulate(K, A, project(K, A, X)!, B, project(K, B, X)!)!;
    expect(vnorm(vsub(t.X, X))).toBeLessThan(1e-5);
    expect(t.parallaxDeg).toBeGreaterThan(5);
    const R = lookAtCV([0, 1.3, 1.2], [0.4, 0, 0]);
    expect(rayParallaxDeg(K, A, project(K, A, X)!, R, project(K, R, X)!)).toBeLessThan(1e-4);
  });
});

describe('marker', () => {
  const det = new MarkerDetector();
  it('sub-pixel corners cut the pose error several times (js-aruco2 corners are integers)', () => {
    let intErr = 0;
    let refErr = 0;
    let n = 0;
    for (const [i, eye] of ([[0.2, 1.3, 0.9], [-0.4, 1.3, 1.1], [0.5, 1.35, 1.4]] as Vec3[]).entries()) {
      const T = lookAtCV(eye, [0, 0, 0]);
      const { full, rgba } = frame(T, scene, 10 + i);
      const d = det.detect(640, 480, rgba).find((x) => x.id === 7)!;
      expect(d).toBeTruthy();
      const ref = refineMarkerCorners(full, d.corners)!;
      expect(ref).not.toBeNull();
      const truth = markerCornersInMap(0.18).map((X) => project(KF, T, X)!);
      ref.forEach((p, k) => expect(Math.hypot(p.x - truth[k]!.x, p.y - truth[k]!.y)).toBeLessThan(0.5));
      intErr += rtDistance(markerPose(KF, d.corners, 0.18)!.T, T).dt;
      refErr += rtDistance(markerPose(KF, ref, 0.18)!.T, T).dt;
      n++;
    }
    expect(refErr / n).toBeLessThan(0.015);
    expect(refErr).toBeLessThan(intErr / 2);
  });
});
