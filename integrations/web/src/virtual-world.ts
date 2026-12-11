/**
 * virtual-world adapter. The game keeps its own scene, GPS fallback, photo
 * relocalization and storage; ar-map gives it the room frame from printed
 * markers in the form the game already uses for its tree root:
 * RootFix { pos, yaw } with world = turnY(yaw)·local + pos
 * (apps/game/src/room/relocMath.ts), which is the place frame of
 * petfriend-docs SPATIAL_PRINT_FORMAT.
 *
 * Wiring (see integrations/web/README.md): feed MarkerSpatialSession from the
 * marker detector each frame, and hand the driver's fixes to
 * RoomHost.glideRoot(pos, yaw) + rootFound('marker'); on loss call
 * showRoot(false) in LIGHT mode only (in STANDARD the world tracker keeps the
 * root where it was put).
 */
import { placeFromRoom, PlaceFrame } from './place-frame.ts';
import type { MarkerSpatialSession } from './session.ts';
import type { PoseEstimate, TrackingState } from './sdk-types.ts';
import type { Vec3 } from './math.ts';

/** Same shape as virtual-world's RootFix (engine axes, metres, radians). */
export interface RootFix {
  pos: Vec3;
  yaw: number;
}

export interface RootSink {
  /** STANDARD: a new or corrected room frame (virtual-world: glideRoot + rootFound('marker')). */
  settle(fix: RootFix, estimate: PoseEstimate): void;
  /** LIGHT: follow the marker every frame (the camera frame moves with the phone). */
  follow?(fix: RootFix, estimate: PoseEstimate): void;
  /** Show or hide the root (virtual-world: showRoot). */
  show(visible: boolean): void;
}

export interface DriverOptions {
  /** STANDARD: a fix that moved less than this is jitter and is not re-applied. Default 0.05 m (PetFriend re-align rule). */
  reAlignM?: number;
  /** Default 3°. */
  reAlignDeg?: number;
}

/**
 * Turns session estimates into root fixes. STANDARD: one settle per epoch plus
 * a re-settle when the room moved beyond the re-align threshold (only on
 * `consistent` or `unverified` estimates, never on `conflict`). LIGHT: follow
 * every tracking/limited estimate; hide on loss.
 */
export class VirtualWorldRootDriver {
  private lastEpoch = '';
  private last: PlaceFrame | null = null;
  private readonly off: Array<() => void> = [];

  constructor(
    private readonly session: MarkerSpatialSession,
    private readonly sink: RootSink,
    private readonly opts: DriverOptions = {},
  ) {
    const light = session.capabilities().mode === 'LIGHT';
    this.off.push(session.subscribePose((p) => this.onPose(p, light)));
    this.off.push(session.subscribeState((s) => this.onState(s, light)));
  }

  private onPose(p: PoseEstimate, light: boolean): void {
    if (p.consistency === 'conflict') return;
    const frame = placeFromRoom({ t: p.pose.t, q: p.pose.q });
    const fix: RootFix = { pos: frame.origin, yaw: frame.yaw };
    if (light) {
      this.sink.show(true);
      (this.sink.follow ?? this.sink.settle).call(this.sink, fix, p);
      return;
    }
    if (p.tracking !== 'tracking') return;
    const moved = this.last ? movedBeyond(this.last, frame, this.opts.reAlignM ?? 0.05, this.opts.reAlignDeg ?? 3) : true;
    if (p.sessionEpoch !== this.lastEpoch || moved) {
      this.lastEpoch = p.sessionEpoch;
      this.last = frame;
      this.sink.settle(fix, p);
      this.sink.show(true);
    }
  }

  private onState(s: TrackingState, light: boolean): void {
    if (s === 'stopped' || (light && s === 'lost')) this.sink.show(false);
    if (s === 'lost') this.last = null;
  }

  dispose(): void {
    for (const f of this.off.splice(0)) f();
  }
}

function movedBeyond(a: PlaceFrame, b: PlaceFrame, m: number, deg: number): boolean {
  const d = Math.hypot(a.origin[0] - b.origin[0], a.origin[1] - b.origin[1], a.origin[2] - b.origin[2]);
  const dy = Math.abs(b.yawToPlace(a.yaw)) * (180 / Math.PI);
  return d > m || dy > deg;
}
