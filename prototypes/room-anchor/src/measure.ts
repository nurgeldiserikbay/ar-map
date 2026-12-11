/**
 * Pure measurement helpers: turn XR hit-test points into bench quantities.
 * Kept free of WebXR types so they are unit-tested in Node.
 */
import { apply, horizontalNorm, invert, sub, type Pose, type Vec3 } from '../../marker-core/src/math.ts';

/**
 * Error of a re-displayed anchor against the physical mark it was created on.
 * `tapSession` is where the user aimed the reticle at the physical mark (ground truth
 * as seen by the platform tracker). Returns estimate − truth in room coordinates.
 */
export function anchorErrorRoom(sessionFromRoom: Pose, anchorRoom: Vec3, tapSession: Vec3): Vec3 {
  const truthRoom = apply(invert(sessionFromRoom), tapSession);
  return sub(anchorRoom, truthRoom);
}

export function horizontalDistanceFromOrigin(pRoom: Vec3): number {
  return horizontalNorm(pRoom);
}

/** Express a session-frame displacement in room axes (rotation only). */
export function displacementToRoom(sessionFromRoom: Pose, dSession: Vec3): Vec3 {
  const roomFromSession = invert(sessionFromRoom);
  return sub(apply(roomFromSession, dSession), apply(roomFromSession, [0, 0, 0]));
}

/** Accumulates the horizontal length of a walked path from viewer positions, ignoring jitter below `minStepM`. */
export class PathLength {
  private last: Vec3 | null = null;
  total = 0;
  constructor(private readonly minStepM = 0.02) {}
  push(p: Vec3): void {
    if (this.last === null) {
      this.last = p;
      return;
    }
    const step = horizontalNorm(sub(p, this.last));
    if (step >= this.minStepM) {
      this.total += step;
      this.last = p;
    }
  }
}

/** Frame-time window statistics (nearest-rank, same method as the bench). */
export class FrameTimer {
  private times: number[] = [];
  private lastT: number | null = null;
  private windowStart: number | null = null;
  constructor(readonly windowMs = 5000) {}

  /** Returns a finished window summary when `windowMs` has elapsed, else null. */
  tick(nowMs: number): { windowMs: number; frames: number; frameMsP50: number; frameMsP95: number } | null {
    if (this.lastT !== null) this.times.push(nowMs - this.lastT);
    this.lastT = nowMs;
    if (this.windowStart === null) this.windowStart = nowMs;
    const elapsed = nowMs - this.windowStart;
    if (elapsed < this.windowMs || this.times.length === 0) return null;
    const sorted = [...this.times].sort((a, b) => a - b);
    const pick = (p: number) => sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]!;
    const out = { windowMs: elapsed, frames: sorted.length, frameMsP50: pick(50), frameMsP95: pick(95) };
    this.times = [];
    this.windowStart = nowMs;
    return out;
  }

  reset(): void {
    this.times = [];
    this.lastT = null;
    this.windowStart = null;
  }
}
