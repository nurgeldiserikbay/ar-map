import { describe, expect, it } from 'vitest';
import { SensorClock } from '../src/sensors.ts';

describe('SensorClock', () => {
  it('leaves timestamps already in the page clock alone', () => {
    const c = new SensorClock();
    expect(c.map(1000, 1012)).toBe(1000);
    expect(c.map(1020, 1031)).toBe(1020);
    expect(c.shiftMs).toBeNull();
  });
  it('moves timestamps from another clock base by the smallest delivery lag (2026-12-20 phones)', () => {
    const c = new SensorClock();
    const base = 345_223_640; // sensor clock ahead of performance.now
    const lags = [12, 9, 4, 15, 7];
    let t = 0;
    for (const lag of lags) {
      t += 18;
      c.map(t + base, t + lag);
    }
    expect(c.shiftMs).toBeCloseTo(-base + 4, 6);
    // After learning, the shift stays fixed and maps sensor time to page time minus the lag.
    expect(c.map(5000 + base, 5000 + 1)).toBe(5000 + 4);
  });
});
