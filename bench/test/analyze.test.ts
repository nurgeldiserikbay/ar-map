import { describe, expect, it } from 'vitest';
import { analyze, toMarkdown } from '../src/analyze.ts';
import type { BenchRecord } from '../src/schema.ts';
import { generateSynthetic, toJsonl } from '../src/synthetic.ts';
import { parseJsonl } from '../src/validate.ts';

const realRun = (runId: string, model = 'SM-A515F'): BenchRecord => ({
  kind: 'run',
  v: 1,
  runId,
  startedAt: '2026-12-11T10:00:00Z',
  synthetic: false,
  appVersion: 'test',
  method: 'reference-points-2pt',
  device: { model },
  conditions: { roomId: 'room-a', lighting: 'normal' },
});

function attempts(runId: string, n: number, errM: (i: number) => number, failEvery = 0): BenchRecord[] {
  const out: BenchRecord[] = [];
  for (let i = 0; i < n; i++) {
    const success = !(failEvery && i % failEvery === 0);
    out.push({
      kind: 'reloc',
      v: 1,
      runId,
      attemptId: `a${i}`,
      t: '2026-12-11T10:00:00Z',
      sessionKind: 'app-restart',
      success,
      timeToRelocalizeMs: success ? 1000 + i : null,
    });
    if (success) {
      out.push({
        kind: 'anchor-error',
        v: 1,
        runId,
        attemptId: `a${i}`,
        anchorId: `x${i}`,
        targetId: 'T1',
        measuredBy: 'ruler',
        horizontalM: errM(i),
        distanceFromOriginM: 1.5,
      });
    }
  }
  return out;
}

describe('analyze', () => {
  it('computes exact distribution and passes gates on clean data', () => {
    // 40 errors 0.001..0.040 m → p50 = 0.020, p95 = 0.038 (nearest rank 38)
    const recs = [realRun('r1'), ...attempts('r1', 40, (i) => (i + 1) / 1000)];
    const rep = analyze(recs);
    expect(rep.accuracyGroups).toHaveLength(1);
    const g = rep.accuracyGroups[0]!;
    expect(g.accuracy.ruler!.horizontalM.p50).toBeCloseTo(0.02);
    expect(g.accuracy.ruler!.horizontalM.p95).toBeCloseTo(0.038);
    expect(g.relocalization.successes).toBe(40);
    expect(g.gates.map((x) => x.status)).toEqual(['pass', 'pass', 'pass']);
  });

  it('flags small samples as insufficient instead of passing', () => {
    const rep = analyze([realRun('r1'), ...attempts('r1', 5, () => 0.01)]);
    expect(rep.accuracyGroups[0]!.gates.every((x) => x.status === 'insufficient-data')).toBe(true);
  });

  it('fails the accuracy gate when p95 exceeds the threshold', () => {
    const rep = analyze([realRun('r1'), ...attempts('r1', 30, (i) => (i < 25 ? 0.02 : 0.3))]);
    expect(rep.accuracyGroups[0]!.gates[0]!.status).toBe('fail');
  });

  it('counts failures and keeps devices separate', () => {
    const recs = [realRun('r1'), realRun('r2', '23090RA98G'), ...attempts('r1', 10, () => 0.01, 5), ...attempts('r2', 10, () => 0.01)];
    const rep = analyze(recs);
    expect(rep.accuracyGroups.map((g) => g.device)).toEqual(['23090RA98G', 'SM-A515F']);
    const a51 = rep.accuracyGroups.find((g) => g.device === 'SM-A515F')!;
    expect(a51.relocalization.attempts).toBe(10);
    expect(a51.relocalization.successes).toBe(8);
    expect(a51.relocalization.failureReasons).toEqual({ unspecified: 2 });
  });

  it('rejects dangling references and errors on failed attempts', () => {
    expect(() => analyze(attempts('nope', 1, () => 0.01))).toThrow(/unknown runId/);
    const bad: BenchRecord[] = [
      realRun('r1'),
      { kind: 'reloc', v: 1, runId: 'r1', attemptId: 'a0', t: '2026-12-11T10:00:00Z', sessionKind: 'app-restart', success: false, timeToRelocalizeMs: null },
      { kind: 'anchor-error', v: 1, runId: 'r1', attemptId: 'a0', anchorId: 'x', targetId: 'T1', measuredBy: 'ruler', horizontalM: 0.01, distanceFromOriginM: 1 },
    ];
    expect(() => analyze(bad)).toThrow(/failed attempt/);
  });

  it('refuses synthetic data by default and never mixes it with real data', () => {
    const synth = generateSynthetic({ seed: 1, runId: 's1', device: 'SYNTH', attempts: 10, failureRate: 0, sigmaM: 0.02 });
    expect(() => analyze(synth)).toThrow(/synthetic/);
    expect(() => analyze([...synth, realRun('r1')], { allowSynthetic: true })).toThrow(/must not be analysed together/);
    const md = toMarkdown(analyze(synth, { allowSynthetic: true }));
    expect(md).toContain('SYNTHETIC DATA');
  });

  it('recovers the known horizontal error distribution from synthetic data (analyzer self-check)', () => {
    // For isotropic 2D Gaussian with per-axis sigma s, horizontal error is Rayleigh:
    // median = s·sqrt(2 ln 2) ≈ 1.177 s, p95 = s·sqrt(-2 ln 0.05) ≈ 2.448 s.
    const s = 0.02;
    const synth = generateSynthetic({ seed: 42, runId: 's1', device: 'SYNTH', attempts: 4000, failureRate: 0.1, sigmaM: s });
    const rep = analyze(parseJsonl(toJsonl(synth)), { allowSynthetic: true });
    const h = rep.accuracyGroups[0]!.accuracy['xr-tap']!.horizontalM;
    expect(h.p50 / s).toBeCloseTo(1.177, 1);
    expect(h.p95 / s).toBeCloseTo(2.448, 1);
    expect(rep.accuracyGroups[0]!.relocalization.rate).toBeGreaterThan(0.88);
    expect(rep.accuracyGroups[0]!.relocalization.rate).toBeLessThan(0.92);
  });

  it('summarises tap repeatability, drift and perf', () => {
    const recs: BenchRecord[] = [
      realRun('r1'),
      { kind: 'tap-repeat', v: 1, runId: 'r1', markId: 'R1', samples: [[0.01, 0, 0], [-0.01, 0, 0]] },
      { kind: 'drift', v: 1, runId: 'r1', markId: 'R1', pathLengthM: 10, durationMs: 30000, returnErrorVec: [0.06, 0.02, 0.08] },
      { kind: 'perf', v: 1, runId: 'r1', t: '2026-12-11T10:00:00Z', windowMs: 5000, frames: 150, frameMsP50: 33.3, frameMsP95: 40, batteryLevel: 0.9 },
      { kind: 'perf', v: 1, runId: 'r1', t: '2026-12-11T10:30:00Z', windowMs: 5000, frames: 150, frameMsP50: 33.3, frameMsP95: 55, batteryLevel: 0.8, batteryTempC: 38.5 },
    ];
    const g = analyze(recs).deviceGroups[0]!;
    expect(g.tapRepeat!.spreadHorizontalRmsM.p50).toBeCloseTo(0.01);
    expect(g.drift!.returnErrorHorizontalM.p50).toBeCloseTo(0.1);
    expect(g.drift!.percentOfPath.p50).toBeCloseTo(1);
    expect(g.perf!.frameMsP95Worst).toBe(55);
    expect(g.perf!.batteryDropPerHour).toBeCloseTo(0.2);
    expect(g.perf!.batteryTempCMax).toBe(38.5);
  });
});
