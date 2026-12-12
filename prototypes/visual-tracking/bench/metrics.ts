/**
 * Trajectory metrics against ground truth (ADR P0-07 acceptance list).
 * No alignment and no scale fit: the map frame is defined by the marker, and
 * the synthetic world frame coincides with it, so errors are metric as-is.
 */
import { cameraCenter, mmul, mT, rotAngle, rtCompose, rtInverse, vnorm, vsub, type Rt } from '../src/geometry.ts';
import type { FrameRecord, RunResult } from '../sim/runner.ts';

export interface Metrics {
  scenario: string;
  frames: number;
  /** Share of frames with a published pose. */
  coverage: number;
  initialized: boolean;
  /** Absolute trajectory error (RMS / max), metres, over frames with a pose. */
  ateRmsM: number;
  ateMaxM: number;
  rotErrMeanDeg: number;
  rotErrP95Deg: number;
  /** Relative pose error over 1 s windows (mean), translation m and rotation deg. */
  rpeTransM: number;
  rpeRotDeg: number;
  /** Excursions without the marker. */
  excursions: Excursion[];
  losses: number;
  recoveries: number;
  /** Mean time from loss to recovered pose, ms (null when nothing recovered). */
  meanRecoveryMs: number | null;
  /** Poses published with error > 0.5 m (a fabricated pose). */
  grossErrors: number;
  conflicts: number;
  driftEvents: { driftM: number; driftDeg: number; pathM: number; gapMs: number; accepted: boolean; trueErrBeforeM: number | null }[];
  frameMsP50: number;
  frameMsP95: number;
  frameMsMax: number;
  /** Local BA: calls and time per call (p50 / p95 / max), ms, this machine. */
  baRuns: number;
  baMsP50: number;
  baMsP95: number;
  baMsMax: number;
  /** Per-stage p95 (src/tracker.ts Timings): KLT + template refinement, pose (PnP), mapping incl. detector and BA, relocalisation. */
  kltMsP95?: number;
  poseMsP95?: number;
  mapMsP95?: number;
  relocMsP95?: number;
  /** Frames per second the tracker alone could sustain at its mean frame time (1000 / mean), this machine. */
  throughputFps: number;
  heapMaxMB: number;
  /** Position error over frames posed WITHOUT the marker (map / relocalisation / inertial), metres. */
  noMarkerAteRmsM: number;
  noMarkerErrMaxM: number;
  /** Rotation error over frames without the marker, mean degrees. */
  noMarkerRotMeanDeg: number;
  /** Every loss → recovery time, ms. */
  recoveryMs: number[];
  /** Largest map during the run. */
  landmarksMax: number;
  keyframesMax: number;
  /** Rough in-memory size of the largest map (see MAP_BYTES_PER_LANDMARK), KB. */
  mapKBEst: number;
  /** Counts of tracker events over the run (initialized, lost, relocalized, loop-closed, …). */
  events: Record<string, number>;
  /** Accepted markerless loop closures with the true position error just before and right after. */
  loops: LoopMetric[];
  /** Accepted loops that made the true error worse by more than FALSE_LOOP_M (a false loop). */
  falseLoops: number;
}

export interface LoopMetric {
  tS: number;
  correctionM: number;
  correctionDeg: number;
  inliers: number;
  pathM: number;
  trueErrBeforeM: number | null;
  trueErrAfterM: number | null;
}

/** An accepted loop that increases the true position error by more than this is counted as false. */
export const FALSE_LOOP_M = 0.03;

/**
 * Bytes per landmark in the tracker's map: position 24 + descriptor 32 + ray
 * accumulator 96 + bookkeeping ~64. An estimate for comparing runs, not a
 * measured heap size (heapMaxMB is the measured Node heap).
 */
export const MAP_BYTES_PER_LANDMARK = 216;

export interface Excursion {
  /** Seconds after the marker left the view that a pose was kept (until loss or re-acquisition). */
  trackedS: number;
  /** True camera path length during that time, metres. */
  trackedPathM: number;
  /** Position error at the end of tracking without the marker, metres. */
  endErrM: number | null;
  /** Scale drift: |estimated path / true path − 1| over the tracked part. */
  scaleDrift: number | null;
  /** Error growth per metre travelled. */
  errPerM: number | null;
  endedBy: 'reacquired' | 'lost' | 'end';
}

const pct = (xs: number[], p: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]!;
};

const posErr = (f: FrameRecord) => (f.out.camFromMap ? vnorm(vsub(cameraCenter(f.out.camFromMap), cameraCenter(f.gt))) : NaN);
const rotErr = (f: FrameRecord) => (f.out.camFromMap ? (rotAngle(mmul(f.out.camFromMap.R, mT(f.gt.R))) * 180) / Math.PI : NaN);

export function computeMetrics(run: RunResult): Metrics {
  const fr = run.frames.filter((f) => !f.out.events.includes('duplicate-frame'));
  const withPose = fr.filter((f) => f.out.camFromMap);
  const pe = withPose.map(posErr);
  const re = withPose.map(rotErr);

  // RPE over 1 s windows.
  const rpeT: number[] = [];
  const rpeR: number[] = [];
  for (let i = 0; i < fr.length; i++) {
    const a = fr[i]!;
    if (!a.out.camFromMap) continue;
    const j = fr.findIndex((b, k) => k > i && b.tMs >= a.tMs + 1000);
    if (j < 0) break;
    const b = fr[j]!;
    if (!b.out.camFromMap || b.tMs - a.tMs > 1200) continue;
    const relEst = rtCompose(b.out.camFromMap, rtInverse(a.out.camFromMap));
    const relGt = rtCompose(b.gt, rtInverse(a.gt));
    const E: Rt = rtCompose(relEst, rtInverse(relGt));
    rpeT.push(vnorm(E.t));
    rpeR.push((rotAngle(E.R) * 180) / Math.PI);
  }

  // Excursions: from the first frame after the marker was last used until re-acquisition / loss / end.
  const excursions: Excursion[] = [];
  let i = 0;
  const usesMarker = (f: FrameRecord) => f.out.source === 'marker' || f.out.source === 'marker+map';
  while (i < fr.length) {
    while (i < fr.length && !(usesMarker(fr[i]!) && fr[i + 1] && !usesMarker(fr[i + 1]!) && fr[i + 1]!.out.camFromMap)) i++;
    if (i >= fr.length - 1) break;
    const start = i + 1;
    let j = start;
    let truePath = 0;
    let estPath = 0;
    while (j < fr.length && fr[j]!.out.camFromMap && !usesMarker(fr[j]!)) {
      if (j > start) {
        truePath += vnorm(vsub(cameraCenter(fr[j]!.gt), cameraCenter(fr[j - 1]!.gt)));
        estPath += vnorm(vsub(cameraCenter(fr[j]!.out.camFromMap!), cameraCenter(fr[j - 1]!.out.camFromMap!)));
      }
      j++;
    }
    const last = fr[j - 1]!;
    const endedBy: Excursion['endedBy'] = j >= fr.length ? 'end' : fr[j]!.out.camFromMap ? 'reacquired' : 'lost';
    const endErr = posErr(last);
    excursions.push({
      trackedS: (last.tMs - fr[start]!.tMs) / 1000,
      trackedPathM: truePath,
      endErrM: Number.isFinite(endErr) ? endErr : null,
      scaleDrift: truePath > 0.3 ? Math.abs(estPath / truePath - 1) : null,
      errPerM: truePath > 0.3 && Number.isFinite(endErr) ? endErr / truePath : null,
      endedBy,
    });
    i = j;
  }

  // Losses and recoveries.
  let losses = 0;
  let recoveries = 0;
  const recTimes: number[] = [];
  let lostAt: number | null = null;
  let seenInit = false;
  for (const f of fr) {
    if (f.out.camFromMap) seenInit = true;
    if (!seenInit) continue;
    if (!f.out.camFromMap && lostAt === null) {
      losses++;
      lostAt = f.tMs;
    } else if (f.out.camFromMap && lostAt !== null) {
      recoveries++;
      recTimes.push(f.tMs - lostAt);
      lostAt = null;
    }
  }

  const driftEvents = fr
    .map((f, k) => ({ f, k }))
    .filter(({ f }) => f.out.drift)
    .map(({ f, k }) => {
      const d = f.out.drift!;
      const before = fr[k - 1];
      const e = before ? posErr(before) : NaN;
      return { driftM: d.driftM, driftDeg: d.driftDeg, pathM: d.pathM, gapMs: d.gapMs, accepted: d.accepted, trueErrBeforeM: Number.isFinite(e) ? e : null };
    });

  const loops: LoopMetric[] = fr
    .map((f, k) => ({ f, k }))
    .filter(({ f }) => f.out.loop?.accepted)
    .map(({ f, k }) => {
      const l = f.out.loop!;
      const b = fr[k - 1] ? posErr(fr[k - 1]!) : NaN;
      const a = posErr(f);
      return { tS: f.tMs / 1000, correctionM: l.correctionM, correctionDeg: l.correctionDeg, inliers: l.inliers, pathM: l.pathM, trueErrBeforeM: Number.isFinite(b) ? b : null, trueErrAfterM: Number.isFinite(a) ? a : null };
    });
  const falseLoops = loops.filter((l) => l.trueErrBeforeM !== null && l.trueErrAfterM !== null && l.trueErrAfterM > l.trueErrBeforeM + FALSE_LOOP_M).length;

  const times = fr.map((f) => f.out.timings.totalMs);
  const usesMarkerF = (f: FrameRecord) => f.out.source === 'marker' || f.out.source === 'marker+map';
  const noMk = withPose.filter((f) => !usesMarkerF(f));
  const nmPe = noMk.map(posErr);
  const nmRe = noMk.map(rotErr);
  const events: Record<string, number> = {};
  for (const f of fr) for (const e of f.out.events) events[e] = (events[e] ?? 0) + 1;
  const landmarksMax = Math.max(0, ...fr.map((f) => f.out.stats.landmarks));
  const meanMs = times.reduce((a, x) => a + x, 0) / Math.max(1, times.length);
  return {
    scenario: run.scenario,
    frames: fr.length,
    coverage: withPose.length / Math.max(1, fr.length),
    initialized: withPose.length > 0,
    ateRmsM: pe.length ? Math.sqrt(pe.reduce((a, x) => a + x * x, 0) / pe.length) : NaN,
    ateMaxM: pe.length ? Math.max(...pe) : NaN,
    rotErrMeanDeg: re.length ? re.reduce((a, x) => a + x, 0) / re.length : NaN,
    rotErrP95Deg: pct(re, 95),
    rpeTransM: rpeT.length ? rpeT.reduce((a, x) => a + x, 0) / rpeT.length : NaN,
    rpeRotDeg: rpeR.length ? rpeR.reduce((a, x) => a + x, 0) / rpeR.length : NaN,
    excursions,
    losses,
    recoveries,
    meanRecoveryMs: recTimes.length ? recTimes.reduce((a, x) => a + x, 0) / recTimes.length : null,
    grossErrors: pe.filter((x) => x > 0.5).length,
    conflicts: fr.filter((f) => f.out.events.includes('marker-conflict')).length,
    driftEvents,
    frameMsP50: pct(times, 50),
    frameMsP95: pct(times, 95),
    frameMsMax: times.length ? Math.max(...times) : NaN,
    baRuns: run.ba?.runs ?? 0,
    baMsP50: pct(run.ba?.msList ?? [], 50),
    baMsP95: pct(run.ba?.msList ?? [], 95),
    baMsMax: run.ba?.msList.length ? Math.max(...run.ba.msList) : NaN,
    kltMsP95: pct(fr.map((f) => f.out.timings.kltMs), 95),
    poseMsP95: pct(fr.map((f) => f.out.timings.poseMs), 95),
    mapMsP95: pct(fr.map((f) => f.out.timings.mapMs), 95),
    relocMsP95: pct(fr.map((f) => f.out.timings.relocMs), 95),
    throughputFps: meanMs > 0 ? 1000 / meanMs : NaN,
    heapMaxMB: run.heapMaxMB,
    noMarkerAteRmsM: nmPe.length ? Math.sqrt(nmPe.reduce((a, x) => a + x * x, 0) / nmPe.length) : NaN,
    noMarkerErrMaxM: nmPe.length ? Math.max(...nmPe) : NaN,
    noMarkerRotMeanDeg: nmRe.length ? nmRe.reduce((a, x) => a + x, 0) / nmRe.length : NaN,
    recoveryMs: recTimes,
    landmarksMax,
    keyframesMax: Math.max(0, ...fr.map((f) => f.out.stats.keyframes)),
    mapKBEst: (landmarksMax * MAP_BYTES_PER_LANDMARK) / 1024,
    events,
    loops,
    falseLoops,
  };
}
