/// <reference lib="webworker" />
/** Tracking worker: marker detection + visual odometry off the render thread. */
import { WorkerCore, type ToWorker } from './protocol.ts';
import { wasmBundleAdjust } from './ba-wasm.ts';
import { loadArMapCore } from '../../../bindings/web/src/index.ts';

const scope = self as unknown as DedicatedWorkerGlobalScope;
const core = new WorkerCore(() => performance.now());

// Local BA in the C++ core (WebAssembly): one call per BA window. Until it is loaded,
// or if it fails to load, the tracker uses the TypeScript BA (same results).
loadArMapCore()
  .then((c) => core.setWasmBa(wasmBundleAdjust(c)))
  .catch((e: unknown) => console.warn('local BA: WASM core not loaded, using TS', e));

scope.onmessage = (ev: MessageEvent<ToWorker>) => {
  const { reply, transfer } = core.handle(ev.data);
  if (reply) scope.postMessage(reply, transfer);
};
