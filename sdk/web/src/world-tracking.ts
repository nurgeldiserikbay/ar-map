/**
 * World tracking state for every source a game uses (game-agnostic).
 *
 * Games run several trackers: native WebXR, a third-party SLAM, the ar-map VO
 * runtime. Each reports tracking in its own way; this module turns them into
 * one state the game shows the player:
 *   initializing  started, never tracked yet (look for the floor / marker),
 *   tracking      6DoF pose is good,
 *   limited       pose exists but is degraded (rotation-only, emulated
 *                 position, VO without enough structure),
 *   lost          was tracking, now no pose (show "move slowly, more light").
 * Raw readings flicker frame to frame, so a worse state is reported only after
 * it has lasted `downgradeMs` and a better one after `upgradeMs`. Times are ms
 * on one monotonic clock (performance.now() or XRFrame time). No timers: the
 * state is computed when asked.
 * The marker room fix (MarkerSpatialSession) is a separate layer on top.
 */
import type { WorldTracking } from './session.ts';

export type WorldTrackingState = 'initializing' | 'tracking' | 'limited' | 'lost';

/** WebXR: XRFrame.getViewerPose(refSpace) result. No pose = lost; emulatedPosition = rotation only (limited). */
export function xrWorldTracking(viewerPose: { emulatedPosition: boolean } | null | undefined): WorldTracking {
  if (!viewerPose) return 'lost';
  return viewerPose.emulatedPosition ? 'limited' : 'tracking';
}

/** 8th Wall XR engine 'reality.trackingstatus' event: status NORMAL | LIMITED | NOT_AVAILABLE (others = lost). */
export function eighthWallWorldTracking(status: string | null | undefined): WorldTracking {
  if (status === 'NORMAL') return 'tracking';
  if (status === 'LIMITED') return 'limited';
  return 'lost';
}

/** ar-map VO runtime (LiteOutput.state): before the first marker view it has no world yet ('none'). */
export function voWorldTracking(state: 'initializing' | 'tracking' | 'limited' | 'lost'): WorldTracking {
  return state === 'initializing' ? 'none' : state;
}

export interface WorldTrackingMonitorOptions {
  /** A worse raw state must last this long before it is reported, ms. Default 400. */
  downgradeMs?: number;
  /** A better raw state must last this long before it is reported, ms. Default 150. */
  upgradeMs?: number;
}

const RANK: Record<WorldTrackingState, number> = { initializing: 0, lost: 0, limited: 1, tracking: 2 };

export class WorldTrackingMonitor {
  private readonly o: Required<WorldTrackingMonitorOptions>;
  private shown: WorldTrackingState = 'initializing';
  private shownSince: number;
  private raw: WorldTrackingState = 'initializing';
  private rawSince: number;
  private everTracked = false;

  constructor(startMs: number, o: WorldTrackingMonitorOptions = {}) {
    this.o = { downgradeMs: 400, upgradeMs: 150, ...o };
    this.shownSince = this.rawSince = startMs;
  }

  /** A reading of the tracker at `tMs`. 'none' (no world tracking at all) counts as lost. */
  update(tMs: number, world: WorldTracking): void {
    if (!Number.isFinite(tMs)) return;
    const s: WorldTrackingState = world === 'tracking' ? 'tracking' : world === 'limited' ? 'limited' : this.everTracked ? 'lost' : 'initializing';
    if (s !== this.raw) {
      this.raw = s;
      this.rawSince = tMs;
    }
    this.settle(tMs);
  }

  /** The state to show at `nowMs`. */
  state(nowMs: number): WorldTrackingState {
    this.settle(nowMs);
    return this.shown;
  }

  /** How long the shown state has lasted at `nowMs`, ms. */
  sinceMs(nowMs: number): number {
    this.settle(nowMs);
    return Math.max(0, nowMs - this.shownSince);
  }

  /** Back to 'initializing' (a new session, the tracker restarted). */
  reset(nowMs: number): void {
    this.shown = this.raw = 'initializing';
    this.shownSince = this.rawSince = nowMs;
    this.everTracked = false;
  }

  private settle(nowMs: number): void {
    if (this.raw === this.shown) return;
    const better = RANK[this.raw] > RANK[this.shown];
    const wait = better ? this.o.upgradeMs : this.o.downgradeMs;
    if (nowMs - this.rawSince < wait) return;
    this.shown = this.raw;
    this.shownSince = this.rawSince + wait;
    if (this.shown === 'tracking' || this.shown === 'limited') this.everTracked = true;
  }
}
