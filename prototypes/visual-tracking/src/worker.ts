/// <reference lib="webworker" />
/** Tracking worker: marker detection + visual odometry off the render thread. */
import { WorkerCore, type ToWorker } from './protocol.ts';
import { wasmBundleAdjust } from './ba-wasm.ts';
import { WasmVision, visionWorkspaceOptions } from './vision-wasm.ts';
import { loadArMapCore } from '../../../bindings/web/src/index.ts';

const scope = self as unknown as DedicatedWorkerGlobalScope;
const core = new WorkerCore(() => performance.now());

// Local BA and the per-frame vision kernels (KLT, templates, detector, PnP refine) in the
// C++ core (WebAssembly): one call per BA window / per stage of a frame. Until it is loaded,
// or if it fails to load, the tracker uses the TypeScript (same results).
loadArMapCore()
  .then((c) => {
    core.setWasmBa(wasmBundleAdjust(c));
    const o = visionWorkspaceOptions(640, 480);
    const ws = c.createVisionWorkspace(o);
    core.setWasmVision({ make: () => new WasmVision(ws), maxPixels: o.maxPixels });
  })
  .catch((e: unknown) => console.warn('WASM core not loaded, using TS', e));

// Bitmap frames (lab.ts 'bitmap' grab): the page sends a downscaled ImageBitmap, read into RGBA here
// so the main thread does not wait for the GPU readback. One canvas and one spare buffer are reused.
let readCtx: OffscreenCanvasRenderingContext2D | null = null;

function readBitmap(m: Extract<ToWorker, { type: 'frame' }>): number {
  const bmp = m.bitmap!;
  const t0 = performance.now();
  try {
    if (!readCtx || readCtx.canvas.width !== m.width || readCtx.canvas.height !== m.height)
      readCtx = new OffscreenCanvas(m.width, m.height).getContext('2d', { willReadFrequently: true });
    if (!readCtx) throw new Error('no worker canvas context');
    readCtx.drawImage(bmp, 0, 0, m.width, m.height);
  } finally {
    bmp.close();
  }
  const img = readCtx.getImageData(0, 0, m.width, m.height);
  if (m.buffer && m.buffer.byteLength === img.data.byteLength) new Uint8ClampedArray(m.buffer).set(img.data);
  else m.buffer = img.data.buffer as ArrayBuffer;
  delete m.bitmap;
  return performance.now() - t0;
}

scope.onmessage = (ev: MessageEvent<ToWorker>) => {
  const msg = ev.data;
  let readMs: number | undefined;
  if (msg.type === 'frame' && msg.bitmap) {
    try {
      readMs = readBitmap(msg);
    } catch (e) {
      scope.postMessage({ type: 'error', seq: msg.seq, message: `bitmap read failed: ${String(e)}` });
      return;
    }
  }
  const { reply, transfer } = core.handle(msg);
  if (reply?.type === 'frame') {
    reply.bitmapSupported = typeof OffscreenCanvas !== 'undefined';
    if (readMs !== undefined) reply.readMs = +readMs.toFixed(1);
  }
  if (reply) scope.postMessage(reply, transfer);
};
