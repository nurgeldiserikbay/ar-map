/**
 * Local test-fixture recording (ADR P0-07 §1): timestamped grey frames at the
 * tracking resolution, intrinsics, orientation, dropped frames and optional
 * IMU samples. Only with the explicit consent checkbox; kept in memory and
 * saved to a file on the phone by the user; never uploaded by the app.
 *
 * File: "VTREC1\n" + uint32 LE header length + header JSON + frames (w·h bytes each).
 */

import type { ImuSample as TrackerImuSample } from './imu.ts';

export interface ImuSample {
  /** performance.now() of the event, ms. */
  tMs: number;
  kind: 'motion' | 'orientation';
  /** motion: accelerationIncludingGravity x,y,z (m/s²) + rotationRate alpha,beta,gamma (°/s); orientation: alpha,beta,gamma (°). */
  v: number[];
  /** DeviceMotionEvent.interval, ms (motion only). */
  interval?: number;
}

export interface RecordingHeader {
  format: 'ar-map/p0-07-recording';
  version: 1;
  /** Always true here: written only with consent. Personal frames must not be committed or uploaded. */
  consented: true;
  synthetic: false;
  createdAt: string;
  width: number;
  height: number;
  /** Intrinsics used by the tracker at the tracking resolution (source: fixed / estimated / prior). */
  K: { fx: number; fy: number; cx: number; cy: number; width: number; height: number } | null;
  intrinsicsSource: string;
  marker: { id: number; sizeM: number };
  /** screen.orientation.type at start. */
  orientation: string;
  userAgent: string;
  frames: { tMs: number }[];
  /** Frames the page could not deliver to the worker (busy), with their times. */
  droppedMs: number[];
  imu: ImuSample[];
  /**
   * Lab recordings (lab.html) only, optional: the tracker-format IMU samples (imu.ts) the page posted with each
   * recorded frame, the performance level the worker reported after each frame, and the worker start settings.
   * Enough for bench/replay-rec.ts to feed the tracker what it saw on the phone.
   */
  frameImu?: TrackerImuSample[][];
  levels?: (number | null)[];
  start?: Record<string, unknown>;
}

const MAGIC = 'VTREC1\n';

export class Recorder {
  readonly frames: Uint8Array[] = [];
  readonly times: number[] = [];
  readonly dropped: number[] = [];
  readonly imu: ImuSample[] = [];
  constructor(
    readonly maxFrames: number,
    readonly maxImu = 200_000,
  ) {}

  get full(): boolean {
    return this.frames.length >= this.maxFrames;
  }

  addFrame(tMs: number, gray: Uint8Array): boolean {
    if (this.full) return false;
    this.frames.push(gray);
    this.times.push(tMs);
    return true;
  }

  addImu(s: ImuSample): void {
    if (this.imu.length < this.maxImu) this.imu.push(s);
  }

  bytes(): number {
    return this.frames.reduce((a, f) => a + f.byteLength, 0);
  }

  /** Lab extras (RecordingHeader.frameImu / levels), one entry per recorded frame. */
  readonly frameImu: TrackerImuSample[][] = [];
  readonly levels: (number | null)[] = [];

  encode(meta: Omit<RecordingHeader, 'format' | 'version' | 'consented' | 'synthetic' | 'frames' | 'droppedMs' | 'imu' | 'frameImu' | 'levels'>): Uint8Array[] {
    const header: RecordingHeader = {
      format: 'ar-map/p0-07-recording',
      version: 1,
      consented: true,
      synthetic: false,
      ...meta,
      frames: this.times.map((tMs) => ({ tMs })),
      droppedMs: this.dropped,
      imu: this.imu,
      ...(this.frameImu.length ? { frameImu: this.frameImu, levels: this.levels } : {}),
    };
    const json = new TextEncoder().encode(JSON.stringify(header));
    const len = new Uint8Array(4);
    new DataView(len.buffer).setUint32(0, json.byteLength, true);
    return [new TextEncoder().encode(MAGIC), len, json, ...this.frames];
  }
}

export function decodeRecording(buf: Uint8Array): { header: RecordingHeader; frame(i: number): Uint8Array } {
  const magic = new TextDecoder().decode(buf.subarray(0, MAGIC.length));
  if (magic !== MAGIC) throw new Error('not a P0-07 recording');
  const len = new DataView(buf.buffer, buf.byteOffset + MAGIC.length, 4).getUint32(0, true);
  const start = MAGIC.length + 4;
  const header = JSON.parse(new TextDecoder().decode(buf.subarray(start, start + len))) as RecordingHeader;
  if (header.format !== 'ar-map/p0-07-recording' || header.version !== 1) throw new Error('unsupported recording version');
  const base = start + len;
  const size = header.width * header.height;
  if (buf.byteLength < base + size * header.frames.length) throw new Error('truncated recording');
  return { header, frame: (i) => buf.subarray(base + i * size, base + (i + 1) * size) };
}
