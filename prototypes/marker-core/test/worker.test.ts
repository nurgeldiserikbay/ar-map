import { describe, expect, it } from 'vitest';
import { DetectorClient, type WorkerLike } from '../src/client.ts';
import { MarkerDetector, markerGrid } from '../src/detector.ts';
import { handleRequest, scaledSize, type DetectReply, type DetectRequest } from '../src/protocol.ts';
import { K640, cornersPx, lookAt, markerOnPlane, renderMarker } from './helpers.ts';

const SIZE = 0.17;
const view = lookAt([0, 1.0, 0], [0.1, 0, -0.5]);
const marker = markerOnPlane([0.1, 0, -0.5], [0, 1, 0], 0.9);
const image = renderMarker(K640, view, marker, SIZE, markerGrid(11));

/** Worker stand-in that runs the real handler asynchronously, like a worker would. */
class FakeWorker implements WorkerLike {
  onmessage: ((ev: MessageEvent<DetectReply>) => void) | null = null;
  onerror: ((ev: ErrorEvent) => void) | null = null;
  private det = new MarkerDetector();
  posted = 0;
  postMessage(msg: DetectRequest): void {
    this.posted++;
    setTimeout(() => {
      const { reply } = handleRequest(this.det, msg, null, () => performance.now());
      this.onmessage?.({ data: reply } as MessageEvent<DetectReply>);
    }, 0);
  }
  terminate(): void {}
}

describe('handleRequest', () => {
  it('detects in an RGBA frame and hands the buffer back', () => {
    const buf = image.slice().buffer;
    const { reply, transfer } = handleRequest(new MarkerDetector(), { type: 'rgba', seq: 3, width: 640, height: 480, buffer: buf }, null, () => 0);
    expect(reply.seq).toBe(3);
    expect(reply.detections.map((d) => d.id)).toEqual([11]);
    const truth = cornersPx(K640, view, marker, SIZE);
    reply.detections[0]!.corners.forEach((c, i) => expect(Math.hypot(c.x - truth[i]!.x, c.y - truth[i]!.y)).toBeLessThan(2));
    expect(transfer).toEqual([buf]);
  });

  it('flips bottom-up rows before detecting', () => {
    const row = 640 * 4;
    const up = new Uint8ClampedArray(image.length);
    for (let y = 0; y < 480; y++) up.set(image.subarray(y * row, (y + 1) * row), (479 - y) * row);
    const det = new MarkerDetector();
    expect(handleRequest(det, { type: 'rgba', seq: 1, width: 640, height: 480, buffer: up.slice().buffer }, null, () => 0).reply.detections).toHaveLength(0);
    expect(handleRequest(det, { type: 'rgba', seq: 2, width: 640, height: 480, buffer: up.slice().buffer, flipY: true }, null, () => 0).reply.detections[0]?.id).toBe(11);
  });

  it('reports a size mismatch as an error instead of throwing', () => {
    const { reply } = handleRequest(new MarkerDetector(), { type: 'rgba', seq: 1, width: 10, height: 10, buffer: new ArrayBuffer(8) }, null, () => 0);
    expect(reply.error).toMatch(/buffer size/);
    expect(reply.buffer?.byteLength).toBe(8);
  });

  it('bitmap without OffscreenCanvas fails cleanly and closes the bitmap', () => {
    let closed = false;
    const { reply } = handleRequest(new MarkerDetector(), { type: 'bitmap', seq: 1, maxSide: 640, bitmap: { width: 1, height: 1, close: () => (closed = true) } }, null, () => 0);
    expect(reply.error).toBeTruthy();
    expect(closed).toBe(true);
  });

  it('scaledSize keeps the aspect ratio and never upscales', () => {
    expect(scaledSize(1920, 1080, 960)).toEqual({ w: 960, h: 540 });
    expect(scaledSize(640, 480, 960)).toEqual({ w: 640, h: 480 });
  });
});

describe('DetectorClient', () => {
  it('keeps one frame in flight and drops the rest', async () => {
    const w = new FakeWorker();
    const c = new DetectorClient(w);
    const p1 = c.detectRgba(640, 480, image.slice().buffer);
    const p2 = c.detectRgba(640, 480, image.slice().buffer);
    expect(p1).not.toBeNull();
    expect(p2).toBeNull();
    expect(c.busy).toBe(true);
    const r = await p1!;
    expect(r.detections[0]?.id).toBe(11);
    expect(c.busy).toBe(false);
    expect(c.stats).toMatchObject({ sent: 1, dropped: 1, replies: 1, errors: 0 });
    // The returned buffer is reused.
    expect(c.takeBuffer(640 * 480 * 4).byteLength).toBe(640 * 480 * 4);
  });
});
