import { describe, expect, it } from 'vitest';
import { VisualTracker, type PriorLandmark } from '../src/tracker.ts';
import { blur121, makeGray, resize, type Gray } from '../src/image.ts';
import { detectCorners } from '../src/features.ts';
import { canDescribe, describe as descriptor } from '../src/descriptor.ts';
import { cameraCenter, vnorm } from '../src/geometry.ts';

const K = { width: 320, height: 240, fx: 280, fy: 280, cx: 159.5, cy: 119.5 };

// Seeded texture, back-projected at different depths. Changing focal length
// around the centre changes image scale without changing the true pose.
function fixture() {
  const raw = makeGray(K.width, K.height);
  let seed = 47;
  for (let i = 0; i < raw.d.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    raw.d[i] = seed >>> 24;
  }
  const image = blur121(raw, 2);
  const blur = blur121(image, 2);
  const points = detectCorners(image, { cell: 16, border: 18, max: 200 })
    .filter(p => canDescribe(image, p.x, p.y))
    .map(({ x, y }, i): PriorLandmark => {
      const z = 2 + (i % 11) / 10;
      return { X: [(x - K.cx) * z / K.fx, (y - K.cy) * z / K.fy, z], desc: descriptor(blur, x, y) };
    });
  return { image, points };
}

function zoom(image: Gray, scale: number) {
  const src = resize(image, 1 / scale);
  const out = makeGray(image.w, image.h);
  for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) {
    const u = x + Math.round((src.w - out.w) / 2);
    const v = y + Math.round((src.h - out.h) / 2);
    if (u >= 0 && u < src.w && v >= 0 && v < src.h) out.d[y * out.w + x] = src.d[v * src.w + u]!;
  }
  return out;
}

function session(relocEvery = 2, options: { relocScales?: number[] } = {}) {
  const { image, points } = fixture();
  const tracker = new VisualTracker({ priorRelocScales: [1], relocEvery, ...options });
  tracker.loadPriorMap(points);
  let tMs = 0;
  function run(gray: Gray, scale = 1) {
    tMs += 60;
    return tracker.process({ gray, tMs, K: { ...K, fx: K.fx * scale, fy: K.fy * scale }, markers: [] });
  }
  expect(run(image).state).toBe('tracking');
  const blank = makeGray(K.width, K.height);
  expect(run(blank).state).toBe('lost');
  return { run, blank, image };
}

describe('descriptor recovery without a visible marker', () => {
  it.each([1.25, 0.8, 1.56, 0.64])('recovers at scale %s with a bounded search', scale => {
    const { run, image } = session();
    const changed = zoom(image, scale);
    for (let i = 0; i < 16; i++) {
      const out = run(changed, scale);
      if (!out.camFromMap) continue;
      expect(out.source).toBe('relocalization');
      expect(vnorm(cameraCenter(out.camFromMap))).toBeLessThan(0.02);
      return;
    }
    throw new Error('failed to recover');
  });

  it('honours an explicit single scale', () => {
    const { run, image } = session(2, { relocScales: [1] });
    const changed = zoom(image, 1.25);
    for (let i = 0; i < 16; i++) expect(run(changed, 1.25).camFromMap).toBeNull();
  });

  it('tries every frame at interval one and never reports a pose on blank frames', () => {
    const { run, blank, image } = session(1);
    for (let i = 0; i < 10; i++) {
      const out = run(blank);
      expect(out.camFromMap).toBeNull();
      expect(out.reasons).toContain('relocalization-failed');
    }
    expect(run(image).source).toBe('relocalization');
  });
});
