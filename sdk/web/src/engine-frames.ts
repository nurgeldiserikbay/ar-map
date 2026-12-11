/**
 * ar-map local frames (right-handed, +Y up) ↔ game-engine frames (left-handed,
 * +Y up, +Z forward: Babylon.js with the default `useRightHandedSystem = false`,
 * and Unity). spatial-frames-v1: S = diag(1,1,-1) applied to both bases,
 * t' = S t, R' = S R S, q' = (-qx, -qy, qz, qw) up to sign.
 *
 * WebXR reference spaces are right-handed; Babylon's WebXR layer already flips
 * them into its left-handed scene, so a WebXR session pose in ar-map
 * coordinates and the Babylon world differ by exactly S. A scene created with
 * `useRightHandedSystem = true` needs no conversion: pass `handedness: 'rh'`.
 */
import { isRigid, type Quat, type RigidPose, type Vec3 } from './math.ts';

export type EngineHandedness = 'lh' | 'rh';

export const vecToEngine = (v: Vec3, h: EngineHandedness = 'lh'): Vec3 => (h === 'rh' ? [v[0], v[1], v[2]] : [v[0], v[1], -v[2]]);
export const vecFromEngine = vecToEngine;
export const quatToEngine = (q: Quat, h: EngineHandedness = 'lh'): Quat => (h === 'rh' ? [q[0], q[1], q[2], q[3]] : [-q[0], -q[1], q[2], q[3]]);
export const quatFromEngine = quatToEngine;

/** Converts a rigid pose whose parent AND child are ar-map frames into engine frames. */
export function poseToEngine(p: RigidPose, h: EngineHandedness = 'lh'): RigidPose {
  if (!isRigid(p)) throw new RangeError('pose is not rigid (non-finite or non-unit quaternion)');
  return { t: vecToEngine(p.t, h), q: quatToEngine(p.q, h) };
}
export const poseFromEngine = poseToEngine;
