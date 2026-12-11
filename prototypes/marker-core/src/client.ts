/**
 * Page-side handle of the detection worker. At most one frame is in flight:
 * while the worker is busy, new frames are dropped rather than queued, so
 * latency stays bounded on slow phones (the newest frame wins).
 */
import type { DetectBitmap, DetectReply, DetectRequest } from './protocol.ts';

export interface WorkerLike {
  postMessage(msg: DetectRequest, transfer: Transferable[]): void;
  onmessage: ((ev: MessageEvent<DetectReply>) => void) | null;
  onerror: ((ev: ErrorEvent) => void) | null;
  terminate(): void;
}

/** Vite turns this into a separate worker chunk. */
export function createDetectorWorker(): WorkerLike {
  return new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'marker-detector' }) as unknown as WorkerLike;
}

export interface ClientStats {
  sent: number;
  dropped: number;
  replies: number;
  errors: number;
}

export class DetectorClient {
  private seq = 0;
  private pending: { seq: number; resolve: (r: DetectReply) => void; reject: (e: Error) => void } | null = null;
  private spare: ArrayBuffer | null = null;
  readonly stats: ClientStats = { sent: 0, dropped: 0, replies: 0, errors: 0 };

  constructor(private readonly worker: WorkerLike) {
    worker.onmessage = (ev) => {
      const r = ev.data;
      if (r.buffer) this.spare = r.buffer;
      const p = this.pending;
      if (!p || p.seq !== r.seq) return;
      this.pending = null;
      this.stats.replies++;
      if (r.error) this.stats.errors++;
      p.resolve(r);
    };
    worker.onerror = (ev) => {
      const p = this.pending;
      this.pending = null;
      this.stats.errors++;
      p?.reject(new Error(ev.message || 'detector worker failed'));
    };
  }

  get busy(): boolean {
    return this.pending !== null;
  }

  /**
   * A buffer of at least `bytes` for the caller to fill, reusing the one the
   * worker handed back when possible (avoids a 1–3 MB allocation per frame).
   */
  takeBuffer(bytes: number): ArrayBuffer {
    const b = this.spare && this.spare.byteLength === bytes ? this.spare : new ArrayBuffer(bytes);
    this.spare = null;
    return b;
  }

  /** Returns null (frame dropped) while a previous frame is still being processed. */
  detectRgba(width: number, height: number, buffer: ArrayBuffer, flipY = false): Promise<DetectReply> | null {
    if (this.pending) {
      this.stats.dropped++;
      this.spare ??= buffer;
      return null;
    }
    return this.send({ type: 'rgba', seq: ++this.seq, width, height, buffer, flipY }, [buffer]);
  }

  detectBitmap(bitmap: DetectBitmap['bitmap'], maxSide: number): Promise<DetectReply> | null {
    if (this.pending) {
      this.stats.dropped++;
      bitmap.close();
      return null;
    }
    return this.send({ type: 'bitmap', seq: ++this.seq, bitmap, maxSide }, [bitmap as unknown as Transferable]);
  }

  private send(msg: DetectRequest, transfer: Transferable[]): Promise<DetectReply> {
    this.stats.sent++;
    return new Promise((resolve, reject) => {
      this.pending = { seq: msg.seq, resolve, reject };
      this.worker.postMessage(msg, transfer);
    });
  }

  dispose(): void {
    this.worker.terminate();
    this.pending?.reject(new Error('disposed'));
    this.pending = null;
  }
}
