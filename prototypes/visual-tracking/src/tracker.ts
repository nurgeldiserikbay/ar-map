/**
 * P0-07 experimental tracker: marker-initialised monocular visual odometry.
 *
 * Pipeline per frame (all DOM-free, runs in a worker or in Node):
 *  1. Marker (optional per frame): sub-pixel corners → metric pose. The marker
 *     fixes the map frame and the metric scale.
 *  2. KLT tracks from the previous frame (motion-model guesses for mapped points).
 *  3. Pose from mapped tracks (3D landmark ↔ 2D) by robust Gauss–Newton from
 *     the constant-velocity prediction; RANSAC-P3P if that fails.
 *  4. Fusion with the marker when both exist; the VO-vs-marker difference on
 *     re-acquisition is the measured drift. Large disagreement with a
 *     confident map is reported as a conflict, never silently "corrected".
 *  5. Mapping only in state `tracking`: triangulate tracks with enough
 *     parallax between their birth pose and now (metric, from metric poses),
 *     spawn new tracks in empty grid cells. Bounded landmark set.
 *  6. Lost → relocalise by the marker, or by BRIEF matching against landmarks
 *     + RANSAC-P3P.
 *
 * Not SLAM: no loop closure, no bundle adjustment, no persistent map. The
 * drift correction on marker re-acquisition is a linear distribution of the
 * observed error over landmarks created since the marker was lost.
 */
import { type Intrinsics, type Px, bearing, inImage, project } from './camera.ts';
import { DESC_WORDS, canDescribe, describe, matchDescriptors } from './descriptor.ts';
import { detectCorners, occupancy, shiTomasi, gridSize } from './features.ts';
import {
  cameraCenter,
  mT,
  mvec,
  mapFromCameraGL,
  solveSPD,
  symEigen,
  rtCompose,
  rtCopy,
  rtDistance,
  rtExtrapolate,
  rtIdentity,
  rtInterpolate,
  rtInverse,
  rtApply,
  vnorm,
  vsub,
  type Pose,
  type Rt,
  type Vec3,
} from './geometry.ts';
import { Pyramid, blur121, type Gray } from './image.ts';
import { AffineTemplate, trackPoints } from './klt.ts';
import { markerCorrs, markerPose, refineMarkerCorners, type MarkerPose } from './marker.ts';
import { ransacPnP, refinePose, type Corr, type RefineResult } from './pnp.ts';
import { rayParallaxDeg, triangulate } from './triangulate.ts';

export type TrackingState = 'initializing' | 'tracking' | 'limited' | 'lost';
export type PoseSource = 'marker' | 'marker+map' | 'map' | 'relocalization';
export type Consistency = 'unverified' | 'consistent' | 'conflict';

export interface TrackerConfig {
  markerId: number;
  markerSizeM: number;
  maxTracks: number;
  /** Grid cell for spawning features, as a fraction of the image width. */
  cellFrac: number;
  pyramidLevels: number;
  kltRadius: number;
  /** Inliers needed for `tracking` / `limited`. */
  minInliers: number;
  limitedInliers: number;
  /** Assumed image noise of tracked points, px (uncalibrated). */
  assumedSigmaPx: number;
  /** Max predicted relative pose std (rad or fraction of depth, see pnp.ts relStd1px) for `tracking`. */
  maxRelStd: number;
  /** Mapping continues in `limited` while the predicted std is within this factor of maxRelStd. */
  limitedMapFactor: number;
  /** Inlier reprojection threshold, pixels (at the tracking resolution). */
  reprojPx: number;
  /** Rotation-compensated ray angle needed to triangulate, degrees. */
  minParallaxDeg: number;
  maxLandmarks: number;
  maxKeyframes: number;
  /** Weight of each marker corner in the fused pose. */
  markerWeight: number;
  /** Marker detections smaller than this (mean side, px) are ignored. */
  minMarkerSidePx: number;
  /** Max RMS corner reprojection of an accepted marker pose, px. */
  maxMarkerRmsPx: number;
  /** Marker unseen this long → next sighting is a re-acquisition (drift measured). */
  markerGapMs: number;
  /** VO vs marker disagreement gate: base + per metre travelled since the marker was last seen. */
  conflictGateM: number;
  conflictGatePerM: number;
  conflictGateDeg: number;
  conflictGateDegPerM: number;
  /** 'smooth': displayed pose glides to the corrected one; 'reset': jumps. */
  correction: 'smooth' | 'reset';
  smoothMs: number;
  /** Lost: keep publishing the last pose (frozen, flagged) this long for the UI. */
  holdMs: number;
  /** Frame gap beyond which the motion model is not trusted. */
  maxPredictMs: number;
  /** Try descriptor relocalisation every N lost frames. */
  relocEvery: number;
  /** Seed of the RANSAC sampler (reproducible runs). */
  seed: number;
}

export const DEFAULT_CONFIG: TrackerConfig = {
  markerId: 0,
  markerSizeM: 0.18,
  maxTracks: 160,
  cellFrac: 1 / 13,
  pyramidLevels: 3,
  kltRadius: 4,
  minInliers: 20,
  limitedInliers: 8,
  assumedSigmaPx: 0.5,
  maxRelStd: 0.02,
  limitedMapFactor: 2.5,
  reprojPx: 2,
  minParallaxDeg: 3,
  maxLandmarks: 1200,
  maxKeyframes: 60,
  markerWeight: 10,
  minMarkerSidePx: 14,
  maxMarkerRmsPx: 1.5,
  markerGapMs: 400,
  conflictGateM: 0.15,
  conflictGatePerM: 0.15,
  conflictGateDeg: 6,
  conflictGateDegPerM: 3,
  correction: 'smooth',
  smoothMs: 400,
  holdMs: 300,
  maxPredictMs: 250,
  relocEvery: 2,
  seed: 1,
};

export interface MarkerInput {
  id: number;
  corners: Px[];
  /** Corners are already sub-pixel (refined on a higher-resolution image). */
  refined?: boolean;
}

export interface FrameInput {
  /** Monotonic capture time, ms. */
  tMs: number;
  /** Level-0 grey image at the tracking resolution. */
  gray: Gray;
  K: Intrinsics;
  /** Marker detections in this image's pixel coordinates; null = detector not run on this frame. */
  markers: MarkerInput[] | null;
}

export interface DriftEvent {
  tMs: number;
  /** VO camera position vs marker, metres. */
  driftM: number;
  driftDeg: number;
  /** Camera path length while the marker was not seen, metres. */
  pathM: number;
  /** Time the marker was not seen, ms. */
  gapMs: number;
  /** Accepted as a correction, or rejected as a conflict. */
  accepted: boolean;
}

export type TrackerEvent =
  | 'initialized'
  | 'lost'
  | 'relocalized'
  | 'marker-reacquired'
  | 'marker-conflict'
  | 'duplicate-frame'
  | 'frame-gap'
  | 'drifting-map-dropped';

export interface Timings {
  kltMs: number;
  markerMs: number;
  poseMs: number;
  mapMs: number;
  relocMs: number;
  totalMs: number;
}

export interface FrameOutput {
  tMs: number;
  state: TrackingState;
  /** Display pose map ← camera (graphics axes), smoothed through corrections; null when not tracking. */
  pose: Pose | null;
  /** Last pose, frozen, during the hold time after a loss (for the UI only). */
  hold: Pose | null;
  /** Raw estimate cam_from_map (CV axes) used internally and by the bench; null when lost. */
  camFromMap: Rt | null;
  source: PoseSource | null;
  consistency: Consistency;
  markerVisible: boolean;
  /** Path length and time since the marker was last seen (0 while visible). */
  sinceMarker: { pathM: number; ms: number };
  events: TrackerEvent[];
  drift: DriftEvent | null;
  reasons: string[];
  stats: {
    tracks: number;
    mapped: number;
    inliers: number;
    rmsPx: number;
    conditioning: number;
    relStd: number;
    landmarks: number;
    keyframes: number;
    newLandmarks: number;
    ignoredMarkers: number;
  };
  timings: Timings;
  /** Positions of current tracks for the overlay (mapped / unmapped). */
  tracks: { x: number; y: number; mapped: boolean; inlier: boolean }[];
  markerCorners: Px[] | null;
}

interface Landmark {
  id: number;
  X: Vec3;
  desc: Uint32Array;
  createdMs: number;
  /** Created while the marker was in view (not subject to drift correction). */
  anchored: boolean;
  lastSeenMs: number;
  /** Pixel of the last inlier observation (tracking resolution), for map evaluation. */
  lastPx: Px;
  seen: number;
  outliers: number;
  /** Loaded from a prior map (frozen: never refined, never evicted). */
  prior?: boolean;
  /**
   * Multi-view ray accumulator: Σ w (I − d dᵀ) and Σ w (I − d dᵀ) C over the
   * observations (camera centre C, unit ray d, w = 1/range²). Its solution is the
   * point closest to all rays, so noise of individual poses averages out
   * instead of being frozen into the landmark at creation.
   */
  A: Float64Array;
  b: Float64Array;
  nObs: number;
}

interface Track {
  id: number;
  x: number;
  y: number;
  lm: Landmark | null;
  birth: { x: number; y: number; T: Rt } | null;
  outlierRun: number;
  /** Original patch for drift-free refinement. */
  tpl: AffineTemplate;
}

interface Keyframe {
  tMs: number;
  T: Rt;
  landmarks: number;
}

/**
 * Read-only copy of a landmark for map building (src/mapping.ts). No image
 * data: position, descriptor, observation statistics and the ray accumulator
 * from which the position covariance follows (Σ ≈ σθ² A⁻¹).
 */
export interface LandmarkSnapshot {
  /** Runtime id, unique within this tracker session only. */
  id: number;
  X: Vec3;
  desc: Uint32Array;
  createdMs: number;
  anchored: boolean;
  prior: boolean;
  lastSeenMs: number;
  lastPx: Px;
  seen: number;
  outliers: number;
  /** Σ w (I − d dᵀ), row-major 3×3, w = 1/range². */
  A: Float64Array;
  nObs: number;
}

export interface KeyframeSnapshot {
  tMs: number;
  camFromMap: Rt;
  /** Landmarks created at this keyframe. */
  created: number;
}

export interface MapSnapshot {
  landmarks: LandmarkSnapshot[];
  keyframes: KeyframeSnapshot[];
  /** Ids rejected since the previous snapshot (outliers, unverifiable drift) — not plain evictions. */
  rejected: number[];
}

/** Landmark loaded from a prior map (e.g. a published revision) for relocalisation. */
export interface PriorLandmark {
  X: Vec3;
  desc: Uint32Array;
}

/** Add one viewing ray (camera centre, bearing through pixel p) to a landmark's accumulator. */
function addRay(lm: Landmark, K: Intrinsics, T: Rt, p: Px): void {
  const C = cameraCenter(T);
  const d = mvec(mT(T.R), bearing(K, p));
  const r2 = Math.max(0.01, vnorm(vsub(lm.X, C)) ** 2);
  const w = 1 / r2;
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const P = (i === j ? 1 : 0) - d[i]! * d[j]!;
      lm.A[i * 3 + j] = lm.A[i * 3 + j]! + w * P;
      lm.b[i] = lm.b[i]! + w * P * C[j]!;
    }
  }
  lm.nObs++;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class VisualTracker {
  readonly cfg: TrackerConfig;
  private prevPyr: Pyramid;
  private curPyr: Pyramid;
  private hasPrev = false;
  private tracks: Track[] = [];
  private landmarks = new Map<number, Landmark>();
  private keyframes: Keyframe[] = [];
  private nextId = 1;
  private state: TrackingState = 'initializing';
  private lastT: Rt | null = null;
  private prevT: Rt | null = null;
  private lastTMs = -Infinity;
  private prevTMs = -Infinity;
  private lastGoodMs = -Infinity;
  private lastPose: Pose | null = null;
  private lostFrames = 0;
  private lastMarkerMs = -Infinity;
  private pathSinceMarker = 0;
  private offset: { T0: Rt; startMs: number } | null = null;
  private lastOut: FrameOutput | null = null;
  private trainCache: { desc: Uint32Array; ids: number[] } | null = null;
  private rejected: number[] = [];
  private readonly rng: () => number;

  constructor(cfg: Partial<TrackerConfig> = {}) {
    this.cfg = { ...DEFAULT_CONFIG, ...cfg };
    this.prevPyr = new Pyramid(this.cfg.pyramidLevels);
    this.curPyr = new Pyramid(this.cfg.pyramidLevels);
    this.rng = mulberry32(this.cfg.seed);
  }

  get trackingState(): TrackingState {
    return this.state;
  }

  /** Forget everything (new session epoch). */
  reset(): void {
    this.hasPrev = false;
    this.tracks = [];
    this.landmarks.clear();
    this.keyframes = [];
    this.state = 'initializing';
    this.lastT = this.prevT = null;
    this.lastTMs = this.prevTMs = this.lastGoodMs = this.lastMarkerMs = -Infinity;
    this.lastPose = null;
    this.lostFrames = 0;
    this.pathSinceMarker = 0;
    this.offset = null;
    this.lastOut = null;
    this.trainCache = null;
    this.rejected = [];
  }

  /**
   * Copy of the current map for the map builder. Drains the list of rejected
   * ids, so call it from one consumer only.
   */
  mapSnapshot(): MapSnapshot {
    const landmarks = [...this.landmarks.values()].map((l) => ({
      id: l.id,
      X: [...l.X] as Vec3,
      desc: l.desc.slice(),
      createdMs: l.createdMs,
      anchored: l.anchored,
      prior: !!l.prior,
      lastSeenMs: l.lastSeenMs,
      lastPx: { ...l.lastPx },
      seen: l.seen,
      outliers: l.outliers,
      A: l.A.slice(),
      nObs: l.nObs,
    }));
    const keyframes = this.keyframes.map((k) => ({ tMs: k.tMs, camFromMap: rtCopy(k.T), created: k.landmarks }));
    const rejected = this.rejected;
    this.rejected = [];
    return { landmarks, keyframes, rejected };
  }

  /**
   * Start a session from a prior map instead of the marker: the landmarks are
   * frozen, and the tracker relocalises against them by descriptors from the
   * first frame. The marker, when it comes into view, is still checked against
   * the map (conflict gate) like in an ordinary session.
   */
  loadPriorMap(points: readonly PriorLandmark[]): void {
    this.reset();
    for (const p of points) {
      const id = this.nextId++;
      this.landmarks.set(id, {
        id,
        X: [...p.X] as Vec3,
        desc: p.desc.slice(),
        createdMs: -Infinity,
        anchored: true,
        prior: true,
        lastSeenMs: -Infinity,
        lastPx: { x: NaN, y: NaN },
        seen: 0,
        outliers: 0,
        A: new Float64Array(9),
        b: new Float64Array(3),
        nObs: 0,
      });
    }
    if (this.landmarks.size) this.state = 'lost';
  }

  /** Landmarks for visualisation / export (map frame, metres). */
  landmarkPoints(): { X: Vec3; anchored: boolean }[] {
    return [...this.landmarks.values()].map((l) => ({ X: l.X, anchored: l.anchored }));
  }

  process(f: FrameInput): FrameOutput {
    const c = this.cfg;
    const t0 = performance.now();
    if (f.tMs <= this.lastTMs && this.lastOut) {
      return { ...this.lastOut, events: ['duplicate-frame'] };
    }
    const timings: Timings = { kltMs: 0, markerMs: 0, poseMs: 0, mapMs: 0, relocMs: 0, totalMs: 0 };
    const events: TrackerEvent[] = [];
    const reasons: string[] = [];
    const K = f.K;
    const dtMs = f.tMs - this.lastTMs;
    const gap = Number.isFinite(dtMs) && dtMs > c.maxPredictMs;
    if (gap && this.state !== 'initializing') events.push('frame-gap');

    this.curPyr.build(f.gray);
    const level0 = this.curPyr.levels[0]!;

    // 1. Marker.
    let tm = performance.now();
    let mk: MarkerPose | null = null;
    let ignoredMarkers = 0;
    let markerCornersOut: Px[] | null = null;
    for (const m of f.markers ?? []) {
      if (m.id !== c.markerId) {
        ignoredMarkers++;
        continue;
      }
      const corners = m.refined ? m.corners : refineMarkerCorners(level0, m.corners);
      if (!corners) {
        reasons.push('marker-edges-not-found');
        continue;
      }
      const p = markerPose(K, corners, c.markerSizeM);
      if (!p) continue;
      if (p.sidePx < c.minMarkerSidePx) {
        reasons.push('marker-too-small');
        continue;
      }
      if (p.rmsPx > c.maxMarkerRmsPx) {
        reasons.push('marker-reprojection');
        continue;
      }
      if (!mk || p.sidePx > mk.sidePx) mk = p;
    }
    if (mk) markerCornersOut = mk.corrs.map((x) => x.p);
    timings.markerMs = performance.now() - tm;

    // Not initialised: wait for the marker.
    if (this.state === 'initializing') {
      if (!mk) {
        reasons.push('waiting-for-marker');
        return this.finish(f, t0, timings, { state: 'initializing', T: null, source: null, consistency: 'unverified', events, reasons, mk: null, markerCornersOut, ignoredMarkers, refine: null, newLandmarks: 0 });
      }
      events.push('initialized');
      this.lastMarkerMs = f.tMs;
      this.spawnTracks(level0, mk.T);
      return this.finish(f, t0, timings, { state: 'tracking', T: mk.T, source: 'marker', consistency: 'unverified', events, reasons, mk, markerCornersOut, ignoredMarkers, refine: mk.refine, newLandmarks: 0 });
    }

    // 2. KLT.
    tm = performance.now();
    let pred: Rt | null = this.lastT;
    if (this.lastT && this.prevT && !gap && Number.isFinite(this.prevTMs) && this.lastTMs > this.prevTMs) {
      const alpha = Math.min(2, dtMs / (this.lastTMs - this.prevTMs));
      pred = rtExtrapolate(this.prevT, this.lastT, alpha);
    }
    if (this.hasPrev && this.tracks.length) {
      const guesses = this.tracks.map((t) => {
        if (!t.lm || !pred) return null;
        const q = project(K, pred, t.lm.X);
        return q && inImage(K, q, 2) ? q : null;
      });
      const res = trackPoints(this.prevPyr.levels, this.curPyr.levels, this.tracks, guesses, { radius: c.kltRadius });
      const kept: Track[] = [];
      this.tracks.forEach((t, i) => {
        const r = res[i]!;
        if (!r.ok || !inImage(K, r, 3)) return;
        const al = t.tpl.align(level0, r.x, r.y);
        if (al) {
          t.x = al.x;
          t.y = al.y;
        } else {
          // The patch changed too much (scale, occlusion edge): restart the template here.
          t.x = r.x;
          t.y = r.y;
          t.tpl = new AffineTemplate(level0, r.x, r.y);
          if (!t.tpl.ok) return;
        }
        kept.push(t);
      });
      this.tracks = kept;
    }
    timings.kltMs = performance.now() - tm;

    // 3. VO pose from mapped tracks.
    tm = performance.now();
    const mapped = this.tracks.filter((t) => t.lm);
    const corrs: Corr[] = mapped.map((t) => ({ X: t.lm!.X, p: { x: t.x, y: t.y } }));
    let vo: RefineResult | null = null;
    if (corrs.length >= c.limitedInliers && (pred || this.lastT)) {
      vo = refinePose(K, corrs, pred ?? this.lastT!, { inlierPx: c.reprojPx, huberPx: c.reprojPx });
      if (vo.nInliers < c.minInliers && corrs.length >= c.minInliers) {
        const rs = ransacPnP(K, corrs, { thresholdPx: c.reprojPx * 1.5, minInliers: c.limitedInliers, rng: this.rng });
        if (rs && rs.nInliers > vo.nInliers) vo = refinePose(K, corrs, rs.T, { inlierPx: c.reprojPx, huberPx: c.reprojPx });
      }
    }
    const voGood = !!vo && vo.nInliers >= c.minInliers && vo.relStd1px * c.assumedSigmaPx <= c.maxRelStd;
    const voLimited = !!vo && vo.nInliers >= c.limitedInliers;
    if (vo && !voGood) reasons.push(vo.nInliers < c.minInliers ? 'few-inliers' : 'ill-conditioned');
    if (!vo && mapped.length < c.limitedInliers) reasons.push(this.landmarks.size ? 'map-out-of-view' : 'no-map');

    // 4. Fusion / state.
    let T: Rt | null = null;
    let source: PoseSource | null = null;
    let consistency: Consistency = 'unverified';
    let state: TrackingState = 'lost';
    let refine: RefineResult | null = vo;
    let drift: DriftEvent | null = null;
    const reacquire = !!mk && f.tMs - this.lastMarkerMs > c.markerGapMs;
    if (mk) {
      if (vo && voLimited) {
        const d = rtDistance(vo.T, mk.T);
        const path = this.pathSinceMarker;
        const gateM = c.conflictGateM + c.conflictGatePerM * path;
        const gateDeg = c.conflictGateDeg + c.conflictGateDegPerM * path;
        const within = d.dt <= gateM && (d.dr * 180) / Math.PI <= gateDeg;
        if (within || !voGood) {
          // On reacquisition the landmarks made while the marker was away carry the drift being
          // measured: fusing them would pull the "corrected" pose back toward the drifted map, the
          // landmarks would then be corrected to a wrong pose and every later marker frame would
          // read as a conflict. Fuse only landmarks that do not drift (made with the marker in view,
          // or before it was lost); with none left, the marker pose is the correction target.
          const steady = (i: number) => !reacquire || mapped[i]!.lm!.anchored || mapped[i]!.lm!.createdMs <= this.lastMarkerMs;
          const inl = corrs.filter((_, i) => vo!.inliers[i] && steady(i));
          const fused = inl.length >= c.limitedInliers || !reacquire ? refinePose(K, [...inl, ...markerCorrs(mk.corrs.map((x) => x.p), c.markerSizeM, c.markerWeight)], mk.T, { inlierPx: c.reprojPx * 1.5, huberPx: c.reprojPx }) : mk.refine;
          T = fused.T;
          refine = fused;
          source = within ? 'marker+map' : 'marker';
          consistency = within ? 'consistent' : 'unverified';
          state = 'tracking';
          if (reacquire) {
            drift = { tMs: f.tMs, driftM: d.dt, driftDeg: (d.dr * 180) / Math.PI, pathM: path, gapMs: f.tMs - this.lastMarkerMs, accepted: true };
            events.push('marker-reacquired');
            this.correctDriftingLandmarks(vo.T, T, f.tMs);
            this.startSmoothing(vo.T, T, f.tMs);
          }
          this.lastMarkerMs = f.tMs;
        } else {
          // A confident map disagrees with the marker: moved marker, a second copy, or real drift
          // beyond the gate. Report, do not correct (ADR: no automatic trust from marker identity).
          T = vo.T;
          source = 'map';
          consistency = 'conflict';
          state = 'tracking';
          events.push('marker-conflict');
          drift = { tMs: f.tMs, driftM: d.dt, driftDeg: (d.dr * 180) / Math.PI, pathM: path, gapMs: f.tMs - this.lastMarkerMs, accepted: false };
          reasons.push('marker-disagrees-with-map');
        }
      } else {
        // No usable map pose: the marker is the fallback.
        T = mk.T;
        refine = mk.refine;
        source = 'marker';
        state = 'tracking';
        if (this.state === 'lost' || this.state === 'limited') events.push('relocalized');
        if (reacquire) {
          // Drift cannot be measured without a VO pose; landmarks made since the marker
          // was lost are unverifiable: drop them instead of keeping a possibly bent map.
          const n = this.dropDriftingLandmarks();
          if (n) events.push('drifting-map-dropped');
          events.push('marker-reacquired');
        }
        this.lastMarkerMs = f.tMs;
      }
    } else if (vo && voGood) {
      T = vo.T;
      source = 'map';
      state = 'tracking';
    } else if (vo && voLimited) {
      T = vo.T;
      source = 'map';
      state = 'limited';
    }
    timings.poseMs = performance.now() - tm;

    // 6. Relocalisation by descriptors.
    if (!T) {
      this.lostFrames++;
      if (this.landmarks.size >= c.minInliers && this.lostFrames % c.relocEvery === 1) {
        tm = performance.now();
        const r = this.relocalize(level0, K, f.tMs);
        timings.relocMs = performance.now() - tm;
        if (r) {
          T = r.T;
          refine = r;
          source = 'relocalization';
          state = r.relStd1px * c.assumedSigmaPx <= c.maxRelStd ? 'tracking' : 'limited';
          events.push('relocalized');
        } else reasons.push('relocalization-failed');
      }
    }

    if (T) {
      this.lostFrames = 0;
      if (this.lastT && !gap) this.pathSinceMarker += vnorm(vsub(cameraCenter(T), cameraCenter(this.lastT)));
      if (source === 'marker' || source === 'marker+map') this.pathSinceMarker = 0;
    } else if (this.state !== 'lost') events.push('lost');

    // Outlier bookkeeping for mapped tracks.
    if (T && vo && (source === 'map' || source === 'marker+map')) {
      mapped.forEach((t, i) => {
        const lm = t.lm!;
        if (vo!.inliers[i]) {
          t.outlierRun = 0;
          lm.seen++;
          lm.lastSeenMs = f.tMs;
          lm.lastPx = { x: t.x, y: t.y };
        } else {
          t.outlierRun++;
          lm.outliers++;
          if (t.outlierRun >= 2) t.lm = null;
          if (lm.outliers > 5 && lm.outliers > lm.seen) this.removeLandmark(lm.id);
        }
      });
    }

    // 5. Mapping.
    let newLandmarks = 0;
    // Mapping also continues in a mildly degraded state: stopping it exactly when the old
    // landmarks leave the view (marker exit, turning) starves the tracker of new ones.
    const mappable =
      state === 'tracking' ||
      (state === 'limited' && !!refine && refine.nInliers >= c.limitedInliers + 2 && refine.relStd1px * c.assumedSigmaPx <= c.maxRelStd * c.limitedMapFactor);
    if (T && mappable) {
      tm = performance.now();
      // With the marker in view, map from the marker-only pose: its errors are independent
      // frame to frame and average out in the landmarks. Mapping from the fused pose would
      // feed the map's own error back into it and random-walk along the direction the small
      // marker constrains weakly (≈ cm and ≈ 1° in the synthetic runs).
      let mapT = T;
      if (mk && consistency !== 'conflict') {
        const d = rtDistance(mk.T, T);
        if (d.dt < 0.05 && d.dr < (2 * Math.PI) / 180) mapT = mk.T;
      }
      newLandmarks = this.extendMap(level0, K, mapT, f.tMs, !!mk && mapT === mk.T);
      this.spawnTracks(level0, mapT);
      timings.mapMs = performance.now() - tm;
    } else if (!T) {
      // Lost: the KLT tracks keep following the image; unmapped tracks lose their (unknown) birth pose.
      for (const t of this.tracks) t.birth = null;
    }

    return this.finish(f, t0, timings, { state: T ? state : 'lost', T, source, consistency, events, reasons, mk, markerCornersOut, ignoredMarkers, refine, newLandmarks, drift });
  }

  // ------------------------------------------------------------------ internals

  private finish(
    f: FrameInput,
    t0: number,
    timings: Timings,
    r: {
      state: TrackingState;
      T: Rt | null;
      source: PoseSource | null;
      consistency: Consistency;
      events: TrackerEvent[];
      reasons: string[];
      mk: MarkerPose | null;
      markerCornersOut: Px[] | null;
      ignoredMarkers: number;
      refine: RefineResult | null;
      newLandmarks: number;
      drift?: DriftEvent | null;
    },
  ): FrameOutput {
    const c = this.cfg;
    if (r.T) {
      if (this.lastT && f.tMs - this.lastTMs <= c.maxPredictMs) {
        this.prevT = this.lastT;
        this.prevTMs = this.lastTMs;
      } else {
        this.prevT = null;
        this.prevTMs = -Infinity;
      }
      this.lastT = rtCopy(r.T);
      this.lastGoodMs = f.tMs;
    } else {
      this.prevT = null;
      this.prevTMs = -Infinity;
    }
    this.lastTMs = f.tMs;
    this.state = r.state;
    this.prevPyr.swap(this.curPyr);
    this.hasPrev = true;

    let pose: Pose | null = null;
    if (r.T) {
      let shown = r.T;
      if (this.offset) {
        const s = c.correction === 'reset' ? 1 : Math.min(1, (f.tMs - this.offset.startMs) / c.smoothMs);
        if (s >= 1) this.offset = null;
        else shown = rtCompose(r.T, rtInterpolate(this.offset.T0, rtIdentity(), s));
      }
      pose = mapFromCameraGL(shown);
      this.lastPose = pose;
    }
    const hold = !r.T && this.lastPose && f.tMs - this.lastGoodMs <= c.holdMs ? this.lastPose : null;
    const isInlier = (t: Track) => {
      if (!r.T || !t.lm) return false;
      const q = project(f.K, r.T, t.lm.X);
      return !!q && Math.hypot(q.x - t.x, q.y - t.y) <= c.reprojPx;
    };
    timings.totalMs = performance.now() - t0;
    const out: FrameOutput = {
      tMs: f.tMs,
      state: r.state,
      pose,
      hold,
      camFromMap: r.T ? rtCopy(r.T) : null,
      source: r.source,
      consistency: r.consistency,
      markerVisible: !!r.mk,
      sinceMarker: { pathM: this.pathSinceMarker, ms: Number.isFinite(this.lastMarkerMs) ? f.tMs - this.lastMarkerMs : 0 },
      events: r.events,
      drift: r.drift ?? null,
      reasons: r.reasons,
      stats: {
        tracks: this.tracks.length,
        mapped: this.tracks.filter((t) => t.lm).length,
        inliers: r.refine?.nInliers ?? 0,
        rmsPx: r.refine?.rmsPx ?? NaN,
        conditioning: r.refine?.conditioning ?? 0,
        relStd: (r.refine?.relStd1px ?? Infinity) * c.assumedSigmaPx,
        landmarks: this.landmarks.size,
        keyframes: this.keyframes.length,
        newLandmarks: r.newLandmarks,
        ignoredMarkers: r.ignoredMarkers,
      },
      timings,
      tracks: this.tracks.map((t) => ({ x: t.x, y: t.y, mapped: !!t.lm, inlier: isInlier(t) })),
      markerCorners: r.markerCornersOut,
    };
    this.lastOut = out;
    return out;
  }

  private spawnTracks(g: Gray, T: Rt): void {
    const c = this.cfg;
    if (this.tracks.length >= c.maxTracks) return;
    const cell = Math.max(12, Math.round(g.w * c.cellFrac));
    const occ = occupancy(g.w, g.h, cell, this.tracks);
    const { cols, rows } = gridSize(g.w, g.h, cell);
    if (occ.reduce((a, b) => a + b, 0) >= cols * rows) return;
    const corners = detectCorners(g, { cell, occupied: occ, border: 10, max: c.maxTracks - this.tracks.length });
    for (const p of corners) {
      const tpl = new AffineTemplate(g, p.x, p.y);
      if (tpl.ok) this.tracks.push({ id: this.nextId++, x: p.x, y: p.y, lm: null, birth: { x: p.x, y: p.y, T: rtCopy(T) }, outlierRun: 0, tpl });
    }
  }

  private blurred: Gray | null = null;
  private blurredFor = -1;
  private blurredImage(g: Gray, tMs: number): Gray {
    if (!this.blurred || this.blurredFor !== tMs) {
      this.blurred = blur121(g, 2, this.blurred ?? undefined);
      this.blurredFor = tMs;
    }
    return this.blurred;
  }

  /** Triangulate unmapped tracks with enough parallax; returns the number of new landmarks. */
  private extendMap(g: Gray, K: Intrinsics, T: Rt, tMs: number, markerVisible: boolean): number {
    const c = this.cfg;
    let created = 0;
    for (const t of this.tracks) {
      if (t.lm) {
        this.refineLandmark(K, t, T, markerVisible);
        continue;
      }
      if (!t.birth) continue;
      const p = { x: t.x, y: t.y };
      const par = rayParallaxDeg(K, t.birth.T, t.birth, T, p);
      if (par < c.minParallaxDeg) continue;
      const tri = triangulate(K, t.birth.T, t.birth, T, p);
      // Not triangulable well (e.g. moving object, bad track): forget the birth, re-born now.
      if (!tri || tri.reprojPx > 2 * c.reprojPx || tri.depth > 20 || tri.parallaxDeg < c.minParallaxDeg * 0.8) {
        t.birth = { x: t.x, y: t.y, T: rtCopy(T) };
        continue;
      }
      if (!canDescribe(g, t.x, t.y)) continue;
      const lm: Landmark = {
        id: this.nextId++,
        X: tri.X,
        desc: describe(this.blurredImage(g, tMs), t.x, t.y),
        createdMs: tMs,
        anchored: markerVisible,
        lastSeenMs: tMs,
        lastPx: p,
        seen: 1,
        outliers: 0,
        A: new Float64Array(9),
        b: new Float64Array(3),
        nObs: 0,
      };
      addRay(lm, K, t.birth.T, t.birth);
      addRay(lm, K, T, p);
      this.landmarks.set(lm.id, lm);
      t.lm = lm;
      created++;
    }
    if (created) {
      this.trainCache = null;
      this.keyframes.push({ tMs, T: rtCopy(T), landmarks: created });
      if (this.keyframes.length > c.maxKeyframes) this.keyframes.shift();
      this.evictLandmarks();
    }
    return created;
  }

  /**
   * Add the current observation to the landmark's ray accumulator and update
   * its position. Landmarks made with the marker in view are only updated
   * while the marker is in view, so drifting poses never bend the metric part
   * of the map.
   */
  private refineLandmark(K: Intrinsics, t: Track, T: Rt, markerVisible: boolean): void {
    const lm = t.lm!;
    if (lm.prior || (lm.anchored && !markerVisible)) return;
    const q = project(K, T, lm.X);
    if (!q || Math.hypot(q.x - t.x, q.y - t.y) > this.cfg.reprojPx) return;
    addRay(lm, K, T, t);
    if (lm.nObs < 3) return;
    // Solve only when the rays span enough angle (smallest eigenvalue of the normalised accumulator).
    const e = symEigen(lm.A, 3).values[0]!;
    let wsum = 0;
    for (let i = 0; i < 3; i++) wsum += lm.A[i * 4]!;
    const s = Math.sin((this.cfg.minParallaxDeg * Math.PI) / 180);
    if (e / (wsum / 2) < (s * s) / 4) return;
    const X = solveSPD(lm.A, lm.b, 3);
    if (X && X.every(Number.isFinite)) lm.X = [X[0]!, X[1]!, X[2]!];
  }

  private evictLandmarks(): void {
    const c = this.cfg;
    if (this.landmarks.size <= c.maxLandmarks) return;
    const inUse = new Set(this.tracks.filter((t) => t.lm).map((t) => t.lm!.id));
    const cand = [...this.landmarks.values()].filter((l) => !inUse.has(l.id) && !l.prior).sort((a, b) => a.lastSeenMs - b.lastSeenMs || a.seen - b.seen);
    for (const l of cand) {
      if (this.landmarks.size <= c.maxLandmarks) break;
      this.landmarks.delete(l.id);
    }
    this.trainCache = null;
  }

  private removeLandmark(id: number): void {
    if (this.landmarks.delete(id)) this.rejected.push(id);
    for (const t of this.tracks) if (t.lm?.id === id) t.lm = null;
    this.trainCache = null;
  }

  /**
   * Spread the observed correction over the landmarks created since the marker
   * was last seen, linearly in creation time (drift grows with time/path).
   */
  private correctDriftingLandmarks(voT: Rt, trueT: Rt, tMs: number): void {
    // X_true = inv(T_true) · T_vo · X_drift
    const full = rtCompose(rtInverse(trueT), voT);
    const t0 = this.lastMarkerMs;
    const span = Math.max(1, tMs - t0);
    for (const l of this.landmarks.values()) {
      if (l.anchored || l.createdMs <= t0) continue;
      const s = Math.min(1, Math.max(0, (l.createdMs - t0) / span));
      l.X = rtApply(rtInterpolate(rtIdentity(), full, s), l.X);
      l.anchored = true;
      // Old rays were measured with drifting poses: start the accumulator again.
      l.A.fill(0);
      l.b.fill(0);
      l.nObs = 0;
    }
    this.trainCache = null;
  }

  private dropDriftingLandmarks(): number {
    let n = 0;
    for (const l of [...this.landmarks.values()]) {
      if (l.anchored || l.createdMs <= this.lastMarkerMs) continue;
      this.removeLandmark(l.id);
      n++;
    }
    return n;
  }

  private startSmoothing(voT: Rt, T: Rt, tMs: number): void {
    if (this.cfg.correction === 'reset') return;
    // shown = T ∘ Off(s), Off(0) = inv(T) ∘ voT → shown(0) = voT; Off(1) = I.
    this.offset = { T0: rtCompose(rtInverse(T), voT), startMs: tMs };
  }

  private relocalize(g: Gray, K: Intrinsics, tMs: number): RefineResult | null {
    const c = this.cfg;
    if (!this.trainCache) {
      const ls = [...this.landmarks.values()];
      const desc = new Uint32Array(ls.length * DESC_WORDS);
      ls.forEach((l, i) => desc.set(l.desc, i * DESC_WORDS));
      this.trainCache = { desc, ids: ls.map((l) => l.id) };
    }
    const cell = Math.max(10, Math.round(g.w / 20));
    const scores = shiTomasi(g, 2);
    const corners = detectCorners(g, { cell, border: 18, max: 300 }, scores).filter((p) => canDescribe(g, p.x, p.y));
    if (corners.length < c.minInliers) return null;
    const bl = this.blurredImage(g, tMs);
    const q = new Uint32Array(corners.length * DESC_WORDS);
    const tmp = new Uint32Array(DESC_WORDS);
    corners.forEach((p, i) => q.set(describe(bl, p.x, p.y, tmp), i * DESC_WORDS));
    const matches = matchDescriptors(q, this.trainCache.desc, 70, 0.85);
    if (matches.length < c.minInliers) return null;
    const corrs: Corr[] = matches.map((m) => ({ X: this.landmarks.get(this.trainCache!.ids[m.t]!)!.X, p: corners[m.q]! }));
    const r = ransacPnP(K, corrs, { thresholdPx: c.reprojPx * 1.5, minInliers: c.minInliers, rng: this.rng, maxIterations: 400 });
    if (!r) return null;
    // Rebuild tracks: inlier matches become mapped tracks.
    this.tracks = [];
    matches.forEach((m, i) => {
      if (!r.inliers[i]) return;
      const p = corners[m.q]!;
      const tpl = new AffineTemplate(g, p.x, p.y);
      if (tpl.ok) this.tracks.push({ id: this.nextId++, x: p.x, y: p.y, lm: this.landmarks.get(this.trainCache!.ids[m.t]!)!, birth: null, outlierRun: 0, tpl });
    });
    return r;
  }
}
