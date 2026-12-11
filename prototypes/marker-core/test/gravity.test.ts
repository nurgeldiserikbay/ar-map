import { describe, expect, it } from 'vitest';
import { G, GravityFilter, deviceToScreen, gravityFrameFromView } from '../src/gravity.ts';
import { norm, qRotate, sub, type Vec3 } from '../src/math.ts';
import { cornerRays, fitSurface } from '../src/surface.ts';
import { K640, cornersPx, lookAt, markerOnPlane } from './helpers.ts';

describe('deviceToScreen', () => {
  it('is identity in the natural orientation', () => {
    expect(deviceToScreen([1, 2, 3], 0)).toEqual([1, 2, 3]);
  });
  it('maps device axes for landscape (α = 90°: device top to the left)', () => {
    const up = deviceToScreen([9.8, 0, 0], 90); // device +x points up
    expect(up[0]).toBeCloseTo(0, 9);
    expect(up[1]).toBeCloseTo(9.8, 9);
    const right = deviceToScreen([0, -1, 0], 90); // device −y points right
    expect(right[0]).toBeCloseTo(1, 9);
  });
});

describe('GravityFilter', () => {
  it('converges to the static vector and rejects shakes', () => {
    const f = new GravityFilter();
    const still: Vec3 = [0, G * Math.cos(0.3), G * Math.sin(0.3)];
    for (let i = 0; i < 40; i++) f.push(i % 7 === 3 ? [15, 0, 0] : still, i * 16);
    const r = f.read(0)!;
    expect(r.steady).toBe(true);
    expect(norm(sub(r.upInView, [0, Math.cos(0.3), Math.sin(0.3)]))).toBeLessThan(1e-6);
  });
  it('honours the inverted-sign option', () => {
    const f = new GravityFilter(0.25, 1.5, true);
    for (let i = 0; i < 10; i++) f.push([0, -G, 0], i * 16);
    expect(f.read(0)!.upInView[1]).toBeCloseTo(1, 9);
  });
});

describe('gravityFrameFromView + fitSurface (plain camera pipeline)', () => {
  it('reproduces the marker pose relative to the camera from gravity alone', () => {
    // Ground truth in a world frame W; the plain-camera pipeline never sees W.
    const viewInW = lookAt([0.2, 1.3, 0.4], [0, 0, -0.6], 0.15);
    const markerInW = markerOnPlane([0, 0, -0.6], [0, 1, 0], 0.5);
    const px = cornersPx(K640, viewInW, markerInW, 0.17);
    // Accelerometer "up" in view axes = W's +Y expressed in view axes.
    const upInView = qRotate([-viewInW.q[0], -viewInW.q[1], -viewInW.q[2], viewInW.q[3]], [0, 1, 0]);
    const fFromView = gravityFrameFromView(upInView);
    const fit = fitSurface('floor', [0, 0, 0], cornerRays(fFromView, K640, px), 0.17);
    // Height of the camera above the marker must come out as 1.3 m, and F must be level.
    expect(-fit.frameFromMarker.t[1]).toBeCloseTo(1.3, 3);
    expect(qRotate(fFromView.q, upInView)[1]).toBeCloseTo(1, 9);
    // Distance camera→marker is invariant to F's yaw.
    expect(norm(fit.frameFromMarker.t)).toBeCloseTo(norm(sub(markerInW.t, viewInW.t)), 3);
  });
});
