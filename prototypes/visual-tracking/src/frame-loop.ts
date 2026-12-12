/**
 * At most one frame in flight: while the worker is busy, offered frames are
 * dropped (the newest one is taken as soon as the worker is free, on the next
 * offer). Counts sent / dropped / done frames and keeps the last 300 worker
 * times for percentiles. DOM-free, unit-tested.
 */
export interface FrameLoopStats {
  sent: number;
  dropped: number;
  done: number;
  errors: number;
  /** Worker time per frame, ms (last 300 frames); NaN before the first frame. */
  workerMsP50: number;
  workerMsP95: number;
  /** Processed frames per second over the last ~1 s window; 0 before it. */
  fps: number;
}

export function percentile(xs: readonly number[], p: number): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]!;
}

export class FrameLoop {
  private busy = false;
  private sent = 0;
  private dropped = 0;
  private doneN = 0;
  private errors = 0;
  private readonly ms: number[] = [];
  private winStart = -1;
  private winCount = 0;
  private fps = 0;

  constructor(
    private readonly send: (tMs: number) => void,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** A new camera frame is available at capture time tMs. Returns true when it was sent. */
  offer(tMs: number): boolean {
    if (this.busy) {
      this.dropped++;
      return false;
    }
    this.busy = true;
    this.sent++;
    try {
      this.send(tMs);
    } catch (e) {
      this.busy = false;
      throw e;
    }
    return true;
  }

  /** The worker answered: its time in ms, or null for an error. */
  done(workerMs: number | null): void {
    this.busy = false;
    if (workerMs === null) {
      this.errors++;
      return;
    }
    this.doneN++;
    this.ms.push(workerMs);
    if (this.ms.length > 300) this.ms.shift();
    const t = this.now();
    if (this.winStart < 0) {
      // The first answer opens the window: frames are counted after it.
      this.winStart = t;
      return;
    }
    this.winCount++;
    if (t - this.winStart >= 1000) {
      this.fps = (this.winCount * 1000) / (t - this.winStart);
      this.winStart = t;
      this.winCount = 0;
    }
  }

  get inFlight(): boolean {
    return this.busy;
  }

  stats(): FrameLoopStats {
    return {
      sent: this.sent,
      dropped: this.dropped,
      done: this.doneN,
      errors: this.errors,
      workerMsP50: percentile(this.ms, 50),
      workerMsP95: percentile(this.ms, 95),
      fps: this.fps,
    };
  }
}
