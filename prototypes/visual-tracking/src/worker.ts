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

scope.onmessage = (ev: MessageEvent<ToWorker>) => {
  const { reply, transfer } = core.handle(ev.data);
  if (reply) scope.postMessage(reply, transfer);
};
