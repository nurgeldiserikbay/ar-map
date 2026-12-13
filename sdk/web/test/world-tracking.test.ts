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
