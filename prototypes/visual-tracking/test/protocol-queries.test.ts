import { describe, expect, it } from 'vitest';
import { WorkerCore } from '../src/protocol.ts';

describe('worker query failures', () => {
  it('returns correlated geometry and coverage errors even if map extraction throws', () => {
    const core = new WorkerCore(() => 0);
    Object.assign(core, { tracker: { mapPoints() { throw new Error('internal failure'); } } });
    expect(core.handle({ type: 'geometry', id: 17 })).toEqual({
      reply: { type: 'geometry', id: 17, geometry: null, ms: 0, error: 'room geometry computation failed' }, transfer: [],
    });
    expect(core.handle({ type: 'coverage', id: 23 })).toEqual({
      reply: { type: 'coverage', id: 23, coverage: null, hint: null, error: 'scan coverage computation failed' }, transfer: [],
    });
  });

  it('preserves the normal empty-map replies', () => {
    const core = new WorkerCore(() => 0);
    expect(core.handle({ type: 'geometry', id: 1 })).toEqual({
      reply: { type: 'geometry', id: 1, geometry: null, ms: 0 }, transfer: [],
    });
    expect(core.handle({ type: 'coverage', id: 2 })).toEqual({
      reply: { type: 'coverage', id: 2, coverage: null, hint: null }, transfer: [],
    });
  });
});
