/**
 * One "hold" of the detection-range test: the phone is held still at a
 * tape-measured distance from a marker while N images are processed.
 * Produces a bench `marker-range` record (bench/src/schema.ts).
 */
import type { MarkerRangeRecord, MarkerSurface } from '../../../bench/src/schema.ts';
import { percentile } from '../../../bench/src/stats.ts';

export interface HoldConfig {
  runId: string;
  markerId: number;
  sizeM: number;
  surface: MarkerSurface;
  distanceM: number;
  viewAngleDeg?: number;
  frames: number;
}

export class RangeHold {
  private n = 0;
  private hit = 0;
  private dist: number[] = [];
  private ms: number[] = [];
  private size: { w: number; h: number } | null = null;
  private intr: MarkerRangeRecord['intrinsics'] = 'prior';

  constructor(readonly cfg: HoldConfig) {
    if (!(cfg.distanceM >= 0.05 && cfg.distanceM <= 100)) throw new RangeError('distance must be 0.05–100 m');
    if (!(cfg.frames >= 5 && cfg.frames <= 1000)) throw new RangeError('frames must be 5–1000');
  }

  get done(): boolean {
    return this.n >= this.cfg.frames;
  }

  get progress(): { frames: number; detected: number } {
    return { frames: this.n, detected: this.hit };
  }

  /** One processed image. `distanceEstM` = estimated camera→marker distance if the marker was found. */
  push(p: { width: number; height: number; found: boolean; distanceEstM?: number; detectMs: number; intrinsics: MarkerRangeRecord['intrinsics'] }): void {
    if (this.done) return;
    if (this.size && (this.size.w !== p.width || this.size.h !== p.height)) throw new RangeError('image size changed during the hold');
    this.size = { w: p.width, h: p.height };
    this.n++;
    this.ms.push(p.detectMs);
    this.intr = p.intrinsics;
    if (p.found) {
      this.hit++;
      if (p.distanceEstM !== undefined && Number.isFinite(p.distanceEstM)) this.dist.push(p.distanceEstM);
    }
  }

  record(t: string): MarkerRangeRecord {
    if (!this.size || this.n === 0) throw new RangeError('no frames');
    return {
      kind: 'marker-range',
      v: 1,
      runId: this.cfg.runId,
      t,
      markerId: this.cfg.markerId,
      sizeM: this.cfg.sizeM,
      surface: this.cfg.surface,
      distanceM: this.cfg.distanceM,
      ...(this.cfg.viewAngleDeg !== undefined ? { viewAngleDeg: this.cfg.viewAngleDeg } : {}),
      imageWidth: this.size.w,
      imageHeight: this.size.h,
      frames: this.n,
      detectedFrames: this.hit,
      ...(this.dist.length ? { distanceEstP50M: percentile(this.dist, 50) } : {}),
      intrinsics: this.intr,
      detectMsP50: percentile(this.ms, 50),
    };
  }
}
