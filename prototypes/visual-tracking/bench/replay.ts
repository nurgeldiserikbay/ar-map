/**
 * Replay a phone recording (.vtrec from the demo page) through the tracker in
 * Node: same detector, same tracker, deterministic. There is no ground truth
 * in a recording, so this reports behaviour (states, coverage, drift at marker
 * re-acquisition, timing), not accuracy.
 *
 *   npm run replay -- path/to/file.vtrec [--hfov 66] [--json]
 *
 * Lab recordings (lab.html «Записать серые кадры») also carry the worker start settings, the IMU samples sent
 * with each frame and the phone's performance level per frame; they are replayed through the same worker code
 * (WorkerCore) with those, so the replay sees what the phone's tracker saw (TS kernels; the phone used WASM,
 * which is bit-identical for vision). --plain replays them the old way (tracker only, no IMU).
 *
 * Recordings contain personal camera frames: keep them local, never commit them.
 */
import { readFileSync } from 'node:fs';
import { MarkerDetector } from '../../marker-core/src/detector.ts';
import { intrinsicsFromHfov } from '../../marker-core/src/intrinsics.ts';
import { makeGray } from '../src/image.ts';
import { decodeRecording } from '../src/recording.ts';
import { VisualTracker, type FrameOutput } from '../src/tracker.ts';
import { WorkerCore, type FrameReply, type StartMsg } from '../src/protocol.ts';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
if (!file) {
  console.error('usage: npm run replay -- file.vtrec [--hfov deg] [--json]');
  process.exit(2);
}
const hfovI = args.indexOf('--hfov');
const rec = decodeRecording(new Uint8Array(readFileSync(file)));
const h = rec.header;
const K = hfovI >= 0 ? intrinsicsFromHfov(h.width, h.height, Number(args[hfovI + 1])) : (h.K ?? intrinsicsFromHfov(h.width, h.height));
const outs: FrameOutput[] = [];
const lab = !!h.start && !!h.frameImu && !args.includes('--plain');
let labIntrinsics: string | null = null;
if (lab) {
  // Same worker code as on the phone. Fixed settings: the phone's levels are forced per frame below.
  const core = new WorkerCore(() => performance.now());
  const start = { ...(h.start as unknown as StartMsg), type: 'start', recordGray: false, adaptive: null, ba: 'ts', vision: 'ts' } as StartMsg;
  if (hfovI >= 0) start.hfovDeg = Number(args[hfovI + 1]);
  core.handle(start);
  const n = h.width * h.height;
  for (let i = 0; i < h.frames.length; i++) {
    const g = rec.frame(i);
    const px = new Uint8ClampedArray(n * 4);
    for (let k = 0; k < n; k++) {
      px[4 * k] = px[4 * k + 1] = px[4 * k + 2] = g[k]!;
      px[4 * k + 3] = 255;
    }
    // The level the phone reported after the previous frame is the one this frame ran with.
    const lvl = i > 0 ? (h.levels?.[i - 1] ?? undefined) : undefined;
    const { reply } = core.handle({ type: 'frame', seq: i + 1, tMs: h.frames[i]!.tMs, width: h.width, height: h.height, buffer: px.buffer, imu: h.frameImu![i] ?? [], ...(lvl !== undefined && lvl !== null ? { forceLevel: lvl } : {}) });
    const r = reply as FrameReply;
    if (r?.type !== 'frame') throw new Error(`frame ${i}: ${JSON.stringify(reply)}`);
    labIntrinsics = r.intrinsics;
    outs.push(r.out as unknown as FrameOutput);
  }
} else {
  const tracker = new VisualTracker({ markerId: h.marker.id, markerSizeM: h.marker.sizeM });
  const det = new MarkerDetector();
  const gray = makeGray(h.width, h.height);
  const rgba = new Uint8ClampedArray(h.width * h.height * 4);
  for (let i = 0; i < h.frames.length; i++) {
    const g = rec.frame(i);
    for (let k = 0; k < g.length; k++) {
      gray.d[k] = g[k]!;
      rgba[4 * k] = rgba[4 * k + 1] = rgba[4 * k + 2] = g[k]!;
      rgba[4 * k + 3] = 255;
    }
    const markers = det.detect(h.width, h.height, rgba).map((d) => ({ id: d.id, corners: d.corners }));
    outs.push(tracker.process({ tMs: h.frames[i]!.tMs, gray, K, markers }));
  }
}
const count = (s: string) => outs.filter((o) => o.state === s).length;
const times = outs.map((o) => o.timings.totalMs).sort((a, b) => a - b);
const summary = {
  file,
  frames: outs.length,
  durationS: (h.frames.at(-1)!.tMs - h.frames[0]!.tMs) / 1000,
  droppedByPage: h.droppedMs.length,
  imuSamples: h.imu.length,
  mode: lab ? 'lab (worker, IMU, phone levels)' : 'plain',
  intrinsics: lab ? { source: labIntrinsics, recorded: h.intrinsicsSource } : { source: hfovI >= 0 ? 'cli' : h.intrinsicsSource, fx: K.fx },
  states: { tracking: count('tracking'), limited: count('limited'), lost: count('lost'), initializing: count('initializing') },
  losses: outs.filter((o) => o.events.includes('lost')).length,
  longestLostS: longestLost(outs),
  mapOnlyFrames: outs.filter((o) => o.source === 'map').length,
  maxPathWithoutMarkerM: Math.max(0, ...outs.filter((o) => o.state === 'tracking' || o.state === 'limited').map((o) => o.sinceMarker.pathM)),
  driftEvents: outs.filter((o) => o.drift).map((o) => o.drift),
  conflicts: outs.filter((o) => o.events.includes('marker-conflict')).length,
  nodeFrameMs: { p50: times[times.length >> 1], p95: times[Math.floor(times.length * 0.95)] },
};
console.log(args.includes('--json') ? JSON.stringify(summary) : JSON.stringify(summary, null, 2));

function longestLost(os: FrameOutput[]): number {
  let best = 0;
  let from: number | null = null;
  for (const o of os) {
    if (o.state === 'lost') from ??= o.tMs;
    else if (from !== null) {
      best = Math.max(best, o.tMs - from);
      from = null;
    }
  }
  if (from !== null && os.length) best = Math.max(best, os.at(-1)!.tMs - from);
  return +(best / 1000).toFixed(1);
}
