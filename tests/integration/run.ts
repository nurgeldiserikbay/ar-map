/** Feeds simulator frames through the SDK web session the way a game page does. */
import { MarkerSpatialSession, voCameraPose, voFrameSample, type MarkerSessionOptions, type PoseEstimate, type RigidPose, type TrackingState } from '../../sdk/web/src/index.ts';
import type { FrameRecord } from '../../prototypes/visual-tracking/sim/runner.ts';

export interface Step {
  rec: FrameRecord;
  /** Estimate delivered for this frame, if any. */
  est: PoseEstimate | null;
  camera: RigidPose | null;
  state: TrackingState;
}

export function driveSession(frames: readonly FrameRecord[], o: Omit<MarkerSessionOptions, 'worldTracking' | 'schedule'>): { session: MarkerSpatialSession; steps: Step[]; states: TrackingState[] } {
  const q: Array<() => void> = [];
  const session = new MarkerSpatialSession({ ...o, worldTracking: true, source: 'p0-07-vo', schedule: (f) => q.push(f) });
  let last: PoseEstimate | null = null;
  const states: TrackingState[] = [];
  session.subscribePose((p) => (last = p));
  session.subscribeState((s) => states.push(s));
  const steps: Step[] = [];
  for (const rec of frames) {
    last = null;
    session.push(voFrameSample(rec.out));
    while (q.length) q.shift()!();
    steps.push({ rec, est: last, camera: voCameraPose(rec.out), state: session.trackingState });
  }
  return { session, steps, states };
}
