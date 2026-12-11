/**
 * Runs tests/contracts/frame-vectors.json (spatial-frames-v1 acceptance)
 * against the TS reference conversions. Every vector id must be handled:
 * a new fixture without a runner case fails instead of being skipped.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ecefFromLla,
  enuFromEcef,
  enuToLocal,
  localToEnu,
  localToUnity,
  poseLocalToEnu,
  poseLocalToUnity,
  quatAngle,
  quatLocalToEnu,
  quatLocalToUnity,
} from '../src/frames.ts';
import { apply, compose, invert, qFromYaw, qMul, qNormalize, qRotate, type Pose, type Quat, type Vec3 } from '../src/math.ts';

const TOL_M = 1e-9; // translations, metres (contract: double precision)
const TOL_RAD = 1e-7; // quaternion angular distance
const TOL_ECEF_M = 1e-6; // absolute ECEF values are ~6.4e6 m: 1e-9 is below float64 resolution there

interface Vector {
  id: string;
  input?: number[];
  pose?: { t: number[]; q: number[] };
  point?: number[];
  q?: number[];
  lla?: number[];
  expected: number[];
}
const file = fileURLToPath(new URL('../../../tests/contracts/frame-vectors.json', import.meta.url));
const fx = JSON.parse(readFileSync(file, 'utf8')) as { schema: number; conventions: Record<string, string>; vectors: Vector[] };

const v3 = (a: number[] | undefined): Vec3 => {
  if (!a || a.length !== 3) throw new Error('bad vec3');
  return [a[0]!, a[1]!, a[2]!];
};
const q4 = (a: number[] | undefined): Quat => {
  if (!a || a.length !== 4) throw new Error('bad quat');
  return [a[0]!, a[1]!, a[2]!, a[3]!];
};
const maxErr = (a: readonly number[], b: readonly number[]) => Math.max(...a.map((x, i) => Math.abs(x - b[i]!)));

const runners: Record<string, (v: Vector) => void> = {
  'local-to-enu': (v) => expect(maxErr(localToEnu(v3(v.input)), v.expected)).toBeLessThan(TOL_M),
  'enu-to-local': (v) => expect(maxErr(enuToLocal(v3(v.input)), v.expected)).toBeLessThan(TOL_M),
  'local-to-unity': (v) => expect(maxErr(localToUnity(v3(v.input)), v.expected)).toBeLessThan(TOL_M),
  'yaw90-apply': (v) => expect(maxErr(apply({ t: v3(v.pose!.t), q: q4(v.pose!.q) }, v3(v.point)), v.expected)).toBeLessThan(TOL_M),
  'yaw90-to-enu': (v) => expect(quatAngle(quatLocalToEnu(q4(v.q)), q4(v.expected))).toBeLessThan(TOL_RAD),
  'yaw90-to-unity': (v) => expect(quatAngle(quatLocalToUnity(q4(v.q)), q4(v.expected))).toBeLessThan(TOL_RAD),
  'ecef-equator': (v) => expect(maxErr(ecefFromLla(v.lla![0]!, v.lla![1]!, v.lla![2]!), v.expected)).toBeLessThan(TOL_ECEF_M),
  'ecef-north-pole': (v) => expect(maxErr(ecefFromLla(v.lla![0]!, v.lla![1]!, v.lla![2]!), v.expected)).toBeLessThan(TOL_ECEF_M),
};

describe('tests/contracts/frame-vectors.json', () => {
  it('declares the conventions this runner implements', () => {
    expect(fx.schema).toBe(1);
    expect(fx.conventions).toMatchObject({ local: 'RH_Y_UP', geo: 'ENU_Z_UP', unity: 'LH_Y_UP' });
  });
  it('every vector id has a runner', () => {
    expect(fx.vectors.map((v) => v.id).filter((id) => !(id in runners))).toEqual([]);
  });
  for (const v of fx.vectors) it(v.id, () => runners[v.id]?.(v));
});

// Properties the contract lists under Acceptance that the fixture file does not cover yet.
describe('spatial-frames-v1 properties (not yet in the fixture file)', () => {
  let seed = 11;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31) * 2 - 1;
  const randPose = (): Pose => ({ t: [rnd() * 5, rnd() * 5, rnd() * 5], q: qNormalize([rnd(), rnd(), rnd(), rnd()]) });

  it('basis change commutes with apply, compose and inverse (ENU and Unity)', () => {
    for (let k = 0; k < 200; k++) {
      const a = randPose();
      const b = randPose();
      const p: Vec3 = [rnd(), rnd(), rnd()];
      for (const [conv, pose] of [
        [localToEnu, poseLocalToEnu],
        [localToUnity, poseLocalToUnity],
      ] as const) {
        expect(maxErr(apply(pose(a), conv(p)), conv(apply(a, p)))).toBeLessThan(TOL_M);
        const ab = pose(compose(a, b));
        const ab2 = compose(pose(a), pose(b));
        expect(maxErr(ab.t, ab2.t)).toBeLessThan(TOL_M);
        expect(quatAngle(ab.q, ab2.q)).toBeLessThan(TOL_RAD);
        const ia = pose(invert(a));
        const ia2 = invert(pose(a));
        expect(maxErr(ia.t, ia2.t)).toBeLessThan(TOL_M);
        expect(quatAngle(ia.q, ia2.q)).toBeLessThan(TOL_RAD);
      }
    }
  });

  it('q and -q are the same rotation', () => {
    const q = qNormalize([0.3, -0.2, 0.5, 0.7]);
    const nq: Quat = [-q[0], -q[1], -q[2], -q[3]];
    expect(quatAngle(q, nq)).toBe(0);
    expect(maxErr(qRotate(q, [1, 2, 3]), qRotate(nq, [1, 2, 3]))).toBeLessThan(TOL_M);
  });

  it('yaw about local +Y becomes yaw about ENU Up: east turns to north', () => {
    const q = qFromYaw(Math.PI / 2);
    const e = poseLocalToEnu({ t: [0, 0, 0], q });
    expect(maxErr(qRotate(e.q, [1, 0, 0]), [0, 1, 0])).toBeLessThan(TOL_M);
    expect(quatAngle(qMul(quatLocalToEnu(q), quatLocalToEnu(q)), quatLocalToEnu(qMul(q, q)))).toBeLessThan(TOL_RAD);
  });

  it('ENU of the reference point is zero, and Up is along the ellipsoid normal near the pole', () => {
    for (const [lat, lon] of [
      [43.24, 76.89],
      [89.9999, 12],
      [-89.9999, -170],
      [0, 180],
    ] as const) {
      expect(maxErr(enuFromEcef(ecefFromLla(lat, lon, 100), lat, lon, 100), [0, 0, 0])).toBeLessThan(1e-6);
      const up = enuFromEcef(ecefFromLla(lat, lon, 110), lat, lon, 100);
      expect(maxErr(up, [0, 0, 10])).toBeLessThan(1e-6);
    }
  });

  it('rejects invalid geodetic input', () => {
    expect(() => ecefFromLla(91, 0, 0)).toThrow();
    expect(() => ecefFromLla(NaN, 0, 0)).toThrow();
  });
});
