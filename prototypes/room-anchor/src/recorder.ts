/**
 * Collects P0-04 bench records on the device and exports them as JSONL.
 * Records are kept in localStorage so a run survives an app restart
 * (needed for the "app-restart" relocalization case).
 */
import type { BenchRecord, Lighting, RunRecord } from '../../../bench/src/schema.ts';
import type { KV, RelocMethod } from './store.ts';

const KEY = 'ar-map.proto.bench.v1';
/** Storage key per prototype, so two prototypes on one origin do not share (or clear) each other's buffer. */
export const BENCH_KEY_ROOM_ANCHOR = KEY;
export const MAX_RECORDS = 20_000;

export class Recorder {
  private records: BenchRecord[];

  constructor(
    private readonly kv: KV,
    private readonly key: string = KEY,
  ) {
    this.records = this.loadRaw();
  }

  private loadRaw(): BenchRecord[] {
    const raw = this.kv.getItem(this.key);
    if (!raw) return [];
    try {
      const x = JSON.parse(raw) as unknown;
      // Records are re-validated by the analyzer on export; here we only guard the shape.
      return Array.isArray(x) ? (x.filter((r) => typeof r === 'object' && r !== null) as BenchRecord[]) : [];
    } catch {
      return [];
    }
  }

  private persist(): void {
    this.kv.setItem(this.key, JSON.stringify(this.records));
  }

  add(r: BenchRecord): void {
    if (this.records.length >= MAX_RECORDS) throw new RangeError('bench buffer full, export and clear');
    this.records.push(r);
    this.persist();
  }

  /** Current run of a room, if one was started and not cleared. */
  findRun(runId: string): RunRecord | undefined {
    return this.records.find((r): r is RunRecord => r.kind === 'run' && r.runId === runId);
  }

  count(kind?: BenchRecord['kind']): number {
    return kind ? this.records.filter((r) => r.kind === kind).length : this.records.length;
  }

  all(): readonly BenchRecord[] {
    return this.records;
  }

  toJsonl(): string {
    return this.records.map((r) => JSON.stringify(r)).join('\n') + (this.records.length ? '\n' : '');
  }

  clear(): void {
    this.records = [];
    this.kv.removeItem(this.key);
  }
}

export function newId(prefix: string): string {
  const rnd =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.floor(Math.random() * 2 ** 32).toString(16);
  return `${prefix}${rnd}`;
}

export function isoNow(d = new Date()): string {
  return d.toISOString();
}

export function makeRunRecord(p: {
  runId: string;
  appVersion: string;
  model: string;
  os?: string;
  browser?: string;
  roomId: string;
  lighting: Lighting;
  notes?: string;
  /** Relocalization method id (RelocMethod here, or e.g. "marker-camera-only" in prototypes/camera-marker). */
  method?: RelocMethod | (string & {});
  now?: Date;
}): RunRecord {
  return {
    kind: 'run',
    v: 1,
    runId: p.runId,
    startedAt: isoNow(p.now),
    synthetic: false,
    appVersion: p.appVersion,
    method: p.method ?? 'reference-points-2pt',
    device: {
      model: p.model,
      ...(p.os ? { os: p.os } : {}),
      ...(p.browser ? { browser: p.browser } : {}),
    },
    conditions: { roomId: p.roomId, lighting: p.lighting, ...(p.notes ? { notes: p.notes } : {}) },
  };
}
