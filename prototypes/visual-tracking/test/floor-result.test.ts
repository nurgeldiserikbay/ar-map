import { it, expect } from 'vitest';
import { floorResult, isFloorTest } from '../src/floor-result.ts';

const run = { seconds: 59, frames: 600, imu: { api: 'motion', measuredHz: 60 }, markers: { anyMarker: 0 } };
const blank = { readyS: null, check: null, hints: { 'low-texture': 501 } };
const check = { spanS: 30, scaleErrPct: -5, wanderMaxCm: 5 };
const ready = { readyS: 5, check, hints: {} };

it('selects only the two floor trials', () => {
  expect(isFloorTest('floor-start')).toBe(true);
  expect(isFloorTest('floor-blank')).toBe(true);
  expect(isFloorTest('walk')).toBe(false);
});

it('interprets the same absence of readiness differently for each surface', () => {
  expect(floorResult('floor-blank', blank, run, 0).status).toBe('blank-not-ready');
  expect(floorResult('floor-start', blank, run, 0).status).toBe('not-ready');
});

it('rejects incomplete or ambiguous negative controls', () => {
  for (const partial of [{ seconds: 20 }, { frames: 2 }, { imu: null }, { imu: { api: 'off', measuredHz: 60 } }, { markers: null }])
    expect(floorResult('floor-blank', blank, { ...run, ...partial }, 0).status).toBe('insufficient-data');
  expect(floorResult('floor-blank', null, run, 0).status).toBe('insufficient-data');
  expect(floorResult('floor-blank', blank, run, 1).status).toBe('insufficient-data');
  expect(floorResult('floor-blank', { ...blank, hints: { 'too-dark': 600 } }, run, 0).status).toBe('insufficient-data');
  expect(floorResult('floor-blank', blank, { ...run, markers: { anyMarker: 1 } }, 0).status).toBe('marker-visible');
});

it('flags even brief readiness before an early stop on blank floor', () => {
  expect(floorResult('floor-blank', ready, { ...run, seconds: 6 }, 0).status).toBe('unexpected-ready');
});

it('requires sustained control measurements and uses absolute scale error', () => {
  const textured = { ...run, markers: { anyMarker: 100 } };
  expect(floorResult('floor-start', ready, textured, 0).status).toBe('within-targets');
  for (const c of [null, { ...check, spanS: 1 }, { ...check, scaleErrPct: NaN }])
    expect(floorResult('floor-start', { ...ready, check: c }, textured, 0).status).toBe('missing-check');
  for (const change of [{ readyS: 5.01 }, { check: { ...check, scaleErrPct: -5.1 } }, { check: { ...check, wanderMaxCm: 5.1 } }])
    expect(floorResult('floor-start', { ...ready, ...change }, textured, 0).status).toBe('outside-targets');
});
