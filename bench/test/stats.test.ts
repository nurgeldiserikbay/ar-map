import { describe, expect, it } from 'vitest';
import { percentile, rms, wilson } from '../src/stats.ts';

describe('percentile (nearest rank)', () => {
  it('matches textbook examples', () => {
    const v = [15, 20, 35, 40, 50];
    expect(percentile(v, 5)).toBe(15);
    expect(percentile(v, 30)).toBe(20);
    expect(percentile(v, 40)).toBe(20);
    expect(percentile(v, 50)).toBe(35);
    expect(percentile(v, 100)).toBe(50);
  });
  it('p95 of fewer than 20 samples is the max', () => {
    const v = Array.from({ length: 19 }, (_, i) => i);
    expect(percentile(v, 95)).toBe(18);
    const w = Array.from({ length: 20 }, (_, i) => i);
    expect(percentile(w, 95)).toBe(18);
  });
  it('does not mutate input and handles empty', () => {
    const v = [3, 1, 2];
    percentile(v, 50);
    expect(v).toEqual([3, 1, 2]);
    expect(percentile([], 50)).toBeNaN();
  });
  it('rejects bad p', () => {
    expect(() => percentile([1], 101)).toThrow(RangeError);
  });
});

describe('wilson', () => {
  it('matches reference values', () => {
    const w = wilson(8, 10);
    expect(w.lo).toBeCloseTo(0.4902, 3);
    expect(w.hi).toBeCloseTo(0.9433, 3);
  });
  it('is bounded at extremes', () => {
    const w = wilson(20, 20);
    expect(w.hi).toBe(1);
    expect(w.lo).toBeCloseTo(0.8389, 3);
    expect(wilson(0, 5).lo).toBe(0);
  });
});

describe('rms', () => {
  it('computes root mean square', () => {
    expect(rms([3, 4])).toBeCloseTo(Math.sqrt(12.5));
  });
});
