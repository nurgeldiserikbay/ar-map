/**
 * Golden vectors for engine ports of the light estimator, SH helpers and shadows
 * (Unity C#: sdk/unity CoreTests LightVectorTests). Small synthetic frames (24 × 18 RGBA,
 * base64) of a room with a window, seen while looking around, with their camera rotations.
 * Regenerate after an intended change: UPDATE_VECTORS=1 npx vitest run test/light-vectors.test.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LightEstimator, type LightEstimate } from '../src/light-estimate.ts';
import { shIrradiance, shToLeftHanded } from '../src/light-sh.ts';
import { boxCorners, floorShadow, shadowSettings } from '../src/light-shadow.ts';
import { lookAtCV } from '../sim/trajectory.ts';
import { mT, mvec, type Rt, type Vec3 } from '../src/geometry.ts';

const FILE = join(import.meta.dirname, '..', '..', '..', 'sdk', 'vectors', 'light-v0.json');
const W = 24, H = 18, HFOV = 65;
const f = W / 2 / Math.tan((HFOV * Math.PI) / 360);
const toSrgb = (c: number) => Math.round(255 * Math.min(1, c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));
const unit = (v: Vec3): Vec3 => {
  const n = Math.hypot(...v);
  return [v[0] / n, v[1] / n, v[2] / n];
};
const r9 = (x: number) => Math.round(x * 1e9) / 1e9 + 0;
const windowDir = unit([0.8, 0.35, -0.5]);

function frame(T: Rt, exposure: number): Uint8Array {
  const out = new Uint8Array(W * H * 4);
  const Rwc = mT(T.R);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const d = unit(mvec(Rwc, [(x + 0.5 - W / 2) / f, (y + 0.5 - H / 2) / f, 1]));
      const k = 2.5 * Math.max(0, d[0] * windowDir[0] + d[1] * windowDir[1] + d[2] * windowDir[2]) ** 12;
      const i = 4 * (y * W + x);
      out[i] = toSrgb(exposure * (0.14 + k));
      out[i + 1] = toSrgb(exposure * (0.12 + k));
      out[i + 2] = toSrgb(exposure * (0.09 + k));
      out[i + 3] = 255;
    }
  return out;
}

function frames() {
  const eye: Vec3 = [0, 1.4, 0];
  const out: { t: number; R: number[]; rgba: Uint8Array }[] = [];
  let i = 0;
  for (const pitch of [0, 0.5, -0.4])
    for (let yaw = 0; yaw < 360; yaw += 30) {
      const a = (yaw * Math.PI) / 180;
      const T = lookAtCV(eye, [eye[0] + Math.sin(a), eye[1] + pitch, eye[2] - Math.cos(a)]);
      out.push({ t: 100 * ++i, R: [...T.R], rgba: frame(T, 0.6 + (i % 5) * 0.15) });
    }
  return out;
}

const est = (e: LightEstimate) => ({
  intensity: r9(e.intensity),
  color: e.color.map(r9),
  main: e.main && { dir: e.main.dir.map(r9), contrast: r9(e.main.contrast), confidence: r9(e.main.confidence) },
  environment: e.environment.map((c) => c.map(r9)),
  irradiance: shIrradiance(e.environment).map((c) => c.map(r9)),
  environmentLH: shToLeftHanded(e.environment).map((c) => c.map(r9)),
  coverage: r9(e.coverage),
  frames: e.frames,
});

function build() {
  const fr = frames();
  const posed = new LightEstimator();
  const ambientOnly = new LightEstimator();
  fr.forEach((x, i) => {
    posed.push(x.rgba, W, H, x.t, { R: x.R as Rt['R'], t: [0, 0, 0] }, HFOV);
    if (i < 6) ambientOnly.push(x.rgba, W, H, x.t, null, HFOV);
  });
  const ePosed = posed.estimate();
  const eAmb = ambientOnly.estimate();
  const corners = boxCorners([-0.2, 0, -0.3], [0.2, 0.5, 0.3]);
  const shadow = (e: LightEstimate) => {
    const s = shadowSettings(e);
    return {
      shineDir: s.shineDir.map(r9), strength: r9(s.strength), softness: r9(s.softness), directional: s.directional,
      floor: floorShadow(corners, s.shineDir, 0, 0.05).map((p) => p.map(r9)),
    };
  };
  return {
    version: 'light-v0',
    width: W,
    height: H,
    hfovDeg: HFOV,
    frames: fr.map((x) => ({ t: x.t, R: x.R.map(r9), rgba: Buffer.from(x.rgba).toString('base64') })),
    posed: { ...est(ePosed), shadow: shadow(ePosed) },
    ambientOnly: { pushed: 6, ...est(eAmb), shadow: shadow(eAmb) },
    shadowBox: { min: [-0.2, 0, -0.3], max: [0.2, 0.5, 0.3], growM: 0.05 },
  };
}

describe('light golden vectors', () => {
  it('match the committed file (sdk/vectors/light-v0.json)', () => {
    const now = build();
    expect(now.posed.main).not.toBeNull();
    expect(now.ambientOnly.main).toBeNull();
    if (process.env.UPDATE_VECTORS) writeFileSync(FILE, JSON.stringify(now, null, 1) + '\n');
    expect(JSON.parse(readFileSync(FILE, 'utf8'))).toEqual(now);
  });
});
