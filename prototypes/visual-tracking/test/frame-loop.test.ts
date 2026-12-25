import { describe, expect, it } from 'vitest';
import { FrameLoop, percentile } from '../src/frame-loop.ts';

describe('FrameLoop', () => {
  it('keeps one frame in flight before the times are measured, and counts drops', () => {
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

  it('a cancelled capture frees the newest slot', () => {
    const loop = new FrameLoop(() => {}, () => 0);
    loop.cancel();
    expect(loop.stats().errors).toBe(0);
    loop.offer(1);
    loop.cancel();
    expect(loop.inFlight).toBe(false);
    expect(loop.stats()).toMatchObject({ sent: 1, done: 0, errors: 1 });
    loop.offer(2);
    loop.cancel(false);
    expect(loop.stats()).toMatchObject({ sent: 2, dropped: 1, errors: 1 });
  });

  /** A 30 fps camera and a worker that takes workMs(i) for its i-th frame, one after another. */
  function simulate(maxInFlight: number | undefined, workMs: (i: number) => number, seconds = 20) {
    const gap = 1000 / 30;
    let now = 0;
    let freeAt = 0;
    let n = 0;
    let most = 0;
    const work: { t: number; end: number; ms: number }[] = [];
    const ages: number[] = [];
    const loop = new FrameLoop(
      (t) => {
        const ms = workMs(n++);
        freeAt = Math.max(now, freeAt) + ms;
        work.push({ t, end: freeAt, ms });
      },
      () => now,
      ...(maxInFlight === undefined ? [] : [maxInFlight]),
    );
    for (let i = 0; i < seconds * 30; i++) {
      const t = i * gap;
      while (work.length && work[0]!.end <= t) {
        const w = work.shift()!;
        now = w.end;
        loop.done(w.ms);
        ages.push(now - w.t);
      }
      now = t;
      loop.offer(t);
      most = Math.max(most, work.length);
    }
    ages.splice(0, 20);  // before the times are measured
    return { fps: loop.stats().done / seconds, ageMs: ages.reduce((a, b) => a + b, 0) / ages.length, maxAgeMs: Math.max(...ages), most };
  }

  it('sends a second frame when the worker would otherwise wait for the camera', () => {
    // 50 ms per frame against a 33 ms camera: alone, every second camera frame is lost waiting.
    const one = simulate(1, () => 50);
    const two = simulate(undefined, () => 50);
    expect(one.fps).toBeCloseTo(15, 0);
    expect(two.fps).toBeGreaterThan(19);
    expect(two.most).toBe(2);
    expect(two.maxAgeMs).toBeLessThan(50 + 34);
  });

  it('a queued frame waits about one camera interval at most, however slow the worker is', () => {
    const r = simulate(undefined, () => 200);
    expect(r.fps).toBeGreaterThan(4.8);
    expect(r.maxAgeMs).toBeLessThan(200 + 34);
  });

  it('a worker faster than the camera gets every frame and no queue', () => {
    const r = simulate(undefined, () => 20);
    expect(r.fps).toBeGreaterThan(29);
    expect(r.most).toBe(1);
    expect(r.maxAgeMs).toBeCloseTo(20, 5);
  });

  it('percentile of nothing is NaN', () => {
    expect(percentile([], 50)).toBeNaN();
  });
});
