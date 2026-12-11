import { describe, expect, it } from 'vitest';
import { LIMITS, ValidationError, parseJsonl, validateRecord } from '../src/validate.ts';

const run = {
  kind: 'run',
  v: 1,
  runId: 'r1',
  startedAt: '2026-12-11T10:00:00.123Z',
  synthetic: false,
  appVersion: '0.1.0',
  method: 'reference-points-2pt',
  device: { model: 'SM-A515F', browser: 'Chrome 140' },
  conditions: { roomId: 'room-a', lighting: 'normal' },
};

describe('validateRecord', () => {
  it('accepts a valid run record', () => {
    expect(validateRecord(run)).toEqual(run);
  });
  it('rejects unknown fields (no smuggling of personal data)', () => {
    expect(() => validateRecord({ ...run, email: 'x@y' })).toThrow(/unknown field "email"/);
    expect(() => validateRecord({ ...run, device: { model: 'x', imei: '1' } })).toThrow(/unknown field "imei"/);
  });
  it('rejects wrong schema version', () => {
    expect(() => validateRecord({ ...run, v: 2 })).toThrow(/schema version/);
  });
  it('rejects bad ids and timestamps', () => {
    expect(() => validateRecord({ ...run, runId: '../etc' })).toThrow(ValidationError);
    expect(() => validateRecord({ ...run, startedAt: 'yesterday' })).toThrow(/ISO/);
  });
  it('requires null time for failed attempts and a number for successful', () => {
    const base = { kind: 'reloc', v: 1, runId: 'r1', attemptId: 'a1', t: '2026-12-11T10:00:00Z', sessionKind: 'app-restart' };
    expect(() => validateRecord({ ...base, success: false, timeToRelocalizeMs: 5 })).toThrow(/null/);
    expect(() => validateRecord({ ...base, success: true, timeToRelocalizeMs: null })).toThrow(/finite/);
    expect(validateRecord({ ...base, success: false, timeToRelocalizeMs: null }).kind).toBe('reloc');
  });
  it('checks horizontal error consistency and finiteness', () => {
    const base = {
      kind: 'anchor-error',
      v: 1,
      runId: 'r1',
      attemptId: 'a1',
      anchorId: 'x',
      targetId: 'T1',
      measuredBy: 'xr-tap',
      distanceFromOriginM: 1,
    };
    expect(() => validateRecord({ ...base, errorVec: [0.03, 0, 0.04], horizontalM: 0.06 })).toThrow(/does not match/);
    expect(validateRecord({ ...base, errorVec: [0.03, 0.01, 0.04], horizontalM: 0.05 }).kind).toBe('anchor-error');
    expect(() => validateRecord({ ...base, horizontalM: -1 })).toThrow();
    expect(() => validateRecord({ ...base, errorVec: [0, 0, 1e9], horizontalM: 1e9 })).toThrow();
  });
});

describe('parseJsonl', () => {
  it('reports the failing line number', () => {
    const text = JSON.stringify(run) + '\n\n{not json}\n';
    expect(() => parseJsonl(text)).toThrow(/line 3: invalid JSON/);
  });
  it('rejects oversize lines', () => {
    const big = JSON.stringify({ ...run, appVersion: 'x'.repeat(LIMITS.maxLineBytes) });
    expect(() => parseJsonl(big)).toThrow(/longer than/);
  });
  it('rejects __proto__ keys and does not pollute prototypes', () => {
    const line = JSON.stringify(run).replace('{', '{"__proto__":{"polluted":1},');
    expect(() => parseJsonl(line)).toThrow(/unknown field "__proto__"/);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });
});
