import { describe, expect, it } from 'vitest';
import { LightEstimator } from '../src/light-estimate.ts';
import { shEvaluate } from '../src/light-sh.ts';
import { lookAtCV } from '../sim/trajectory.ts';
import { mT, mvec, type Rt, type Vec3 } from '../src/geometry.ts';

const W = 160;
const H = 120;
const HFOV = 65;
const f = W / 2 / Math.tan((HFOV * Math.PI) / 360);
const toSrgb = (c: number) => Math.round(255 * Math.min(1, c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));
const unit = (v: Vec3): Vec3 => {
  const n = Math.hypot(...v);
  return [v[0] / n, v[1] / n, v[2] / n];
};
const angleDeg = (a: Vec3, b: Vec3) => (Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * 180) / Math.PI;

interface Env {
  base: [number, number, number];
  /** Window / lamp: direction to it, lobe sharpness, peak radiance. */
  light?: { dir: Vec3; power: number; peak: number };
}

/** Frame of a synthetic room environment (radiance by direction) seen with exposure `exposure`. */
function frame(T: Rt, env: Env, exposure = 1): Uint8ClampedArray {
  const out = new Uint8ClampedArray(W * H * 4);
  const Rwc = mT(T.R);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const d = unit(mvec(Rwc, [(x + 0.5 - W / 2) / f, (y + 0.5 - H / 2) / f, 1]));
      let k = 0;
      if (env.light) k = env.light.peak * Math.max(0, d[0] * env.light.dir[0] + d[1] * env.light.dir[1] + d[2] * env.light.dir[2]) ** env.light.power;
      const i = 4 * (y * W + x);
      out[i] = toSrgb(exposure * (env.base[0] + k));
      out[i + 1] = toSrgb(exposure * (env.base[1] + k));
      out[i + 2] = toSrgb(exposure * (env.base[2] + k));
      out[i + 3] = 255;
    }
  return out;
}

/** Look around: a full turn at eye level, then one looking a bit up and one a bit down. */
function lookAround(est: LightEstimator, env: Env, exposureOf: (i: number) => number = () => 1, withPose = true) {
  const eye: Vec3 = [0, 1.4, 0];
  let t = 0;
  let i = 0;
  for (const pitch of [0, 0.5, -0.4]) {
    for (let yaw = 0; yaw < 360; yaw += 15) {
      const a = (yaw * Math.PI) / 180;
      const T = lookAtCV(eye, [eye[0] + Math.sin(a), eye[1] + pitch, eye[2] - Math.cos(a)]);
      est.push(frame(T, env, exposureOf(i++)), W, H, (t += 100), withPose ? T : null, HFOV);
    }
  }
}

describe('light estimate from the camera', () => {
  const windowDir = unit([0.8, 0.35, -0.5]); // a window up and to the right-front

  it('finds the window direction after looking around, and the ambient level', () => {
    const est = new LightEstimator();
    lookAround(est, { base: [0.12, 0.12, 0.12], light: { dir: windowDir, power: 30, peak: 2.5 } });
    const e = est.estimate();
    expect(e.main).not.toBeNull();
    expect(angleDeg(e.main!.dir, windowDir)).toBeLessThan(20);
    expect(e.main!.confidence).toBeGreaterThan(0.5);
    expect(e.coverage).toBeGreaterThan(0.5);
    expect(e.intensity).toBeGreaterThan(0.3);
    expect(e.intensity).toBeLessThan(0.7);
    // Environment SH: brighter towards the window than away from it.
    const toward = shEvaluate(e.environment, windowDir)[0];
    const away = shEvaluate(e.environment, [-windowDir[0], -windowDir[1], -windowDir[2]])[0];
    expect(toward).toBeGreaterThan(1.4 * away);
    expect(e.environment[0]![0] / 0.282095 / (4 * Math.PI)).toBeGreaterThan(0.5 * e.intensity);
  });

  it('survives auto-exposure changing from frame to frame', () => {
    const est = new LightEstimator();
    lookAround(est, { base: [0.12, 0.12, 0.12], light: { dir: windowDir, power: 30, peak: 2.5 } }, (i) => 0.5 + (i % 7) * 0.15);
    const e = est.estimate();
    expect(e.main).not.toBeNull();
    expect(angleDeg(e.main!.dir, windowDir)).toBeLessThan(20);
  });

  it('reports no main light in an evenly lit room, and none without poses', () => {
    const even = new LightEstimator();
    lookAround(even, { base: [0.2, 0.2, 0.2] });
    expect(even.estimate().main).toBeNull();
    const noPose = new LightEstimator();
    lookAround(noPose, { base: [0.12, 0.12, 0.12], light: { dir: windowDir, power: 30, peak: 2.5 } }, () => 1, false);
    const e = noPose.estimate();
    expect(e.main).toBeNull();
    expect(e.coverage).toBe(0);
    expect(e.frames).toBeGreaterThan(0);
  });

  it('warm light gives a warm colour, dark room a low intensity', () => {
    const warm = new LightEstimator();
    lookAround(warm, { base: [0.3, 0.2, 0.1] });
    const c = warm.estimate().color;
    expect(c[0]).toBeCloseTo(1, 5);
    expect(c[2]).toBeLessThan(0.8);
    expect(c[2]).toBeGreaterThan(0.5); // only part of the tint is kept
    const dark = new LightEstimator();
    lookAround(dark, { base: [0.005, 0.005, 0.005] });
    expect(dark.estimate().intensity).toBeLessThan(0.15);
  });

  it('a single glance at the window is not yet a confident direction', () => {
    const est = new LightEstimator();
    const eye: Vec3 = [0, 1.4, 0];
    const T = lookAtCV(eye, [eye[0] + windowDir[0], eye[1] + windowDir[1], eye[2] + windowDir[2]]);
    for (let i = 0; i < 10; i++) est.push(frame(T, { base: [0.12, 0.12, 0.12], light: { dir: windowDir, power: 30, peak: 2.5 } }), W, H, i * 100, T, HFOV);
    const e = est.estimate();
    expect(e.coverage).toBeLessThan(0.4);
    if (e.main) expect(e.main.confidence).toBeLessThan(0.6);
  });
});
