/** Adaptive performance controller (src/adaptive.ts). */
import { describe, expect, it } from 'vitest';
import { AdaptiveController, PERF_LEVELS, profileById } from '../src/adaptive.ts';

describe('adaptive performance', () => {
  it('steps down when over budget for a second, back up when well under for 4 s', () => {
    const a = new AdaptiveController(20, 0); // budget 37.5 ms
    let t = 0;
    for (; t < 1500; t += 50) a.update(60, t);
    expect(a.level).toBe(1);
    for (; t < 4000; t += 50) a.update(60, t);
    expect(a.level).toBe(3);
    for (; t < 30000; t += 50) a.update(60, t);
    expect(a.level).toBe(PERF_LEVELS.length - 1); // never past the cheapest level
    for (; t < 36000; t += 50) a.update(10, t);
    expect(a.level).toBe(2);
  });
  it('holds the level inside the band (no oscillation)', () => {
    const a = new AdaptiveController(20, 1);
    for (let t = 0; t < 20000; t += 50) a.update(30, t); // 30 ms: below 37.5, above 0.55·37.5
    expect(a.level).toBe(1);
    expect(a.changes).toBe(0);
  });
  it('profiles for the two target phones exist; unknown ids fall back to default', () => {
    expect(profileById('galaxy-a51').label).toMatch(/A51/);
    expect(profileById('redmi-note-13-pro-4g').label).toMatch(/Note 13 Pro/);
    expect(profileById('nope').id).toBe('default');
  });
});
