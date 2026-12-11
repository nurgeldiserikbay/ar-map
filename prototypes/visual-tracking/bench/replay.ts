/**
 * Replay a phone recording (.vtrec from the demo page) through the tracker in
 * Node: same detector, same tracker, deterministic. There is no ground truth
 * in a recording, so this reports behaviour (states, coverage, drift at marker
 * re-acquisition, timing), not accuracy.
 *
 *   npm run replay -- path/to/file.vtrec [--hfov 66] [--json]
 *
 * Recordings contain personal camera frames: keep them local, never commit them.
 */
import { readFileSync } from 'node:fs';
import { MarkerDetector } from '../../marker-core/src/detector.ts';
import { intrinsicsFromHfov } from '../../marker-core/src/intrinsics.ts';
import { makeGray } from '../src/image.ts';
import { decodeRecording } from '../src/recording.ts';
import { VisualTracker, type FrameOutput } from '../src/tracker.ts';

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
const tracker = new VisualTracker({ markerId: h.marker.id, markerSizeM: h.marker.sizeM });
const det = new MarkerDetector();
const gray = makeGray(h.width, h.height);
const rgba = new Uint8ClampedArray(h.width * h.height * 4);
const outs: FrameOutput[] = [];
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
const count = (s: string) => outs.filter((o) => o.state === s).length;
const times = outs.map((o) => o.timings.totalMs).sort((a, b) => a - b);
const summary = {
  file,
  frames: outs.length,
  durationS: (h.frames.at(-1)!.tMs - h.frames[0]!.tMs) / 1000,
  droppedByPage: h.droppedMs.length,
  imuSamples: h.imu.length,
  intrinsics: { source: hfovI >= 0 ? 'cli' : h.intrinsicsSource, fx: K.fx },
  states: { tracking: count('tracking'), limited: count('limited'), lost: count('lost'), initializing: count('initializing') },
  mapOnlyFrames: outs.filter((o) => o.source === 'map').length,
  maxPathWithoutMarkerM: Math.max(0, ...outs.filter((o) => o.camFromMap).map((o) => o.sinceMarker.pathM)),
  driftEvents: outs.filter((o) => o.drift).map((o) => o.drift),
  conflicts: outs.filter((o) => o.events.includes('marker-conflict')).length,
  nodeFrameMs: { p50: times[times.length >> 1], p95: times[Math.floor(times.length * 0.95)] },
};
console.log(args.includes('--json') ? JSON.stringify(summary) : JSON.stringify(summary, null, 2));
