/**
 * Puts a game's content root where the ar-map room is, in any engine scene
 * graph: Babylon.js TransformNode (default left-handed scene) works as is; the
 * node type is duck-typed so the adapter does not depend on an engine.
 *
 * Content under the root is authored in place coordinates (engine axes,
 * +Y up, +Z forward), so a saved item keeps its numbers across games.
 */
import { poseToEngine, type EngineHandedness } from './engine-frames.ts';
import type { MarkerSpatialSession } from './session.ts';
import type { PoseEstimate, TrackingState } from './sdk-types.ts';

export interface EngineNodeLike {
  position: { set(x: number, y: number, z: number): unknown };
  /** Must be non-null (Babylon: `node.rotationQuaternion = Quaternion.Identity()`). */
  rotationQuaternion: { set(x: number, y: number, z: number, w: number): unknown } | null;
  setEnabled(enabled: boolean): void;
}

export interface BindOptions {
  handedness?: EngineHandedness;
  /** Keep the root visible while a LIGHT pose is held (`limited`). Default true. */
  showWhileLimited?: boolean;
  /** Called after every applied pose (e.g. to log or to drive a debug HUD). */
  onApplied?: (p: PoseEstimate) => void;
}

/** Writes the session→map pose of an estimate onto a node (engine coordinates). */
export function applyEstimate(node: EngineNodeLike, p: PoseEstimate, handedness: EngineHandedness = 'lh'): void {
  if (!node.rotationQuaternion) throw new TypeError('node.rotationQuaternion must be set (Babylon: Quaternion.Identity())');
  const e = poseToEngine({ t: p.pose.t, q: p.pose.q }, handedness);
  node.position.set(e.t[0], e.t[1], e.t[2]);
  node.rotationQuaternion.set(e.q[0], e.q[1], e.q[2], e.q[3]);
}

/**
 * Follows the session: applies each pose and hides the root when there is no
 * trusted pose (initializing, lost, stopped; and `limited` if asked). Returns
 * an unbind function.
 */
export function bindContentRoot(session: MarkerSpatialSession, node: EngineNodeLike, opts: BindOptions = {}): () => void {
  const h = opts.handedness ?? 'lh';
  const showLimited = opts.showWhileLimited ?? true;
  const visible = (s: TrackingState) => s === 'tracking' || (s === 'limited' && showLimited);
  node.setEnabled(false);
  const offPose = session.subscribePose((p) => {
    if (!visible(p.tracking)) {
      node.setEnabled(false);
      return;
    }
    applyEstimate(node, p, h);
    node.setEnabled(true);
    opts.onApplied?.(p);
  });
  const offState = session.subscribeState((s) => {
    if (!visible(s)) node.setEnabled(false);
  });
  return () => {
    offPose();
    offState();
  };
}
