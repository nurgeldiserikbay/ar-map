import { describe, expect, it } from 'vitest';
import { MarkerWatch, markerHintRu, SMALL_MARKER_PX } from '../src/marker-watch.ts';

describe('MarkerWatch', () => {
  it('counts detector runs, any marker, the configured id and other ids', () => {
    const w = new MarkerWatch(0, 0);
    w.add(0, []);
    w.add(33, null); // detector skipped: not counted
    w.add(66, [{ id: 3, sidePx: 40 }]);
    w.add(100, [{ id: 0, sidePx: 30 }, { id: 3, sidePx: 40 }]);
    expect(w.summary()).toEqual({ detectorRuns: 3, anyMarker: 2, configured: 1, ids: { '0': 1, '3': 2 }, sidePxP50: 30 });
  });

  it('says nothing for the first seconds, then "no marker"', () => {
    const w = new MarkerWatch(0, 1000);
    for (let t = 1000; t < 5000; t += 100) w.add(t, []);
    expect(w.hint(2000, false).kind).toBe('ok');
    const h = w.hint(5000, false);
    expect(h).toEqual({ kind: 'none', seconds: 4 });
    expect(markerHintRu(h, 0, 15)).toContain('номер 0');
    expect(markerHintRu(h, 0, 15)).toContain('15 см');
  });

  it('names a different id when only that one was decoded', () => {
    const w = new MarkerWatch(0, 0);
    w.add(100, [{ id: 7, sidePx: 50 }]);
    const h = w.hint(4000, false);
    expect(h).toEqual({ kind: 'other-id', seconds: 4, seenId: 7 });
    expect(markerHintRu(h, 0, 15)).toContain('номер 7');
  });

  it('asks to come closer when the configured marker is tiny', () => {
    const w = new MarkerWatch(0, 0);
    w.add(1000, [{ id: 0, sidePx: SMALL_MARKER_PX - 5 }]);
    expect(w.hint(1500, false).kind).toBe('small');
    // Once a pose exists the regular test hints take over.
    expect(w.hint(1500, true).kind).toBe('ok');
  });

  it('stays quiet while the configured marker is seen at a good size', () => {
    const w = new MarkerWatch(0, 0);
    for (let t = 0; t < 10_000; t += 100) w.add(t, [{ id: 0, sidePx: 60 }]);
    expect(w.hint(10_000, false).kind).toBe('ok');
    expect(markerHintRu({ kind: 'ok' }, 0, 15)).toBeNull();
  });
});
