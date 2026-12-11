/**
 * Frame conversions of docs/contracts/spatial-frames-v1.md (TS reference).
 *
 * Local core: right-handed, metres, +Y up. ENU is used only for geographic
 * anchoring; Unity is reached through an adapter (left-handed, Y up).
 *  - local (+X east, +Y up, +Z south) → ENU: B = [[1,0,0],[0,0,-1],[0,1,0]],
 *    det +1, v' = B v, R' = B R Bᵀ. For a proper rotation B the quaternion
 *    maps as q' = (B·q_xyz, q_w).
 *  - local → Unity: S = diag(1,1,-1) (a reflection), t' = S t, R' = S R S,
 *    q' = (-qx, -qy, qz, qw) up to sign. S itself is not a quaternion.
 *  - WGS84 geodetic → ECEF and ECEF delta → ENU at a reference point.
 * A basis conversion is NOT localization: an arbitrary room needs a measured
 * T_ENU_from_room with uncertainty (see the contract).
 */
import type { Pose, Quat, Vec3 } from './math.ts';

export const localToEnu = (v: Vec3): Vec3 => [v[0], -v[2], v[1]];
export const enuToLocal = (v: Vec3): Vec3 => [v[0], v[2], -v[1]];
export const localToUnity = (v: Vec3): Vec3 => [v[0], v[1], -v[2]];
export const unityToLocal = localToUnity;

export function quatLocalToEnu(q: Quat): Quat {
  const [x, y, z] = localToEnu([q[0], q[1], q[2]]);
  return [x, y, z, q[3]];
}
export function quatEnuToLocal(q: Quat): Quat {
  const [x, y, z] = enuToLocal([q[0], q[1], q[2]]);
  return [x, y, z, q[3]];
}
export const quatLocalToUnity = (q: Quat): Quat => [-q[0], -q[1], q[2], q[3]];
export const quatUnityToLocal = quatLocalToUnity;

/** Both parent and child bases converted (R' = B R Bᵀ, t' = B t). */
export const poseLocalToEnu = (p: Pose): Pose => ({ t: localToEnu(p.t), q: quatLocalToEnu(p.q) });
export const poseLocalToUnity = (p: Pose): Pose => ({ t: localToUnity(p.t), q: quatLocalToUnity(p.q) });

export const WGS84_A = 6378137;
export const WGS84_F = 1 / 298.257223563;
export const WGS84_E2 = WGS84_F * (2 - WGS84_F);
const DEG = Math.PI / 180;

/** Geodetic latitude/longitude in degrees, ellipsoidal height in metres → ECEF metres. */
export function ecefFromLla(latDeg: number, lonDeg: number, h: number): Vec3 {
  if (![latDeg, lonDeg, h].every(Number.isFinite) || Math.abs(latDeg) > 90) throw new RangeError('invalid geodetic coordinates');
  const phi = latDeg * DEG;
  const lam = lonDeg * DEG;
  const s = Math.sin(phi);
  const c = Math.cos(phi);
  const n = WGS84_A / Math.sqrt(1 - WGS84_E2 * s * s);
  return [(n + h) * c * Math.cos(lam), (n + h) * c * Math.sin(lam), (n * (1 - WGS84_E2) + h) * s];
}

/** ENU coordinates of an ECEF point relative to a reference point given in geodetic degrees. */
export function enuFromEcef(p: Vec3, refLatDeg: number, refLonDeg: number, refH: number): Vec3 {
  const o = ecefFromLla(refLatDeg, refLonDeg, refH);
  const d: Vec3 = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
  const phi = refLatDeg * DEG;
  const lam = refLonDeg * DEG;
  const sp = Math.sin(phi), cp = Math.cos(phi), sl = Math.sin(lam), cl = Math.cos(lam);
  return [-sl * d[0] + cl * d[1], -sp * cl * d[0] - sp * sl * d[1] + cp * d[2], cp * cl * d[0] + cp * sl * d[1] + sp * d[2]];
}

/** Angular distance between two rotations, radians; q and -q are equal. */
export function quatAngle(a: Quat, b: Quat): number {
  const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return 2 * Math.acos(Math.min(1, d));
}
