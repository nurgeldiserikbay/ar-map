/**
 * What a game does with the SDK output, written once for the tests: content
 * root and camera in engine axes (LH, +Y up, +Z forward), and where a map
 * point lands relative to the engine camera. Ground truth is computed from
 * the simulator's cam_from_world (CV axes) independently of the SDK path.
 */
import { composePose, invertPose, poseToEngine, qRotate, vecToEngine, type PoseEstimate, type RigidPose, type Vec3 } from '../../sdk/web/src/index.ts';
import type { Rt } from '../../prototypes/visual-tracking/src/geometry.ts';

export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const norm = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const apply = (p: RigidPose, v: Vec3): Vec3 => {
  const r = qRotate(p.q, v);
  return [r[0] + p.t[0], r[1] + p.t[1], r[2] + p.t[2]];
};

/**
 * SDK path: map point → engine world through the content root
 * (poseToEngine(T_session_from_map)) → engine camera (poseToEngine of the
 * session camera, graphics axes) → point in engine camera coordinates.
 */
export function viaEngine(est: PoseEstimate, sessionFromCameraGL: RigidPose, pMap: Vec3): Vec3 {
  const root = poseToEngine(est.pose);
  const cam = poseToEngine(sessionFromCameraGL);
  const world = apply(root, vecToEngine(pMap));
  return apply(invertPose(cam), world);
}

/** Anchor path: like viaEngine, but the object is an anchor pose under the content root. */
export function anchorViaEngine(est: PoseEstimate, sessionFromCameraGL: RigidPose, mapFromAnchor: RigidPose): Vec3 {
  const root = poseToEngine(est.pose);
  const cam = poseToEngine(sessionFromCameraGL);
  const obj = composePose(root, poseToEngine(mapFromAnchor));
  return apply(invertPose(cam), obj.t);
}

/** Ground truth: CV camera (x right, y down, z forward) → engine camera (x right, y up, z forward). */
export function truthInEngineCamera(camFromWorld: Rt, pWorld: Vec3): Vec3 {
  const R = camFromWorld.R;
  const c: Vec3 = [
    R[0]! * pWorld[0] + R[1]! * pWorld[1] + R[2]! * pWorld[2] + camFromWorld.t[0],
    R[3]! * pWorld[0] + R[4]! * pWorld[1] + R[5]! * pWorld[2] + camFromWorld.t[1],
    R[6]! * pWorld[0] + R[7]! * pWorld[1] + R[8]! * pWorld[2] + camFromWorld.t[2],
  ];
  return [c[0], -c[1], c[2]];
}

/** Engine camera point → session-frame point (what a game hit-test gives the SDK). */
export function sessionPointFromEngineCamera(sessionFromCameraGL: RigidPose, pCamEngine: Vec3): Vec3 {
  const cam = poseToEngine(sessionFromCameraGL);
  return vecToEngine(apply(cam, pCamEngine)); // S is its own inverse
}

export function quantile(xs: readonly number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1) + 0.5))] ?? NaN;
}
