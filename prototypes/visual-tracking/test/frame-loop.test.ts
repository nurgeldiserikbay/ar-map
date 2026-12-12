import { describe, expect, it } from 'vitest';
import { FrameLoop, percentile } from '../src/frame-loop.ts';

describe('FrameLoop', () => {
  it('keeps at most one frame in flight and counts drops', () => {
    const sent: number[] = [];
    const loop = new FrameLoop((t) => sent.push(t), () => 0);
    expect(loop.offer(1)).toBe(true);
    expect(loop.offer(2)).toBe(false);
    expect(loop.offer(3)).toBe(false);
    loop.done(10);
    expect(loop.offer(4)).toBe(true);
    expect(sent).toEqual([1, 4]);
    const s = loop.stats();
    expect(s.sent).toBe(2);
    expect(s.dropped).toBe(2);
    expect(s.done).toBe(1);
  });

  it('frees the slot after a worker error without counting a frame', () => {
    const loop = new FrameLoop(() => {}, () => 0);
    loop.offer(1);
    loop.done(null);
    expect(loop.inFlight).toBe(false);
    expect(loop.stats()).toMatchObject({ done: 0, errors: 1 });
    expect(loop.offer(2)).toBe(true);
  });

  it('frees the slot when sending throws', () => {
    const loop = new FrameLoop(() => {
      throw new Error('boom');
    });
    expect(() => loop.offer(1)).toThrow('boom');
    expect(loop.inFlight).toBe(false);
  });

  it('reports worker time percentiles and fps', () => {
    let now = 0;
    const loop = new FrameLoop(() => {}, () => now);
    for (let i = 1; i <= 40; i++) {
      loop.offer(i);
      now += 40;
      loop.done(i);
    }
    const s = loop.stats();
    expect(s.workerMsP50).toBe(20);
    expect(s.workerMsP95).toBe(38);
    expect(s.fps).toBeGreaterThan(24);
    expect(s.fps).toBeLessThan(26);
  });

  it('percentile of nothing is NaN', () => {
    expect(percentile([], 50)).toBeNaN();
  });
});
