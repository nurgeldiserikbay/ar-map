/**
 * Export a SYNTHETIC scenario as a frame file for the native tracker replay (core/tools/tracker_replay.cpp):
 * the very frames the TS tracker sees in `npm run bench` (tracking resolution, grey rounded to uint8), the
 * detector's markers (refined corners, tracking pixels), ground truth and the TS tracker's own answer per frame.
 * The C++ tracker is then measured on exactly the same input and compared with the TS reference.
 *
 *   npm run export-frames -- --scenario walk-3m --out /tmp/walk-3m.arfr [--seconds 20] [--seed 1] [--imu] [--gait]
 *
 * --imu: the synthetic IMU stream of `npm run bench -- --imu` (sim/imu.ts defaults: 60 Hz, IMU stamps 30 ms after the
 * camera's, noise, biases) is written too, and the TS reference runs with it. The file is then ARFR2: the header adds
 * imu {offsetMs, screenAngleDeg, cameraFromDevice[9]} and every frame, after its markers, carries the samples the
 * tracker received before it (stamp ≤ frame time, as sim/runner.ts delivers them):
 *   u32 nImu, nImu × (f64 tMs (IMU clock), f64[3] gyro rad/s, f64[3] accel m/s², device frame).
 *
 * Format ARFR1 (little endian):
 *   "ARFR1\n", u32 json length, JSON header {scenario, width, height, K:{fx,fy,cx,cy}, markerId, markerSizeM, fps, frames}
 *   per frame: f64 tMs, f64[12] gt cam_from_map (R row-major, t; CV axes), u8 detectorRan, u32 nMarkers,
 *              nMarkers × (i32 id, f64[8] corners), u8[w*h] grey,
 *              u8 tsHasPose, u8 tsState (0 init, 1 tracking, 2 limited, 3 lost), f64[12] ts cam_from_map (zeros without pose)
 * Files are large (≈ 77 KB per frame at 320×240): keep them out of git.
 */
import { openSync, writeSync, closeSync } from 'node:fs';
import { runScenario } from '../sim/runner.ts';
import { scenario, MARKER_ID, MARKER_SIZE_M } from '../sim/scenarios.ts';
import { GaitTrajectory } from '../sim/trajectory.ts';
import { simulateImu, DEFAULT_SIM_IMU } from '../sim/imu.ts';
import { cameraFromDevice, type ImuSample } from '../src/imu.ts';
import type { MarkerInput } from '../src/tracker.ts';
import type { Rt } from '../src/geometry.ts';

const args = process.argv.slice(2);
const arg = (k: string, d?: string) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1]! : d;
};
const name = arg('--scenario');
const out = arg('--out');
if (!name || !out) {
  console.error('usage: npm run export-frames -- --scenario NAME --out FILE [--seconds S] [--seed N]');
  process.exit(2);
}
const seconds = arg('--seconds') ? Number(arg('--seconds')) : undefined;
const seed = Number(arg('--seed', '1'));
const useImu = args.includes('--imu');
const sc0 = scenario(name);
// --gait: the same walk with the bob and sway of a hand-held phone (sim/trajectory.ts GaitTrajectory), so the
// accelerometer sees real steps, as in `npm run seedbench -- --gait`.
const sc = args.includes('--gait') ? { ...sc0, traj: new GaitTrajectory(sc0.traj.waypoints) } : sc0;
const imuStream: ImuSample[] = useImu ? simulateImu(sc.traj, { screenAngleDeg: 0 }) : [];
let imuK = 0;

const fd = openSync(out, 'w');
const chunks: Buffer[] = [];
let frames = 0;
let lastMarkers: MarkerInput[] | null = null;
let lastGray: Uint8Array | null = null;
const STATE: Record<string, number> = { initializing: 0, tracking: 1, limited: 2, lost: 3 };

const rt = (T: Rt | null) => {
  const b = Buffer.alloc(96);
  if (T) {
    for (let i = 0; i < 9; i++) b.writeDoubleLE(T.R[i]!, 8 * i);
    for (let i = 0; i < 3; i++) b.writeDoubleLE(T.t[i]!, 72 + 8 * i);
  }
  return b;
};

const res = runScenario(sc, {
  seed,
  imu: useImu ? {} : null,
  maxSeconds: seconds,
  // --track-full: frames at the render size (640×480), as the phone's native pipeline feeds the tracker.
  trackFull: args.includes('--track-full'),
  // Capture what the tracker receives (grey at tracking resolution and the markers) just before process().
  tap: (gray, markers) => {
    const g = new Uint8Array(gray.w * gray.h);
    for (let k = 0; k < g.length; k++) g[k] = Math.max(0, Math.min(255, Math.round(gray.d[k]!)));
    lastGray = g;
    lastMarkers = markers;
  },
  onFrame: (f) => {
    const head = Buffer.alloc(8 + 96 + 1 + 4);
    head.writeDoubleLE(f.tMs, 0);
    rt(f.gt).copy(head, 8);
    head.writeUInt8(f.detectorRan ? 1 : 0, 104);
    const ms = lastMarkers ?? [];
    head.writeUInt32LE(ms.length, 105);
    const mk = Buffer.alloc(ms.length * 68);
    ms.forEach((m, i) => {
      mk.writeInt32LE(m.id, 68 * i);
      m.corners.forEach((p, j) => {
        mk.writeDoubleLE(p.x, 68 * i + 4 + 16 * j);
        mk.writeDoubleLE(p.y, 68 * i + 12 + 16 * j);
      });
    });
    const imuChunks: Buffer[] = [];
    if (useImu) {
      const batch: ImuSample[] = [];
      while (imuK < imuStream.length && imuStream[imuK]!.tMs <= f.tMs) batch.push(imuStream[imuK++]!);
      const b = Buffer.alloc(4 + batch.length * 56);
      b.writeUInt32LE(batch.length, 0);
      batch.forEach((x, i) => {
        b.writeDoubleLE(x.tMs, 4 + 56 * i);
        for (let k = 0; k < 3; k++) {
          b.writeDoubleLE(x.gyro[k]!, 12 + 56 * i + 8 * k);
          b.writeDoubleLE(x.accel[k]!, 36 + 56 * i + 8 * k);
        }
      });
      imuChunks.push(b);
    }
    const tail = Buffer.alloc(2);
    tail.writeUInt8(f.out.camFromMap ? 1 : 0, 0);
    tail.writeUInt8(STATE[f.out.state] ?? 3, 1);
    chunks.push(head, mk, ...imuChunks, Buffer.from(lastGray!), tail, rt(f.out.camFromMap));
    frames++;
  },
});
const header = JSON.stringify({ scenario: name, width: res.K.width, height: res.K.height, K: { fx: res.K.fx, fy: res.K.fy, cx: res.K.cx, cy: res.K.cy }, markerId: MARKER_ID, markerSizeM: MARKER_SIZE_M, fps: res.fps, frames, ...(sc.tracker?.outdoor ? { outdoor: true } : {}), ...(useImu ? { imu: { offsetMs: DEFAULT_SIM_IMU.offsetMs, screenAngleDeg: 0, cameraFromDevice: cameraFromDevice(0) } } : {}) });
const len = Buffer.alloc(4);
len.writeUInt32LE(Buffer.byteLength(header), 0);
writeSync(fd, Buffer.from(useImu ? 'ARFR2\n' : 'ARFR1\n'));
writeSync(fd, len);
writeSync(fd, Buffer.from(header));
for (const c of chunks) writeSync(fd, c);
closeSync(fd);
console.log(`${name}: ${frames} frames → ${out}`);
