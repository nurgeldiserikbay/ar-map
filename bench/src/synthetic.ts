/**
 * Deterministic SYNTHETIC record generator. Used only to test the analyzer and
 * to show the report format. Every run it produces has `synthetic: true`, and
 * the analyzer refuses to mix it with real data. It is not a measurement.
 */
import type { BenchRecord, Vec3 } from './schema.ts';

/** Mulberry32: small seeded PRNG so fixtures are reproducible. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gauss(r: () => number): number {
  // Box–Muller
  const u = Math.max(r(), 1e-12);
  const v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export interface SyntheticOptions {
  seed: number;
  runId: string;
  device: string;
  attempts: number;
  failureRate: number;
  /** Per-axis horizontal error sigma, metres. */
  sigmaM: number;
}

export function generateSynthetic(o: SyntheticOptions): BenchRecord[] {
  const r = rng(o.seed);
  const out: BenchRecord[] = [
    {
      kind: 'run',
      v: 1,
      runId: o.runId,
      startedAt: '2026-12-11T00:00:00Z',
      synthetic: true,
      appVersion: 'synthetic',
      method: 'reference-points-2pt',
      device: { model: o.device },
      conditions: { roomId: 'synthetic-room', lighting: 'normal' },
    },
  ];
  for (let i = 0; i < o.attempts; i++) {
    const attemptId = `a${i}`;
    const success = r() >= o.failureRate;
    out.push({
      kind: 'reloc',
      v: 1,
      runId: o.runId,
      attemptId,
      t: new Date(Date.UTC(2026, 11, 11, 0, 0, i)).toISOString(),
      sessionKind: 'app-restart',
      success,
      timeToRelocalizeMs: success ? 2000 + 3000 * r() : null,
      ...(success ? {} : { failureReason: 'tracking-lost' }),
    });
    if (!success) continue;
    const d = 0.5 + 3 * r();
    const e: Vec3 = [gauss(r) * o.sigmaM, gauss(r) * o.sigmaM * 0.3, gauss(r) * o.sigmaM];
    out.push({
      kind: 'anchor-error',
      v: 1,
      runId: o.runId,
      attemptId,
      anchorId: `anc${i}`,
      targetId: 'T1',
      measuredBy: 'xr-tap',
      errorVec: e,
      horizontalM: Math.hypot(e[0], e[2]),
      verticalM: e[1],
      distanceFromOriginM: d,
    });
  }
  return out;
}

export function toJsonl(records: readonly BenchRecord[]): string {
  return records.map((x) => JSON.stringify(x)).join('\n') + '\n';
}
