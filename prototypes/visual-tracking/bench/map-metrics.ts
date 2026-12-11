/**
 * SYNTHETIC evaluation of map building: build a map while running a scenario,
 * compare every exported landmark with the ground-truth surface point seen
 * through its last observed pixel, check that σ is calibrated, and
 * relocalise a second session against the exported draft.
 */
import { cameraCenter, vnorm, vsub, type Rt, type Vec3 } from '../src/geometry.ts';
import { MapBuilder, keyframePathM, priorFromDraft, type DraftOptions, type LocalMap, type MapBuildConfig, type MapDraftV1 } from '../src/mapping.ts';
import { runScenario, type RunOptions, type RunResult } from '../sim/runner.ts';
import { raycast } from '../sim/scene.ts';
import { Trajectory, type Waypoint } from '../sim/trajectory.ts';
import type { Scenario } from '../sim/scenarios.ts';

export interface MapBuildRun {
  run: RunResult;
  builder: MapBuilder;
}

/** Run a scenario and feed the map builder every `every` frames (and on the last frame). */
export function runAndBuild(s: Scenario, o: RunOptions = {}, cfg: Partial<MapBuildConfig> = {}, every = 5): MapBuildRun {
  const builder = new MapBuilder(cfg);
  let n = 0;
  let last: Parameters<NonNullable<RunOptions['onTracker']>>[0] | null = null;
  const run = runScenario(s, {
    ...o,
    onTracker: (t) => {
      last = t;
      if (n++ % every === 0) builder.observe(t);
    },
  });
  if (last) builder.observe(last);
  // σ needs the focal length of the tracking resolution, known from the run.
  if (cfg.focalPx === undefined) builder.cfg.focalPx = run.K.fx;
  return { run, builder };
}

export interface LandmarkErrorStats {
  n: number;
  /** Euclidean error vs ground truth, metres. */
  medianM: number;
  p90M: number;
  maxM: number;
  /** Share of landmarks with squared Mahalanobis distance ≤ χ²₃(0.95) = 7.81 (ideal 0.95). */
  within95: number;
  /** Median of err / σmax (≈ 1 when σ is calibrated, ≫ 1 when overconfident). */
  medianErrOverSigma: number;
}

const CHI2_3_95 = 7.815;

function quantile(xs: number[], q: number): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1) + 0.5))]!;
}

function mahalanobis2(cov: number[], e: Vec3): number {
  // Solve cov · y = e by Cramer's rule (3×3 SPD).
  const [a, b, c, d, f, g, h, i, j] = cov as [number, number, number, number, number, number, number, number, number];
  const det = a * (f * j - g * i) - b * (d * j - g * h) + c * (d * i - f * h);
  if (!(det > 0)) return Infinity;
  const inv = [f * j - g * i, c * i - b * j, b * g - c * f, g * h - d * j, a * j - c * h, c * d - a * g, d * i - f * h, b * h - a * i, a * f - b * d].map((v) => v / det);
  let s = 0;
  for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) s += e[r]! * inv[r * 3 + k]! * e[k]!;
  return s;
}

/** Ground truth for a landmark: the scene surface point through its last inlier pixel at that frame's true pose. */
export function landmarkErrors(local: LocalMap, run: RunResult, s: Scenario): LandmarkErrorStats & { errors: number[] } {
  const gtAt = new Map<number, Rt>();
  for (const f of run.frames) gtAt.set(f.tMs, f.gt);
  const errs: number[] = [];
  const ratios: number[] = [];
  let inside = 0;
  for (const l of local.landmarks) {
    const gt = gtAt.get(l.lastSeenMs);
    if (!gt || !Number.isFinite(l.lastPx.x)) continue;
    const P = raycast(run.K, gt, s.scene, l.lastPx.x, l.lastPx.y, l.lastSeenMs / 1000);
    if (!P) continue;
    const e = vsub(l.X, P);
    const err = vnorm(e);
    errs.push(err);
    if (l.sigmaM) ratios.push(err / l.sigmaM);
    if (l.cov && mahalanobis2(l.cov, e) <= CHI2_3_95) inside++;
  }
  return {
    n: errs.length,
    medianM: quantile(errs, 0.5),
    p90M: quantile(errs, 0.9),
    maxM: errs.length ? Math.max(...errs) : NaN,
    within95: errs.length ? inside / errs.length : NaN,
    medianErrOverSigma: quantile(ratios, 0.5),
    errors: errs,
  };
}

export const SYNTHETIC_DRAFT: DraftOptions = {
  spaceId: 'synthetic_space',
  mapId: 'synthetic_map',
  frameId: 'marker7_origin',
  baseRevision: null,
  producer: 'synthetic',
  session: 'sim1',
  descriptors: true,
};

/**
 * Second visit: a new session over the same room with the printed marker
 * REMOVED, starting from a viewpoint near the one where the map was made.
 * The only way to a pose in the map frame is relocalisation against the
 * prior map.
 */
export function revisitScenario(base: Scenario, markerQuads = 1): Scenario {
  const H = 1.32;
  const wp = (t: number, eye: Vec3, target: Vec3): Waypoint => ({ t, eye, target });
  return {
    name: `${base.name}-revisit`,
    description: 'second session from the exported map, marker removed',
    scene: { ...base.scene, quads: base.scene.quads.slice(markerQuads) },
    traj: new Trajectory([wp(0, [-0.25, H, 1.15], [0.05, 0, 0.05]), wp(1.5, [0.05, H, 1.2], [0.1, 0, -0.05]), wp(3, [0.3, H, 1.1], [0, 0, 0])]),
    expect: { initializes: false },
  };
}

export interface RelocStats {
  priorLandmarks: number;
  /** Frames until the first pose in the map frame (null = never). */
  firstPoseFrame: number | null;
  /** Capture time from the first frame to the first pose, ms (relocalisation time). */
  firstPoseMs: number | null;
  /** Tracker compute spent until the first pose, ms (this machine). */
  computeToFirstPoseMs: number | null;
  posedFrames: number;
  frames: number;
  medianPosErrM: number;
  maxPosErrM: number;
}

export function relocalizeFromDraft(draft: MapDraftV1, s: Scenario, o: RunOptions = {}): RelocStats {
  const prior = priorFromDraft(draft);
  const run = runScenario(s, { ...o, prior });
  const errs: number[] = [];
  let first: number | null = null;
  let computeMs = 0;
  run.frames.forEach((f, i) => {
    if (first === null) computeMs += f.out.timings.totalMs;
    if (!f.out.camFromMap) return;
    if (first === null) first = i;
    errs.push(vnorm(vsub(cameraCenter(f.out.camFromMap), cameraCenter(f.gt))));
  });
  return {
    priorLandmarks: prior.length,
    firstPoseFrame: first,
    firstPoseMs: first === null ? null : run.frames[first]!.tMs - run.frames[0]!.tMs,
    computeToFirstPoseMs: first === null ? null : computeMs,
    posedFrames: errs.length,
    frames: run.frames.length,
    medianPosErrM: quantile(errs, 0.5),
    maxPosErrM: errs.length ? Math.max(...errs) : NaN,
  };
}

export { keyframePathM };
