import { describe, expect, it } from 'vitest';
import { analyze, toMarkdown } from '../src/analyze.ts';
import type { BenchRecord, MarkerRangeRecord } from '../src/schema.ts';
import { validateRecord } from '../src/validate.ts';

const run: BenchRecord = {
  kind: 'run',
  v: 1,
  runId: 'r1',
  startedAt: '2026-12-11T10:00:00Z',
  synthetic: false,
  appVersion: 'test',
  method: 'marker-camera-only',
  device: { model: '23117RA68G' },
  conditions: { roomId: 'room-a', lighting: 'normal' },
};

const hold = (distanceM: number, frames: number, detectedFrames: number, est?: number): MarkerRangeRecord => ({
  kind: 'marker-range',
  v: 1,
  runId: 'r1',
  t: '2026-12-11T10:00:00Z',
  markerId: 3,
  sizeM: 0.17,
  surface: 'wall',
  distanceM,
  imageWidth: 960,
  imageHeight: 720,
  frames,
  detectedFrames,
  intrinsics: 'focal-estimate',
  ...(est !== undefined && { distanceEstP50M: est }),
});

describe('marker-range records', () => {
  it('validate and reject impossible counts and unknown fields', () => {
    expect(validateRecord(hold(1, 50, 50))).toEqual(hold(1, 50, 50));
    expect(() => validateRecord(hold(1, 10, 11))).toThrow(/exceeds/);
    expect(() => validateRecord({ ...hold(1, 10, 1), photo: 'x' })).toThrow(/unknown field/);
    expect(() => validateRecord({ ...hold(1, 10, 1), markerId: 1.5 })).toThrow(/integer/);
  });

  it('reliable range stops at the first distance below the CI threshold', () => {
    const recs = [run, hold(0.5, 100, 100, 0.51), hold(1.0, 100, 99, 1.03), hold(1.5, 100, 70), hold(2.0, 100, 95)];
    const rep = analyze(recs);
    const g = rep.markerRange[0]!;
    expect(g.rows.map((r) => r.distanceM)).toEqual([0.5, 1, 1.5, 2]);
    expect(g.reliableRangeM).toBe(1); // 2.0 m passes alone but 1.5 m does not
    expect(g.rows[1]!.distanceEstRelErr).toBeCloseTo(0.03, 9);
    const md = toMarkdown(rep);
    expect(md).toContain('## Marker detection range');
    expect(md).toContain('Reliable range: 1.00 m');
  });
});

describe('reloc marker fields and camera perf fields', () => {
  it('are validated and summarised', () => {
    const recs: BenchRecord[] = [
      run,
      { kind: 'reloc', v: 1, runId: 'r1', attemptId: 'a1', t: '2026-12-11T10:00:00Z', sessionKind: 'app-restart', success: true, timeToRelocalizeMs: 900, markersUsed: 2, markersRejected: 1, verified: true },
      { kind: 'reloc', v: 1, runId: 'r1', attemptId: 'a2', t: '2026-12-11T10:00:00Z', sessionKind: 'app-restart', success: true, timeToRelocalizeMs: 900, markersUsed: 1, verified: false },
      { kind: 'perf', v: 1, runId: 'r1', t: '2026-12-11T10:00:00Z', windowMs: 5000, frames: 150, frameMsP50: 33, frameMsP95: 40, cameraPath: 'video', cameraReadMsP95: 3, detectMsP50: 12, detectMsP95: 20, detectFrames: 60 },
    ];
    recs.forEach((r) => expect(validateRecord(JSON.parse(JSON.stringify(r)))).toEqual(r));
    expect(() => validateRecord({ ...(recs[3] as object), cameraPath: 'gpu' })).toThrow();
    const rep = analyze(recs);
    expect(rep.accuracyGroups[0]!.relocalization.verified).toEqual({ yes: 1, reported: 2 });
    expect(rep.accuracyGroups[0]!.relocalization.markersRejected).toBe(1);
    expect(rep.deviceGroups[0]!.perf!.camera).toEqual([{ path: 'video', windows: 1, readMsP95Worst: 3, detectMsP50Median: 12, detectMsP95Worst: 20 }]);
    expect(toMarkdown(rep)).toContain('Confirmed by ≥ 2 markers: 1/2');
  });
});
