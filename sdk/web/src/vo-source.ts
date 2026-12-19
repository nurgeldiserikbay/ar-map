/**
 * Visual odometry (prototypes/visual-tracking, P0-07) as a pose provider of
 * MarkerSpatialSession. Game-agnostic: any web game with the VO tracker feeds
 * it the same way.
 *
 * Choice (within sdk-v1 / sdk-server-v1, no new public API): VO is the
 * platform's WORLD TRACKING, i.e. a STANDARD stream, not a sequence of LIGHT
 * marker fixes. The session frame is the VO odometry frame. The tracker
 * starts from the printed marker (or relocalises against a prior map), so its
 * frame already is the room / map frame: T_session_from_room is constant
 * (identity unless the room was bound with the marker elsewhere). Why not
 * RoomFix-per-frame in LIGHT: LIGHT drops the pose 300 ms after the marker
 * leaves view, which throws away exactly what VO adds.
 *
 * Mapping of the tracker output to the provider input (sdk-server-v1 §3):
 *   tracking / limited → world tracking / limited, fix ok (or conflict);
 *   initializing       → limited, no fix (nothing emitted before the first pose);
 *   lost               → lost: the session drops the room pose, and the next
 *                        pose opens a new epoch (the VO frame may have been
 *                        re-initialised).
 * Markerless start (issue #318): until the tracker reports `start.phase === 'ready'`
 * the map's metric scale is only assumed, so the sample is `limited` with no fix
 * (the session gives no room pose and the game places nothing). The camera pose
 * (voCameraPose) is available meanwhile, e.g. for a reticle.
 * Estimates stay uncalibrated: VO has no covariance yet.
 *
 * Camera: with VO there is no platform camera (no WebXR), so the game drives
 * its camera from the tracker's display pose, map ← camera in graphics axes
 * (−Z forward). `poseToEngine` turns it into the engine camera (+Z forward,
 * LH) with the same S as every other pose.
 */
import { IDENTITY_POSE, isRigid, type RigidPose } from './math.ts';
import type { FrameSample, WorldTracking } from './session.ts';

/** Structural subset of visual-tracking's FrameOutput. */
export interface VoOutput {
  tMs: number;
  state: 'initializing' | 'tracking' | 'limited' | 'lost';
  /** map ← camera (graphics camera axes, −Z forward); null when not tracking. */
  pose: RigidPose | null;
  consistency: 'unverified' | 'consistent' | 'conflict';
  /** How the map started (visual-tracking StartStatus); absent in older trackers = ready once posed. */
  start?: VoStart;
}

/** Structural subset of visual-tracking's StartStatus. */
export interface VoStart {
  mode: 'marker' | 'floor';
  phase: 'searching' | 'measuring' | 'ready';
  scaleSource: 'marker' | 'imu' | 'assumed' | null;
  /** 1σ of the map scale, relative; null while unknown. */
  scaleSigma: number | null;
  hint: string | null;
}

function hasPose(out: VoOutput): boolean {
  return (out.state === 'tracking' || out.state === 'limited') && out.pose !== null && isRigid(out.pose);
}

/** Metric frame available for placement. Games may additionally require full tracking. */
export function voReady(out: VoOutput): boolean {
  return hasPose(out) && out.consistency !== 'conflict' && (!out.start || out.start.phase === 'ready');
}

export interface VoSourceOptions {
  /** T_vo_from_room: where the room (map) frame lies in the VO frame. Identity when the tracker's marker is the room origin. */
  roomInVo?: RigidPose;
}

const WORLD: Record<VoOutput['state'], WorldTracking> = { tracking: 'tracking', limited: 'limited', initializing: 'limited', lost: 'lost' };

/** One provider sample for MarkerSpatialSession.push(), from one tracker frame. */
export function voFrameSample(out: VoOutput, o: VoSourceOptions = {}): FrameSample {
  const room = o.roomInVo ?? IDENTITY_POSE;
  if (!isRigid(room)) throw new RangeError('roomInVo is not rigid');
  const ready = !out.start || out.start.phase === 'ready';
  const world = WORLD[out.state];
  const posed = ready && hasPose(out);
  // A restarted floor map is a different coordinate frame. A plain 'none'
  // fix would let STANDARD keep emitting the old binding indefinitely.
  if (!ready || (!posed && (out.state === 'tracking' || out.state === 'limited'))) {
    return { captureMonotonicMs: out.tMs, world: out.state === 'lost' ? 'lost' : 'limited', fix: { kind: 'none' }, invalidateRoom: true };
  }
  const fix: FrameSample['fix'] = !posed
    ? { kind: 'none' }
    : out.consistency === 'conflict'
      ? { kind: 'conflict' }
      : { kind: 'ok', sessionFromRoom: { t: [...room.t], q: [...room.q] }, consistency: out.consistency };
  return { captureMonotonicMs: out.tMs, world, fix };
}

/** Camera pose in the session frame (= VO frame), graphics axes; null when the tracker has none. */
export function voCameraPose(out: VoOutput): RigidPose | null {
  return out.pose && isRigid(out.pose) ? { t: [...out.pose.t], q: [...out.pose.q] } : null;
}
