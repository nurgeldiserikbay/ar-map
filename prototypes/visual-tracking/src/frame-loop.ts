/**
 * Which camera frames go to the worker. While it is busy, offered frames are
 * dropped, with one exception: when the frame in work is expected to finish
 * before the next camera frame comes, this one is sent to wait for it. Without
 * that the worker stands idle until the next camera frame after every answer;
 * sending a second frame always would only make it wait longer in the queue.
 * So a queued frame waits about one camera interval at most, and there are
 * never more than two. The worker's time per frame and the camera interval are
 * measured here; until enough is measured there is one frame in flight.
 *
 * Counts sent / dropped / done frames and keeps the last 300 worker times for
 * percentiles. DOM-free, unit-tested.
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

function keep(xs: number[], x: number): void {
  xs.push(x);
  if (xs.length > KEEP_TIMES) xs.shift();
}

/** Frames in the worker or on the way to it: one in work, one waiting. */
export const MAX_IN_FLIGHT = 2;
/** Measurements needed before a second frame may be sent, and how many are kept. */
const MIN_TIMES = 8;
const KEEP_TIMES = 31;

export class FrameLoop {
  /** When each unanswered frame was offered, oldest first. */
  private readonly flight: number[] = [];
  /** How long the worker path was busy with each of the last frames (capture, transfer, queueing excluded), ms. */
  private readonly busyMs: number[] = [];
  /** Time between the last camera frames, ms. */
  private readonly gapMs: number[] = [];
  private lastOffer = -1;
  private lastDone = -Infinity;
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
    private readonly maxInFlight = MAX_IN_FLIGHT,
  ) {}

  /** A new camera frame is available at capture time tMs. Returns true when it was sent. */
  offer(tMs: number): boolean {
    const t = this.now();
    if (this.lastOffer >= 0) keep(this.gapMs, t - this.lastOffer);
    this.lastOffer = t;
    if (!this.hasRoom(t)) {
      this.dropped++;
      return false;
    }
    this.flight.push(t);
    this.sent++;
    try {
      this.send(tMs);
    } catch (e) {
      this.flight.pop();
      throw e;
    }
    return true;
  }

  private hasRoom(t: number): boolean {
    if (!this.flight.length) return true;
    if (this.flight.length >= this.maxInFlight) return false;
    if (this.busyMs.length < MIN_TIMES || this.gapMs.length < MIN_TIMES) return false;
    const startedAt = Math.max(this.flight[0]!, this.lastDone);
    const left = percentile(this.busyMs, 50) - (t - startedAt);
    return left <= percentile(this.gapMs, 50);
  }

  /** The newest frame never reached the worker: its capture failed or was cancelled, or (`failed` false) a newer one overtook it. */
  cancel(failed = true): void {
    if (this.flight.pop() === undefined) return;
    if (failed) this.errors++;
    else this.dropped++;
  }

  /** The worker answered the oldest frame: its time in ms, or null for an error. */
  done(workerMs: number | null): void {
    const t = this.now();
    const offeredAt = this.flight.shift();
    if (workerMs !== null && offeredAt !== undefined) keep(this.busyMs, t - Math.max(offeredAt, this.lastDone));
    this.lastDone = t;
    if (workerMs === null) {
      this.errors++;
      return;
    }
    this.doneN++;
    this.ms.push(workerMs);
    if (this.ms.length > 300) this.ms.shift();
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
    return this.flight.length > 0;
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
