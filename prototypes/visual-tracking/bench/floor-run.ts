/**
 * Markerless start bench (issue #318), SYNTHETIC. For each floor scenario, with the IMU:
 *  - time to ready (from the first frame, and from the start of the sweep at 1 s);
 *  - scale error at ready (camera height and path lengths, estimate vs truth);
 *  - drift of a thing placed on the floor at ready, after walking a circle around it:
 *    the thing sits at the map point under the image centre at ready; at every later frame
 *    the pixel it is drawn at is cast onto the TRUE floor with the TRUE pose, and compared
 *    with where it was placed.
 * Usage: npm run floorbench [-- --seeds 3 --fps 20 --only floor-1.3m]
 */
import { floorScenarios, type FloorScenario } from '../sim/floor-scenarios.ts';
import { runScenario } from '../sim/runner.ts';
import { bearing, project, type Intrinsics } from '../src/camera.ts';
import { cameraCenter, mT, mvec, vunit, type Rt, type Vec3 } from '../src/geometry.ts';
import type { Scenario } from '../sim/scenarios.ts';

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1]! : d;
};
const seeds = Number(arg('seeds', '3'));
const fps = Number(arg('fps', '20'));
const only = arg('only', '');
// Phone-like IMU: rate (Redmi Note 13 Pro 4G web: ~25 Hz), noise multiplier, time offset.
const imuRate = Number(arg('imu-rate', '60'));
const imuNoise = Number(arg('imu-noise', '1'));
const imuOffset = Number(arg('imu-offset', '30'));

function floorHit(K: Intrinsics, T: Rt, px: { x: number; y: number }): Vec3 | null {
  const C = cameraCenter(T);
  const d = vunit(mvec(mT(T.R), bearing(K, px)));
  if (d[1] > -1e-3) return null;
  const s = -C[1] / d[1];
  return [C[0] + s * d[0], 0, C[2] + s * d[2]];
}

interface Row {
  name: string;
  seed: number;
  readyS: number | null;
  scaleErrPct: number | null;
  sigmaPct: number | null;
  heightErrPct: number | null;
  tiltDeg: number | null;
  driftEndCm: number | null;
  driftMaxCm: number | null;
  lostFrames: number;
  markerScalePct: number | null;
  markerMoveCm: number | null;
  hints: string;
}

function run(fs: FloorScenario, seed: number): Row {
  const s: Scenario = { name: fs.name, description: fs.description, scene: fs.scene, traj: fs.traj, expect: { initializes: fs.ready } };
  const res = runScenario(s, { seed, fps, imu: { seed, rateHz: imuRate, offsetMs: imuOffset, gyroNoise: 0.02 * imuNoise, accelNoise: 0.12 * imuNoise }, tracker: { markerless: true, ...fs.tracker } });
  const K = res.K;
  const ctr = { x: (K.width - 1) / 2, y: (K.height - 1) / 2 };
  const iR = res.frames.findIndex((f) => f.out.start.phase === 'ready');
  const hints = new Map<string, number>();
  for (const f of res.frames) if (f.out.start.hint) hints.set(f.out.start.hint, (hints.get(f.out.start.hint) ?? 0) + 1);
  const row: Row = { name: fs.name, seed, readyS: null, scaleErrPct: null, sigmaPct: null, heightErrPct: null, tiltDeg: null, driftEndCm: null, driftMaxCm: null, lostFrames: 0, markerScalePct: null, markerMoveCm: null, hints: [...hints].map(([k, v]) => `${k}:${v}`).join(' ') };
  if (iR < 0) return row;
  const r = res.frames[iR]!;
  row.readyS = r.tMs / 1000;
  row.sigmaPct = (r.out.start.scaleSigma ?? NaN) * 100;
  {
    // Map "up" vs true up, both in the camera frame (second column of R_cw).
    const a = r.out.camFromMap!.R;
    const b = r.gt.R;
    const dot = a[1]! * b[1]! + a[4]! * b[4]! + a[7]! * b[7]!;
    row.tiltDeg = (Math.acos(Math.min(1, dot)) * 180) / Math.PI;
  }
  row.heightErrPct = (cameraCenter(r.out.camFromMap!)[1] / cameraCenter(r.gt)[1] - 1) * 100;
  // Scale from path segments after ready (pairs ≥ 0.5 m apart, true distance).
  const after = res.frames.slice(iR).filter((f) => f.out.camFromMap);
  const ratios: number[] = [];
  for (let i = 0; i < after.length; i += 5) {
    for (let j = i + 10; j < after.length; j += 10) {
      const a = after[i]!;
      const b = after[j]!;
      const dg = Math.hypot(...[0, 1, 2].map((k) => cameraCenter(b.gt)[k]! - cameraCenter(a.gt)[k]!));
      if (dg < 0.5) continue;
      const de = Math.hypot(...[0, 1, 2].map((k) => cameraCenter(b.out.camFromMap!)[k]! - cameraCenter(a.out.camFromMap!)[k]!));
      ratios.push(de / dg);
    }
  }
  ratios.sort((a, b) => a - b);
  if (ratios.length) row.scaleErrPct = (ratios[ratios.length >> 1]! - 1) * 100;
  // Placed thing.
  const X = floorHit(K, r.out.camFromMap!, ctr);
  const W0 = floorHit(K, r.gt, ctr);
  if (!X || !W0) return row;
  let maxD = 0;
  let endD: number | null = null;
  for (const f of res.frames.slice(iR)) {
    if (!f.out.camFromMap) {
      row.lostFrames++;
      continue;
    }
    const q = project(K, f.out.camFromMap, X);
    if (!q || q.x < 0 || q.y < 0 || q.x > K.width || q.y > K.height) continue;
    const W = floorHit(K, f.gt, q);
    if (!W) continue;
    const d = Math.hypot(W[0] - W0[0], W[2] - W0[2]);
    maxD = Math.max(maxD, d);
    endD = d;
  }
  row.driftMaxCm = maxD * 100;
  // Marker check (a marker lying on the floor): metric/map scale and how far its floor point moves.
  const mc = res.frames.slice(iR).map((f) => f.out.start.markerCheck).filter((m): m is NonNullable<typeof m> => !!m && m.sidePx >= 30);
  if (mc.length) {
    const sc = mc.map((m) => m.scale).sort((a, b) => a - b);
    row.markerScalePct = (sc[sc.length >> 1]! - 1) * 100;
    row.markerMoveCm = Math.max(...mc.map((m) => Math.hypot(m.x - mc[0]!.x, m.z - mc[0]!.z))) * 100;
  }
  row.driftEndCm = endD === null ? null : endD * 100;
  return row;
}

const fmt = (x: number | null, d = 1) => (x === null || !Number.isFinite(x) ? '—' : x.toFixed(d));
console.log('| scenario | seed | ready, s | σ at ready, % | scale err, % | height err at ready, % | tilt at ready, ° | drift end / max, cm | lost frames | marker: scale err %, moved cm | hints (frames) |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|');
for (const fs of floorScenarios()) {
  if (only && fs.name !== only) continue;
  for (let seed = 1; seed <= seeds; seed++) {
    const r = run(fs, seed);
    console.log(`| ${r.name} | ${seed} | ${fmt(r.readyS)} | ${fmt(r.sigmaPct)} | ${fmt(r.scaleErrPct)} | ${fmt(r.heightErrPct)} | ${fmt(r.tiltDeg, 2)} | ${fmt(r.driftEndCm)} / ${fmt(r.driftMaxCm)} | ${r.lostFrames} | ${fmt(r.markerScalePct)}, ${fmt(r.markerMoveCm)} | ${r.hints} |`);
  }
}
