import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PlaceFrame, placeFromMarker, placeFromRoom, poseToEngine, quatToEngine, vecToEngine, qRotate, type Quat, type Vec3 } from '../src/index.ts';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
type P = { t: Vec3; q: Quat };
const V: {
  placeYaw: { id: string; yawDeg: number; forward: Vec3 }[];
  placeFrame: { id: string; origin: Vec3; yawDeg: number; place: Vec3; session: Vec3 }[];
  roomToPlace: { id: string; sessionFromRoom: P; origin: Vec3; yawDeg: number; roomPointRh: Vec3; sessionPointEngine: Vec3 }[];
  markerToPlace: { id: string; surface: 'floor' | 'wall'; sessionFromMarker: P; origin: Vec3; yawDeg: number }[];
  poseToEngine: { id: string; rh: P; engine: P }[];
} = JSON.parse(readFileSync(here('../../vectors/engine-interop-v1.json'), 'utf8'));
const F = JSON.parse(readFileSync(here('../../../tests/contracts/frame-vectors.json'), 'utf8'));
const DEG = Math.PI / 180;
const close = (a: readonly number[], b: readonly number[], tol = 1e-9) => a.forEach((x, i) => expect(Math.abs(x - b[i]!)).toBeLessThanOrEqual(tol));
const sameRot = (a: Quat, b: Quat) => expect(Math.abs(Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]) - 1)).toBeLessThan(1e-12);
const yawDiffDeg = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

describe('tests/contracts/frame-vectors.json (Unity rows = engine)', () => {
  it('local-to-unity', () => {
    const v = F.vectors.find((x: { id: string }) => x.id === 'local-to-unity');
    close(vecToEngine(v.input), v.expected);
  });
  it('yaw90-to-unity', () => {
    const v = F.vectors.find((x: { id: string }) => x.id === 'yaw90-to-unity');
    sameRot(quatToEngine(v.q), v.expected);
  });
});

describe('engine-interop-v1.json', () => {
  it.each(V.placeYaw)('$id', (v) => {
    close(PlaceFrame.rotateYaw(v.yawDeg * DEG, [0, 0, 1]), v.forward);
  });
  it.each(V.placeFrame)('$id', (v) => {
    const f = new PlaceFrame(v.origin, v.yawDeg * DEG);
    close(f.toSession(v.place), v.session);
    close(f.toPlace(v.session), v.place);
  });
  it.each(V.roomToPlace)('$id', (v) => {
    const f = placeFromRoom(v.sessionFromRoom);
    close(f.origin, v.origin);
    expect(yawDiffDeg(f.yaw / DEG, v.yawDeg)).toBeLessThan(1e-9);
    // the room point, in place coordinates (= engine axes), lands where the RH pose puts it
    close(f.toSession(vecToEngine(v.roomPointRh)), v.sessionPointEngine);
    const r = qRotate(v.sessionFromRoom.q, v.roomPointRh);
    close(vecToEngine([r[0] + v.sessionFromRoom.t[0], r[1] + v.sessionFromRoom.t[1], r[2] + v.sessionFromRoom.t[2]]), v.sessionPointEngine);
  });
  it.each(V.markerToPlace)('$id', (v) => {
    const f = placeFromMarker(v.sessionFromMarker, v.surface);
    close(f.origin, v.origin);
    expect(yawDiffDeg(f.yaw / DEG, v.yawDeg)).toBeLessThan(1e-9);
  });
  it.each(V.poseToEngine)('$id', (v) => {
    const e = poseToEngine(v.rh);
    close(e.t, v.engine.t);
    sameRot(e.q, v.engine.q);
  });
});

describe('guards', () => {
  it('refuses non-rigid poses and vertical frames', () => {
    expect(() => poseToEngine({ t: [0, 0, 0], q: [0, 0, 0, 2] })).toThrow(RangeError);
    expect(() => poseToEngine({ t: [NaN, 0, 0], q: [0, 0, 0, 1] })).toThrow(RangeError);
    // room frame tipped 90° about X: its forward is vertical
    expect(() => placeFromRoom({ t: [0, 0, 0], q: [Math.SQRT1_2, 0, 0, Math.SQRT1_2] })).toThrow(RangeError);
    expect(() => new PlaceFrame([0, 0, Infinity], 0)).toThrow(RangeError);
  });
  it('S R S round trip on random poses', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    for (let i = 0; i < 500; i++) {
      const raw: Quat = [rnd(), rnd(), rnd(), rnd()];
      const n = Math.hypot(...raw);
      const q = raw.map((x) => x / n) as Quat;
      const t: Vec3 = [rnd() * 10, rnd() * 10, rnd() * 10];
      const p: Vec3 = [rnd(), rnd(), rnd()];
      const e = poseToEngine({ t, q });
      // engine transform of S p equals S of RH transform of p
      const rh = qRotate(q, p).map((x, k) => x + t[k]!) as Vec3;
      const en = qRotate(e.q, vecToEngine(p)).map((x, k) => x + e.t[k]!) as Vec3;
      close(en, vecToEngine(rh), 1e-12);
    }
  });
});
