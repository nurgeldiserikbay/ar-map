/// <reference lib="webworker" />
/** Detection worker: keeps the ~5–30 ms ArUco pass off the render thread. */
import { MarkerDetector } from './detector.ts';
import { handleRequest, type DetectRequest, type Rasterizer } from './protocol.ts';

const scope = self as unknown as DedicatedWorkerGlobalScope;
const det = new MarkerDetector();

let canvas: OffscreenCanvas | null = null;
let ctx: OffscreenCanvasRenderingContext2D | null = null;
const raster: Rasterizer | null =
  typeof OffscreenCanvas === 'undefined'
    ? null
    : {
        toRgba(bitmap, w, h) {
          if (!canvas || canvas.width !== w || canvas.height !== h) {
            canvas = new OffscreenCanvas(w, h);
            ctx = canvas.getContext('2d', { willReadFrequently: true });
          }
          if (!ctx) throw new Error('no 2d context');
          ctx.drawImage(bitmap as unknown as ImageBitmap, 0, 0, w, h);
          return ctx.getImageData(0, 0, w, h).data;
        },
      };

scope.onmessage = (ev: MessageEvent<DetectRequest>) => {
  const { reply, transfer } = handleRequest(det, ev.data, raster, () => performance.now());
  scope.postMessage(reply, transfer);
};
