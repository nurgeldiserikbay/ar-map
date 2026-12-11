/**
 * Small, explicit statistics used by the bench. Every method is documented so
 * that results from different tools/agents are comparable.
 */

/**
 * Percentile by the nearest-rank method (no interpolation):
 * the smallest value such that at least p% of samples are <= it.
 * Returns NaN for an empty sample.
 */
export function percentile(values: readonly number[], p: number): number {
  if (!(p >= 0 && p <= 100)) throw new RangeError('p must be in [0, 100]');
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  if (p === 0) return sorted[0]!;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[rank - 1]!;
}

export function mean(values: readonly number[]): number {
  if (values.length === 0) return Number.NaN;
  let s = 0;
  for (const v of values) s += v;
  return s / values.length;
}

export function max(values: readonly number[]): number {
  return values.length === 0 ? Number.NaN : Math.max(...values);
}

export function rms(values: readonly number[]): number {
  if (values.length === 0) return Number.NaN;
  let s = 0;
  for (const v of values) s += v * v;
  return Math.sqrt(s / values.length);
}

/**
 * Wilson score interval for a binomial proportion (default 95%).
 * Better than the normal approximation for small n and p near 0 or 1,
 * which is exactly the regime of early device tests.
 */
export function wilson(successes: number, n: number, z = 1.959964): { p: number; lo: number; hi: number } {
  if (n === 0) return { p: Number.NaN, lo: Number.NaN, hi: Number.NaN };
  if (successes < 0 || successes > n) throw new RangeError('successes must be in [0, n]');
  const p = successes / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return { p, lo: Math.max(0, centre - half), hi: Math.min(1, centre + half) };
}

/**
 * Minimum sample size for which the nearest-rank p95 is not simply the max.
 * With n < 20, "p95" equals the worst sample; we flag such results.
 */
export const MIN_N_FOR_P95 = 20;
