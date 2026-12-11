/// <reference lib="webworker" />
/** Tracking worker: marker detection + visual odometry off the render thread. */
import { WorkerCore, type ToWorker } from './protocol.ts';

const scope = self as unknown as DedicatedWorkerGlobalScope;
const core = new WorkerCore(() => performance.now());

scope.onmessage = (ev: MessageEvent<ToWorker>) => {
  const { reply, transfer } = core.handle(ev.data);
  if (reply) scope.postMessage(reply, transfer);
};
