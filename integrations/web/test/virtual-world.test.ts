import { describe, expect, it } from 'vitest';
import { MarkerSpatialSession, VirtualWorldRootDriver, type FrameSample, type RootFix } from '../src/index.ts';

const yawQ = (deg: number): [number, number, number, number] => [0, Math.sin((deg * Math.PI) / 360), 0, Math.cos((deg * Math.PI) / 360)];
const ok = (t: number, x: number, yawDeg = 0, world: FrameSample['world'] = 'tracking'): FrameSample => ({
  captureMonotonicMs: t,
  world,
  fix: { kind: 'ok', sessionFromRoom: { t: [x, 0, -2], q: yawQ(yawDeg) }, consistency: 'consistent' },
});

function rig(worldTracking: boolean) {
  const queue: Array<() => void> = [];
  const session = new MarkerSpatialSession({ mapId: 'm', mapRevision: '1', worldTracking, sessionId: 's', schedule: (f) => queue.push(f) });
  const log: string[] = [];
  const fixes: RootFix[] = [];
  const driver = new VirtualWorldRootDriver(session, {
    settle: (f) => (fixes.push(f), log.push('settle')),
    follow: (f) => (fixes.push(f), log.push('follow')),
    show: (v) => log.push(v ? 'show' : 'hide'),
  });
  const step = (s: FrameSample) => {
    session.push(s);
    while (queue.length) queue.shift()!();
  };
  return { session, driver, log, fixes, step };
}

describe('VirtualWorldRootDriver', () => {
  it('STANDARD: settles once per epoch, ignores jitter, re-settles on a real move', () => {
    const r = rig(true);
    r.step(ok(1, 1));
    expect(r.fixes[0]!.pos).toEqual([1, 0, 2]);
    r.step(ok(2, 1.02)); // 2 cm: jitter
    r.step(ok(3, 1.01, 1)); // 1°: jitter
    expect(r.log.filter((x) => x === 'settle')).toHaveLength(1);
    r.step(ok(4, 1.2)); // 20 cm: re-settle
    expect(r.log.filter((x) => x === 'settle')).toHaveLength(2);
    r.step(ok(5, 1.2, 10)); // 10°: re-settle
    expect(r.log.filter((x) => x === 'settle')).toHaveLength(3);
    expect(r.fixes.at(-1)!.yaw).toBeCloseTo((-10 * Math.PI) / 180, 12);
    // world loss: STANDARD keeps the root where the game put it (no hide), then a new epoch settles again
    r.step({ captureMonotonicMs: 6, world: 'lost', fix: { kind: 'none' } });
    expect(r.log.at(-1)).not.toBe('hide');
    r.step(ok(7, 1.2, 10));
    expect(r.log.filter((x) => x === 'settle')).toHaveLength(4);
  });
  it('LIGHT: follows every frame, hides on loss and on stop', async () => {
    const r = rig(false);
    r.step(ok(0, 1, 0, 'none'));
    r.step(ok(16, 1.001, 0, 'none'));
    expect(r.log.filter((x) => x === 'follow')).toHaveLength(2);
    r.step({ captureMonotonicMs: 1000, world: 'none', fix: { kind: 'none' } });
    expect(r.log.at(-1)).toBe('hide');
    await r.session.stop();
    expect(r.log.at(-1)).toBe('hide');
  });
  it('dispose unsubscribes', () => {
    const r = rig(true);
    r.driver.dispose();
    r.step(ok(1, 1));
    expect(r.fixes).toHaveLength(0);
  });
});
