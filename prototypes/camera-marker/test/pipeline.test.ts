import { describe, expect, it } from 'vitest';
import { CameraMarkerPipeline } from '../src/pipeline.ts';
import { RangeHold } from '../src/range.ts';
import { bindMarker, type MarkerBinding } from '../../marker-core/src/bindings.ts';
import { apply, compose, invert, norm, qFromYaw, qRotate, sub, type Pose, type Vec3 } from '../../marker-core/src/math.ts';
import type { Intrinsics } from '../../marker-core/src/pose.ts';
import { validateRecord } from '../../../bench/src/validate.ts';
import { cornersPx, lookAt, markerOnPlane } from '../../marker-core/test/helpers.ts';
import { rng } from '../../../bench/src/synthetic.ts';

const W = 960;
const H = 720;
const F_TRUE = 760; // ≈ 64.6° HFOV
const K: Intrinsics = { fx: F_TRUE, fy: F_TRUE, cx: W / 2, cy: H / 2, width: W, height: H };
const SIZE = 0.17;

// World (ground truth, never given to the pipeline): a room with two floor markers and a wall marker.
const mFloor = markerOnPlane([0.3, 0, -1.0], [0, 1, 0], 0.4);
const mFloor2 = markerOnPlane([-0.5, 0, -1.3], [0, 1, 0], -0.2);
const mWall = markerOnPlane([0, 1.2, -1.8], [0, 0, 1]);
const spec = (id: number) => (id === 1 || id === 2 ? { sizeM: SIZE, surface: 'floor' as const } : id === 3 ? { sizeM: SIZE, surface: 'wall' as const } : null);
const det = (id: number, view: Pose, m: Pose, noise = 0, r?: () => number) => ({ id, corners: cornersPx(K, view, m, SIZE, noise, r), hammingDistance: 0 });
const upIn = (view: Pose): Vec3 => qRotate([-view.q[0], -view.q[1], -view.q[2], view.q[3]], [0, 1, 0]);

describe('CameraMarkerPipeline', () => {
  it('learns the focal length from tilted views, then gets distances right', () => {
    const p = new CameraMarkerPipeline(spec);
    const r = rng(5);
    expect(p.intrinsics(W, H).source).toBe('prior');
    for (let i = 0; i < 60; i++) {
      const view = lookAt([0.6 * Math.sin(i), 1.0 + 0.4 * r(), 0.3 * Math.cos(i)], mFloor.t);
      p.process([det(1, view, mFloor, 0.5, r)], W, H, null);
    }
    expect(p.intrinsics(W, H).source).toBe('focal-estimate');
    expect(Math.abs(p.intrinsics(W, H).K.fx - F_TRUE) / F_TRUE).toBeLessThan(0.04);
    const view = lookAt([0, 1.3, 0], mFloor.t);
    const res = p.process([det(1, view, mFloor)], W, H, upIn(view));
    expect(res.markers[0]!.source).toBe('gravity');
    expect(Math.abs(res.markers[0]!.distanceM - norm(sub(mFloor.t, view.t)))).toBeLessThan(0.05);
  });

  it('places room anchors relative to the camera from imported bindings, and outvotes a moved marker', () => {
    const p = new CameraMarkerPipeline(spec);
    p.fixedHfovDeg = (2 * Math.atan(W / 2 / F_TRUE) * 180) / Math.PI;
    // Room frame = some gravity-aligned frame in the world; bindings as the WebXR prototype would store them.
    const worldFromRoom: Pose = { t: [1, 0, 0.5], q: qFromYaw(0.6) };
    let bs: MarkerBinding[] = [];
    for (const [id, m] of [
      [1, mFloor],
      [2, mFloor2],
      [3, mWall],
    ] as const) {
      const g = { t: m.t, q: qFromYaw(Math.atan2(-qRotate(m.q, [1, 0, 0])[2], qRotate(m.q, [1, 0, 0])[0])) };
      bs = bindMarker(bs, { markerId: id, sizeM: SIZE, surface: id === 3 ? 'wall' : 'floor', roomFromMarker: compose(invert(worldFromRoom), g) }, '2026-12-11T10:00:00Z').bindings;
    }
    p.bindings = bs;
    const anchorRoom: Vec3 = [0.2, 0, -0.4];
    const view = lookAt([0.1, 1.4, 0.2], [0, 0.4, -1.2]);
    const truthInView = apply(invert(view), apply(worldFromRoom, anchorRoom));

    const res = p.process([det(1, view, mFloor), det(2, view, mFloor2), det(3, view, mWall)], W, H, upIn(view));
    expect(res.room && 'viewFromRoom' in res.room).toBe(true);
    if (!res.room || !('viewFromRoom' in res.room)) return;
    expect(res.room.verified).toBe(true);
    expect(norm(sub(apply(res.room.viewFromRoom, anchorRoom), truthInView))).toBeLessThan(0.01);

    const moved = markerOnPlane([0.6, 0, -0.8], [0, 1, 0], 0.4); // marker 1 pushed 36 cm
    const res2 = p.process([det(1, view, moved), det(2, view, mFloor2), det(3, view, mWall)], W, H, upIn(view));
    if (!res2.room || !('viewFromRoom' in res2.room)) throw new Error('expected a room');
    expect(res2.room.outliers).toEqual([1]);
    expect(norm(sub(apply(res2.room.viewFromRoom, anchorRoom), truthInView))).toBeLessThan(0.02);
  });

  it('without gravity falls back to the homography pose and does not relocalize the room', () => {
    const p = new CameraMarkerPipeline(spec);
    p.bindings = bindMarker([], { markerId: 1, sizeM: SIZE, surface: 'floor', roomFromMarker: { t: [0, 0, 0], q: [0, 0, 0, 1] } }, 'x').bindings;
    const view = lookAt([0, 1.3, 0], mFloor.t);
    const res = p.process([det(1, view, mFloor), det(7, view, mWall)], W, H, null);
    expect(res.markers.map((m) => [m.id, m.source])).toEqual([[1, 'homography']]);
    expect(res.room).toBeNull();
  });
});

describe('RangeHold', () => {
  it('produces a valid bench record', () => {
    const h = new RangeHold({ runId: 'r1', markerId: 3, sizeM: 0.17, surface: 'wall', distanceM: 1.5, frames: 5 });
    for (let i = 0; i < 7; i++) h.push({ width: 960, height: 720, found: i % 2 === 0, distanceEstM: 1.5 + i * 0.01, detectMs: 10 + i, intrinsics: 'focal-estimate' });
    expect(h.done).toBe(true);
    const rec = h.record('2026-12-11T10:00:00Z');
    expect(rec).toMatchObject({ frames: 5, detectedFrames: 3, distanceEstP50M: 1.52, detectMsP50: 12 });
    expect(validateRecord(JSON.parse(JSON.stringify(rec)))).toEqual(rec);
  });
  it('refuses nonsense configuration and size changes', () => {
    expect(() => new RangeHold({ runId: 'r', markerId: 1, sizeM: 0.17, surface: 'floor', distanceM: 0, frames: 30 })).toThrow();
    const h = new RangeHold({ runId: 'r', markerId: 1, sizeM: 0.17, surface: 'floor', distanceM: 1, frames: 30 });
    h.push({ width: 960, height: 720, found: true, detectMs: 1, intrinsics: 'prior' });
    expect(() => h.push({ width: 640, height: 480, found: true, detectMs: 1, intrinsics: 'prior' })).toThrow(/size changed/);
  });
});
