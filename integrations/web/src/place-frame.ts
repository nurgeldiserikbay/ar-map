/**
 * Place frame of petfriend-docs SPATIAL_PRINT_FORMAT (shared by PetFriend and
 * virtual-world): origin + yaw in the engine's left-handed, +Y up session
 * frame; place +z in session = (sin yaw, 0, cos yaw).
 *
 * The adapters produce such a frame from an ar-map room pose or from an ar-map
 * gravity-aligned marker frame, so the same printed marker gives the same
 * place in both games. Vectors: integrations/vectors/engine-interop-v1.json.
 */
import { finite, isRigid, normalizeAngle, qRotate, type RigidPose, type Vec3 } from './math.ts';
import { vecToEngine } from './engine-frames.ts';

export class PlaceFrame {
  readonly origin: Vec3;
  /** Radians in (-π, π]. */
  readonly yaw: number;

  constructor(origin: Vec3, yaw: number) {
    if (!finite(origin) || !Number.isFinite(yaw)) throw new RangeError('non-finite place frame');
    this.origin = [origin[0], origin[1], origin[2]];
    this.yaw = normalizeAngle(yaw);
  }

  static rotateYaw(yaw: number, v: Vec3): Vec3 {
    const s = Math.sin(yaw), c = Math.cos(yaw);
    return [c * v[0] + s * v[2], v[1], -s * v[0] + c * v[2]];
  }
  /** atan2(x, z): +z is 0, +x is π/2. */
  static yawOf(dir: Vec3): number {
    return Math.atan2(dir[0], dir[2]);
  }

  toSession(place: Vec3): Vec3 {
    const r = PlaceFrame.rotateYaw(this.yaw, place);
    return [r[0] + this.origin[0], r[1] + this.origin[1], r[2] + this.origin[2]];
  }
  toPlace(session: Vec3): Vec3 {
    return PlaceFrame.rotateYaw(-this.yaw, [session[0] - this.origin[0], session[1] - this.origin[1], session[2] - this.origin[2]]);
  }
  yawToSession(placeYaw: number): number {
    return normalizeAngle(placeYaw + this.yaw);
  }
  yawToPlace(sessionYaw: number): number {
    return normalizeAngle(sessionYaw - this.yaw);
  }
  /** Engine quaternion [x,y,z,w] of the place frame (rotation about +Y). */
  engineRotation(): [number, number, number, number] {
    return [0, Math.sin(this.yaw / 2), 0, Math.cos(this.yaw / 2)];
  }
}

function placeFromForward(origin: Vec3, forwardRh: Vec3): PlaceFrame {
  const f = vecToEngine(forwardRh);
  if (Math.hypot(f[0], f[2]) < 0.2) throw new RangeError('frame is not gravity-aligned (forward is near vertical)');
  return new PlaceFrame(vecToEngine(origin), PlaceFrame.yawOf(f));
}

/**
 * Place of an ar-map room: `sessionFromRoom` (right-handed, gravity-aligned,
 * as relocalize() in marker-core returns it) → engine place frame. The engine
 * place axes are the room axes with z flipped (S R S).
 */
export function placeFromRoom(sessionFromRoom: RigidPose): PlaceFrame {
  if (!isRigid(sessionFromRoom)) throw new RangeError('sessionFromRoom is not rigid');
  const z = qRotate(sessionFromRoom.q, [0, 0, 1]);
  return placeFromForward(sessionFromRoom.t, [-z[0], -z[1], -z[2]]);
}

/**
 * Place of one printed marker, matching PetFriend's MarkerFrame rule: floor →
 * forward = top edge of the picture; wall → forward = out of the wall. Input is
 * marker-core's gravity-aligned marker frame (+X = marker right, +Y up,
 * +Z = X × Y; on the floor the picture's top is −Z, on a wall +Z is the normal).
 */
export function placeFromMarker(sessionFromMarker: RigidPose, surface: 'floor' | 'wall'): PlaceFrame {
  if (!isRigid(sessionFromMarker)) throw new RangeError('sessionFromMarker is not rigid');
  const z = qRotate(sessionFromMarker.q, [0, 0, 1]);
  const forward: Vec3 = surface === 'wall' ? z : [-z[0], -z[1], -z[2]];
  return placeFromForward(sessionFromMarker.t, forward);
}
