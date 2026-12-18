import { describe, expect, it } from 'vitest';
import { WorldTrackingMonitor, eighthWallWorldTracking, voWorldTracking, xrWorldTracking } from '../src/world-tracking.ts';

describe('world tracking adapters', () => {
  it('map each source to one vocabulary', () => {
    expect(xrWorldTracking(null)).toBe('lost');
    expect(xrWorldTracking({ emulatedPosition: true })).toBe('limited');
    expect(xrWorldTracking({ emulatedPosition: false })).toBe('tracking');
    expect(eighthWallWorldTracking('NORMAL')).toBe('tracking');
    expect(eighthWallWorldTracking('LIMITED')).toBe('limited');
    expect(eighthWallWorldTracking('NOT_AVAILABLE')).toBe('lost');
    expect(voWorldTracking('initializing')).toBe('none');
    expect(voWorldTracking('lost')).toBe('lost');
  });
});

describe('WorldTrackingMonitor', () => {
  it('starts initializing; no pose before the first track is not "lost"', () => {
    const m = new WorldTrackingMonitor(0);
    m.update(10, 'lost');
    expect(m.state(2000)).toBe('initializing');
  });

  it('upgrades after upgradeMs, downgrades only after downgradeMs (no flicker)', () => {
    const m = new WorldTrackingMonitor(0);
    m.update(100, 'tracking');
    expect(m.state(200)).toBe('initializing');
    expect(m.state(260)).toBe('tracking');
    // One-frame dropouts are not shown.
    for (let t = 300; t < 1300; t += 33) m.update(t, t % 99 === 0 ? 'lost' : 'tracking');
    expect(m.state(1300)).toBe('tracking');
    m.update(1400, 'lost');
    expect(m.state(1700)).toBe('tracking');
    expect(m.state(1801)).toBe('lost');
    expect(m.sinceMs(2000)).toBeCloseTo(200, 6);
    m.update(2100, 'limited');
    expect(m.state(2260)).toBe('limited');
  });

  it('reset returns to initializing', () => {
    const m = new WorldTrackingMonitor(0);
    m.update(0, 'tracking');
    expect(m.state(500)).toBe('tracking');
    m.reset(600);
    m.update(700, 'lost');
    expect(m.state(2000)).toBe('initializing');
  });
});

describe('WorldTrackingMonitor sample freshness (opt-in)', () => {
  it('expires a stale good sample at the deadline and requires a fresh upgrade', () => {
    const m = new WorldTrackingMonitor(0, { maxSampleAgeMs: 700 });
    m.update(10, 'tracking');
    m.update(200, 'tracking');
    expect(m.state(899)).toBe('tracking');
    expect(m.state(900)).toBe('lost');
    expect(m.sinceMs(1000)).toBe(100);
    m.update(1010, 'tracking');
    expect(m.state(1100)).toBe('lost');
    expect(m.state(1160)).toBe('tracking');
  });

  it('does not promote an expired initial reading after a stall', () => {
    const m = new WorldTrackingMonitor(0, { maxSampleAgeMs: 100, upgradeMs: 150 });
    m.update(1, 'tracking');
    expect(m.state(1000)).toBe('initializing');
    m.update(1010, 'tracking');
    m.update(1060, 'tracking');
    m.update(1110, 'tracking');
    m.update(1160, 'tracking');
    expect(m.state(1160)).toBe('tracking');
  });

  it('does not refresh with duplicate/older samples and expires on a new sample even without polling', () => {
    const m = new WorldTrackingMonitor(0, { maxSampleAgeMs: 700, upgradeMs: 0 });
    m.update(10, 'tracking');
    m.update(10, 'tracking');
    m.update(5, 'limited');
    expect(m.state(700)).toBe('tracking');
    expect(m.state(710)).toBe('lost');
    const n = new WorldTrackingMonitor(0, { maxSampleAgeMs: 700, upgradeMs: 150 });
    n.update(10, 'tracking');
    expect(n.state(160)).toBe('tracking');
    n.update(800, 'tracking');
    expect(n.state(800)).toBe('lost');
    expect(n.state(950)).toBe('tracking');
  });

  it('keeps legacy behavior by default and clears freshness on reset', () => {
    const legacy = new WorldTrackingMonitor(0);
    legacy.update(1, 'tracking');
    expect(legacy.state(10000)).toBe('tracking');
    const m = new WorldTrackingMonitor(0, { maxSampleAgeMs: 700 });
    m.update(10, 'tracking');
    expect(m.state(200)).toBe('tracking');
    m.reset(1000);
    expect(m.state(2000)).toBe('initializing');
  });
});
