/**
 * Messages between the page and the detection worker. Kept free of DOM types
 * so the handler can be unit-tested in Node.
 *
 * Privacy: frames are transferred to a worker of the same page only; they
 * never leave the device and are not stored.
 */
import { MarkerDetector, type Detection } from './detector.ts';

export interface DetectRgba {
  type: 'rgba';
  seq: number;
  width: number;
  height: number;
  /** RGBA bytes, rows top → bottom (or bottom → top with flipY). Transferred; returned in the reply for reuse. */
  buffer: ArrayBuffer;
  /** Rows are bottom → top (WebGL readPixels): flip before detecting. */
  flipY?: boolean;
}

export interface DetectBitmap {
  type: 'bitmap';
  seq: number;
  /** Transferred and closed by the worker. */
  bitmap: { width: number; height: number; close(): void };
  /** Downscale so the longer side is at most this (pixels). */
  maxSide: number;
}

export type DetectRequest = DetectRgba | DetectBitmap;

export interface DetectReply {
  seq: number;
  /** Size of the image the corners refer to. */
  width: number;
  height: number;
  detections: Detection[];
  /** Detector time inside the worker, ms (excludes the image transfer and, for bitmaps, includes the downscale). */
  detectMs: number;
  /** The RGBA buffer of an `rgba` request, handed back for reuse. */
  buffer?: ArrayBuffer;
  error?: string;
}

export interface Rasterizer {
  /** Draw the bitmap scaled to w×h and return RGBA bytes. */
  toRgba(bitmap: DetectBitmap['bitmap'], w: number, h: number): Uint8ClampedArray;
}

let scratch = new Uint8ClampedArray(0);
/** Rows reversed into a reused scratch buffer. */
export function flipRowsInto(src: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  if (scratch.length !== src.length) scratch = new Uint8ClampedArray(src.length);
  const row = width * 4;
  for (let y = 0; y < height; y++) scratch.set(src.subarray(y * row, (y + 1) * row), (height - 1 - y) * row);
  return scratch;
}

export function scaledSize(width: number, height: number, maxSide: number): { w: number; h: number } {
  const s = Math.min(1, maxSide / Math.max(width, height));
  return { w: Math.max(1, Math.round(width * s)), h: Math.max(1, Math.round(height * s)) };
}

export function handleRequest(det: MarkerDetector, req: DetectRequest, raster: Rasterizer | null, now: () => number): { reply: DetectReply; transfer: ArrayBuffer[] } {
  const t0 = now();
  try {
    if (req.type === 'rgba') {
      if (req.buffer.byteLength !== req.width * req.height * 4) throw new RangeError('buffer size does not match width×height×4');
      const src = new Uint8ClampedArray(req.buffer);
      const detections = det.detect(req.width, req.height, req.flipY ? flipRowsInto(src, req.width, req.height) : src);
      return { reply: { seq: req.seq, width: req.width, height: req.height, detections, detectMs: now() - t0, buffer: req.buffer }, transfer: [req.buffer] };
    }
    if (!raster) throw new Error('bitmap input needs OffscreenCanvas');
    const { w, h } = scaledSize(req.bitmap.width, req.bitmap.height, req.maxSide);
    const rgba = raster.toRgba(req.bitmap, w, h);
    req.bitmap.close();
    const detections = det.detect(w, h, rgba);
    return { reply: { seq: req.seq, width: w, height: h, detections, detectMs: now() - t0 }, transfer: [] };
  } catch (e) {
    if (req.type === 'bitmap') req.bitmap.close();
    const reply: DetectReply = { seq: req.seq, width: 0, height: 0, detections: [], detectMs: now() - t0, error: e instanceof Error ? e.message : String(e) };
    if (req.type === 'rgba') {
      reply.buffer = req.buffer;
      return { reply, transfer: [req.buffer] };
    }
    return { reply, transfer: [] };
  }
}
