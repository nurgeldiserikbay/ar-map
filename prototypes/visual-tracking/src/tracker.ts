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
 * Not full SLAM: no persistent map between sessions. Local BA, a pose graph
 * over keyframes and markerless loop closure (`tryLoop`) correct drift inside
 * one session (docs/p0-07-visual-tracking.md).
 */
import { type Intrinsics, type Px, bearing, inImage, project } from './camera.ts';
import { AFFINE_REACH, DESC_REACH, DESC_WORDS, canDescribe, canDescribeAffine, describe, describeAffine, hamming, matchDescriptors } from './descriptor.ts';
import { planeAffine, planeFrame, surfaceNormal, type PlaneFrame } from './plane-desc.ts';
import { cornerMinScore, occupancy, gridSize } from './features.ts';
import {
  cameraCenter,
  logSO3,
  mT,
  vunit,
  mmul,
  expSO3,
  orthonormalize,
  mvec,
  vscale,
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
  type Mat3,
  type Pose,
  type Rt,
  type Vec3,
} from './geometry.ts';
import { Pyramid, TileBlur, blur121, resize, type Gray } from './image.ts';
import { markerCorrs, markerPose, refineMarkerCorners, type MarkerPose } from './marker.ts';
import { alternativePose, meanRange, ransacPnP, type Corr, type RefineResult } from './pnp.ts';
import { tsVision, type PatchTemplate, type VisionKernels } from './vision.ts';
import { AccelScale, type ScaleEstimate } from './accel-scale.ts';
import { rayParallaxDeg, triangulate } from './triangulate.ts';
import { localBundleAdjust, type BaPlanePrior, type BaRotationPrior } from './ba.ts';
import type { BaSolve } from './ba-wasm.ts';
import { GRAVITY, GravityEstimator, ImuBuffer, TimeOffsetEstimator, cameraFromDevice, rotateCamByGyro, type ImuSample } from './imu.ts';
import { InertialFilter, type VioConfig } from './vio.ts';
import { correctChain } from './posegraph.ts';

/** Map points found where a pose puts them: the refined pose, and per point its corner (q) and place in the map (t). */
interface MapLookup {
  r: RefineResult;
  corrs: Corr[];
  pairs: { q: number; t: number }[];
}

export type TrackingState = 'initializing' | 'tracking' | 'limited' | 'lost';
/** 'inertial': carried by the IMU through a short visual outage (state `limited`, never mapped). */
export type PoseSource = 'marker' | 'marker+map' | 'map' | 'relocalization' | 'inertial';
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
  /** Image scales searched by global relocalisation in a session (1 = as is; 0.67 enlarges, 1.5 shrinks). */
  relocScales: number[];
  /**
   * Scales searched while finding a loaded prior map before the first pose of
   * the session: the second visit may stand 1–2 m from where the map was made,
   * and BRIEF does not survive a 1.5× change of distance (bench/print-run.ts).
   */
  priorRelocScales: number[];
  /**
   * First pose in a loaded map: `priorHypInliers` agreeing matches only propose a pose (light, shadows and moved
   * things spoil most descriptors), then the whole map is looked up where that pose puts it and
   * `priorMinPoints` of its points must be there (findInPriorMap). A second pose that explains the
   * same points must have `priorWinRatio` times fewer of them.
   */
  priorHypInliers: number;
  priorMinPoints: number;
  priorWinRatio: number;
  limitedInliers: number;
  /** Assumed image noise of tracked points, px (uncalibrated). */
  assumedSigmaPx: number;
  /** Max predicted relative pose std (rad or fraction of depth, see pnp.ts relStd1px) for `tracking`. */
  maxRelStd: number;
  /** Mapping continues in `limited` while the predicted std is within this factor of maxRelStd. */
  limitedMapFactor: number;
  /** Map inliers needed to skip the marker detector on a frame (see detectorSkippable). */
  detectSkipMinInliers: number;
  /** Inlier reprojection threshold, pixels (at the tracking resolution). */
  reprojPx: number;
  /**
   * An observation within this angle of a landmark's projection, radians, still refines its position
   * (never narrower than reprojPx). Wider than the inlier threshold on purpose: a landmark made at 3°
   * of parallax may be off by more than that a few frames later, and then exactly the observations
   * that would correct it were refused, so the error stayed in the map. An angle, because the same
   * error of a landmark is more pixels at a longer focal length: 3 px on the 320×240 bench, 4 px at
   * 320×426 and 6 px at 480×640 from a phone. Wrong tracks do not get far with it: a track that is a
   * pose outlier (reprojPx) twice in a row loses its landmark.
   */
  refineGateRad: number;
  /**
   * Images darker than this on average (grey levels) get a lower corner threshold (features.ts
   * cornerMinScore): the map is made and found again in a dim room too. 0 = the same threshold always.
   */
  cornerRefLuma: number;
  /**
   * The same for new tracks. Lower than `cornerRefLuma`: a map made in good light needs its own
   * corners found again, while tracking does well on the strong ones until it is really dark.
   */
  spawnRefLuma: number;
  /** Rotation-compensated ray angle needed to triangulate, degrees. */
  minParallaxDeg: number;
  /**
   * With fewer mapped tracks than this the map is running out: a slow turn to an unmapped wall moves
   * the camera too little for 3° of ray angle, and once the pose is lost no relocalisation finds a wall
   * that was never mapped. With the gyroscope holding the rotation, new points are then made from
   * starvingParallaxDeg. The native tracker has the same rule at 20 tracks and 2.5° (core/src/vo.cpp,
   * kStarvingTracks); a portrait phone frame is narrower and runs out sooner. 0 = off.
   */
  starvingTracks: number;
  starvingParallaxDeg: number;
  /** New landmarks farther than this from the camera are not created (bad depth from a short baseline). */
  maxTriDepthM: number;
  /**
   * Far scene (outdoors, halls): when the median depth of the tracked map
   * points exceeds `farSceneDepthM`, mapping switches to the far values below.
   * Walking towards points 5–40 m away gives little ray angle, and the pose's
   * relative std (a fraction of depth) is larger, so the room thresholds stop
   * mapping and the tracks die out. Hysteresis: back to room values below 0.7×.
   */
  farSceneDepthM: number;
  /** In a far scene, a new point at least this far away may be made with farMinParallaxDeg. */
  farPointDepthM: number;
  farMinParallaxDeg: number;
  farMaxTriDepthM: number;
  farLimitedMapFactor: number;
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
  /**
   * After a marker reacquisition, for this long (ms), landmarks that the correction moved but
   * that disagree with the marker when they come into view (the correction is spread over the
   * walk by keyframe or time and misses walls first seen early and seen again at the return)
   * are moved once more, by the current map ↔ marker difference. 0 = off.
   */
  postReacqMs: number;
  /** ... only when that difference exceeds this, m (well above the marker pose noise). */
  postReacqGateM: number;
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
  /** Use IMU samples given to addImu() (prediction, outage bridging, guided re-acquisition). */
  imu: boolean;
  /** screen.orientation.angle at start (camera ← device axes). */
  screenAngleDeg: number;
  /** Known IMU − camera clock offset, ms (device profile); null = estimate it from the gyroscope first. */
  imuOffsetPriorMs: number | null;
  /** Publish an inertial pose for at most this long after the last visual fix, ms (0 = never). */
  bridgeMs: number;
  /** … and only while the filter's 1σ position uncertainty is below this, m. */
  bridgeMaxSigmaM: number;
  /** Guided re-acquisition: search radius around the predicted landmark projection, px. */
  guidedRadiusPx: number;
  /**
   * Plane-rectified descriptors (src/plane-desc.ts) for landmarks on a locally flat surface,
   * used by guided matching (loop closure, re-acquisition): re-finding points from another
   * side or angle.
   */
  planeDescriptors: boolean;
  vio: Partial<VioConfig>;
  /** Loop closure against older parts of the map (no marker needed). */
  loopClosure: boolean;
  /** Try loop detection every N frames while posed from the map without the marker (tracking or limited). */
  loopEvery: number;
  /** Landmarks must be at least this old (ms) to be a loop candidate; candidates within this radius (m) of the camera. */
  loopMinAgeMs: number;
  loopRadiusM: number;
  loopMinInliers: number;
  /** Cap of the guided search radius around each predicted landmark pixel (tracking resolution). */
  loopSearchPx: number;
  /** No new loop attempt for this long after a closed loop (the same place would only re-fit noise). */
  loopCooldownMs: number;
  /** The loop pose may be this much less certain than a `tracking` pose (maxRelStd × factor). */
  loopRelStdFactor: number;
  /** Plausibility gate on the correction: base + per metre of path since the matched keyframe (m, deg). */
  loopGateM: number;
  loopGatePerM: number;
  loopGateDeg: number;
  loopGateDegPerM: number;
  /** Consecutive agreeing detections needed (false-positive protection) and their agreement (m, deg). */
  loopConfirm: number;
  loopAgreeM: number;
  loopAgreeDeg: number;
  /** Corrections smaller than this are not applied (the map already agrees), m. */
  loopMinCorrectionM: number;
  /**
   * Corrections smaller than this many predicted position σ of the loop pose
   * itself (relStd × σpx × mean depth of the matched points) are not applied:
   * a far-away loop pose is noisier than the drift it would fix (synthetic
   * room-scan: a 4.6 cm "correction" at σ 16 cm made the true error 1.3 → 5.4 cm).
   */
  loopMinCorrectionSigma: number;
  /**
   * Gyroscope attitude check: the camera rotation integrated from the gyroscope
   * since the last reference (marker / loop) is fused with the visual rotation,
   * weighted by their uncertainties, and the difference is spread over the
   * keyframe chain (pose graph). Stops the slow rotation drift of the map that
   * vision alone cannot see. Every N frames; corrections below minDeg are skipped.
   */
  /**
   * Local bundle adjustment (src/ba.ts) over the last `baWindow` BA keyframes, with
   * gyroscope constraints on their relative rotations when the IMU is synced. A BA
   * keyframe is taken after `baMinMoveM` of motion, `baMinTurnDeg` of turning (with the gyroscope only) or
   * `baMaxGapMs`; BA runs when one is added and the marker is not in view.
   */
  localBA: boolean;
  baWindow: number;
  baMinMoveM: number;
  baMinTurnDeg: number;
  baMaxGapMs: number;
  /** Use the gyroscope relative rotations in BA. */
  baGyro: boolean;
  /** Reject an adjustment that moves the current pose more than this. */
  baMaxStepM: number;
  baMaxStepDeg: number;
  /**
   * Outdoor mode, set by the app (e.g. a street game, or when GPS anchoring is on): the
   * floor (map y = 0, where the marker lies) holds the metric scale where monocular VO
   * loses it over long walks with far points, and keeps tracking through a turn on the
   * spot. Off indoors: there the established map already holds the scale and the floor
   * prior made rooms worse in the bench (walk-3m 4 → 27 cm max). Not detected
   * automatically: a long hall looks like a street to the depth statistics.
   */
  outdoor: boolean;
  /**
   * Floor prior in BA (outdoor): free points within ±`floorBandM` of y = 0 and at least
   * `floorMinBelowM` under the camera are pulled to y = 0 with 1σ `floorPriorSigmaM`.
   */
  floorPriorSigmaM: number;
  floorBandM: number;
  floorMinBelowM: number;
  /**
   * Floor seeding (outdoor): an unmapped track whose ray goes down to the floor within
   * `floorSeedMaxM` of the camera becomes a landmark at once, at the ray's floor point,
   * without waiting for parallax (0 = off). While the map runs out (a turn at the end of
   * a street) unmapped tracks that cannot be seeded give their slots to new corners on
   * the paving. A seed that is not on the floor stops reprojecting once the camera moves
   * and is dropped as an outlier. (Seeding farther, 10 m, while the map runs out bridged
   * the turn too but made the walk back 2.5× worse.)
   */
  floorSeedMaxM: number;
  /** A weak visual pose confirmed by the inertial prediction counts as tracking (mapping goes on). */
  imuVerify: boolean;
  gyroClosure: boolean;
  gyroClosureEvery: number;
  gyroClosureMinDeg: number;
  /** Visual rotation drift model: 1σ = deg0 + degPerM · path since the reference. */
  voRotDriftDeg0: number;
  voRotDriftDegPerM: number;
  /**
   * Markerless start (issue #318): without the marker in view the map starts from the floor
   * under the camera (gravity from the accelerometer, the floor is y = 0, the camera at an
   * assumed height `floorStartHeightM`); the metric scale is then measured from the
   * accelerometer while the player sweeps the phone (src/accel-scale.ts). Needs the IMU.
   * The marker, when seen first, still starts the map as before.
   */
  markerless: boolean;
  floorStartHeightM: number;
  /** Floor points needed to start (one per KLT track whose ray meets the floor). */
  floorStartMinPoints: number;
  /** Farthest floor point used to start, m (assumed units). */
  floorStartMaxM: number;
  /** The camera's optical axis must point at least this far below the horizon. */
  floorStartMinDownDeg: number;
  /** Ready to place when the scale's 1σ (relative) is at most this. */
  floorReadySigma: number;
  /** Mean grey level below this: too dark to start. */
  floorStartMinLuma: number;
  /** A marker seen in a floor-started map counts for the scale from this side length, px. */
  floorMarkerMinSidePx: number;
  /** Markerless: start from the floor even with the marker in view (it then only measures / checks the scale; device checks). */
  floorOnly: boolean;
  /** A marker seen before ready gives the scale (false: the scale comes from the IMU only, the marker only checks it). */
  floorMarkerScale: boolean;
}

export const DEFAULT_CONFIG: TrackerConfig = {
  markerId: 0,
  markerSizeM: 0.18,
  maxTracks: 160,
  cellFrac: 1 / 13,
  pyramidLevels: 3,
  kltRadius: 4,
  minInliers: 20,
  relocScales: [1],
  priorRelocScales: [0.64, 0.8, 1, 1.25, 1.56],
  priorHypInliers: 8,
  priorMinPoints: 30,
  priorWinRatio: 1.5,
  limitedInliers: 8,
  assumedSigmaPx: 0.5,
  maxRelStd: 0.02,
  limitedMapFactor: 3.5,
  detectSkipMinInliers: 40,
  reprojPx: 2,
  refineGateRad: 0.012,
  cornerRefLuma: 90,
  spawnRefLuma: 60,
  minParallaxDeg: 3,
  starvingTracks: 30,
  starvingParallaxDeg: 2,
  maxTriDepthM: 20,
  farSceneDepthM: 6,
  farPointDepthM: 6,
  farMinParallaxDeg: 1.5,
  farMaxTriDepthM: 60,
  farLimitedMapFactor: 5,
  maxLandmarks: 3000,
  maxKeyframes: 600,
  markerWeight: 10,
  minMarkerSidePx: 14,
  maxMarkerRmsPx: 1.5,
  markerGapMs: 400,
  postReacqMs: 3000,
  postReacqGateM: 0.04,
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
  imu: true,
  screenAngleDeg: 0,
  imuOffsetPriorMs: null,
  bridgeMs: 600,
  bridgeMaxSigmaM: 0.05,
  guidedRadiusPx: 24,
  planeDescriptors: true,
  vio: {},
  loopClosure: true,
  loopEvery: 4,
  loopMinAgeMs: 8000,
  loopRadiusM: 8,
  loopMinInliers: 25,
  loopSearchPx: 40,
  loopCooldownMs: 5000,
  loopRelStdFactor: 2.5,
  loopGateM: 0.1,
  loopGatePerM: 0.08,
  loopGateDeg: 4,
  loopGateDegPerM: 2,
  loopConfirm: 3,
  loopAgreeM: 0.03,
  loopAgreeDeg: 1.5,
  loopMinCorrectionM: 0.01,
  loopMinCorrectionSigma: 0.5,
  // Off: on twin-walls the chain correction fights the landmarks still in view and the
  // translation diverges (see docs). Needs a local bundle adjustment with gyro priors.
  localBA: true,
  baWindow: 8,
  baMinMoveM: 0.1,
  baMinTurnDeg: 5,
  baMaxGapMs: 700,
  baGyro: true,
  baMaxStepM: 0.05,
  baMaxStepDeg: 2,
  outdoor: false,
  floorPriorSigmaM: 0.05,
  floorBandM: 0.3,
  floorMinBelowM: 0.8,
  floorSeedMaxM: 6,
  imuVerify: true,
  gyroClosure: false,
  gyroClosureEvery: 10,
  gyroClosureMinDeg: 0.3,
  voRotDriftDeg0: 0.1,
  voRotDriftDegPerM: 1,
  markerless: false,
  floorStartHeightM: 1.25,
  floorStartMinPoints: 40,
  floorStartMaxM: 3,
  floorStartMinDownDeg: 25,
  floorReadySigma: 0.025,
  floorStartMinLuma: 30,
  floorMarkerMinSidePx: 28,
  floorOnly: false,
  floorMarkerScale: true,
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
  | 'drifting-map-dropped'
  | 'inertial-bridge'
  | 'imu-synced'
  | 'loop-closed'
  | 'loop-rejected'
  | 'gyro-corrected'
  | 'floor-start'
  | 'floor-ready'
  | 'floor-restart';

export interface LoopEvent {
  tMs: number;
  /** Correction applied (or refused), metres / degrees. */
  correctionM: number;
  correctionDeg: number;
  inliers: number;
  /** Path since the matched keyframe, m. */
  pathM: number;
  accepted: boolean;
  /** Why it was refused: 'gate' (implausibly large), 'inconsistent' (detections disagree). */
  reason?: 'gate' | 'inconsistent';
}

/** IMU status per frame (null fields until known). */
export interface ImuStatus {
  samples: number;
  rateHz: number;
  /** IMU − camera clock, ms, and whether the estimate is confident. */
  offsetMs: number | null;
  offsetConfident: boolean;
  gyroBias: Vec3 | null;
  accelBias: Vec3 | null;
  /** Gravity direction in the map frame (unit), from the accelerometer. */
  gravityMap: Vec3 | null;
  /** 'off': no samples; 'syncing': estimating the time offset / gravity; 'running': the filter runs. */
  vio: 'off' | 'syncing' | 'running';
  /** Filter 1σ position uncertainty at this frame, m. */
  sigmaM: number | null;
}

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
  /** Loop closure decided on this frame. */
  loop: LoopEvent | null;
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
  imu: ImuStatus;
  /** Positions of current tracks for the overlay (mapped / unmapped). */
  tracks: { x: number; y: number; mapped: boolean; inlier: boolean }[];
  markerCorners: Px[] | null;
  /** How the map started and whether it is ready for placing things (see StartStatus). */
  start: StartStatus;
}

/**
 * Start of the map. With the marker: 'searching' until it is seen, then 'ready' (metric at
 * once). Markerless (TrackerConfig.markerless): 'searching' for the floor, 'measuring' the
 * scale while the player sweeps the phone, then 'ready'.
 */
export interface StartStatus {
  mode: 'marker' | 'floor';
  phase: 'searching' | 'measuring' | 'ready';
  /** Where the metric scale comes from: the marker, the accelerometer, or still the assumed camera height. */
  scaleSource: 'marker' | 'imu' | 'assumed' | null;
  /** 1σ of the map scale, relative (0 with the marker: its size is given); null while unknown. */
  scaleSigma: number | null;
  /** Scale factor applied to the map so far (metres per assumed unit); 1 with the marker. */
  scaleApplied: number;
  /** What the player should do now; null when nothing is needed. */
  hint: StartHint | null;
  /**
   * Floor start with the marker lying on the floor in view (a check, and before ready the
   * scale): metres per map unit measured by the marker on this frame (1 = the map's scale is
   * right) and the marker centre on the map floor (x, z). Undefined otherwise.
   */
  markerCheck?: { scale: number; x: number; z: number; sidePx: number } | null;
  /**
   * Floor start diagnostics (for reports, not for game logic): the IMU − camera time offset in use
   * (from the gyroscope, else the accelerometer; null while not found) and the last scale
   * estimate's excitation (m/s² RMS) and window count.
   */
  diag?: { offsetMs: number | null; offsetFrom: 'gyro' | 'accel' | null; excitation: number | null; windows: number; scale: number | null };
}

export type StartHint = 'find-marker' | 'point-at-floor' | 'move-sideways' | 'keep-moving' | 'low-texture' | 'too-dark' | 'hold-steady' | 'no-motion-sensors';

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
  /** Keyframe this landmark was created at (pose-graph corrections move it with that keyframe). */
  kf: number;
  /**
   * Multi-view ray accumulator: Σ w (I − d dᵀ) and Σ w (I − d dᵀ) C over the
   * observations (camera centre C, unit ray d, w = 1/range²). Its solution is the
   * point closest to all rays, so noise of individual poses averages out
   * instead of being frozen into the landmark at creation.
   */
  A: Float64Array;
  b: Float64Array;
  nObs: number;
  /**
   * Position error a drift correction may have left (metres, 1σ, isotropic):
   * the correction is spread linearly over time, the true drift is not.
   * Not part of the ray covariance; the map builder adds it.
   */
  driftM?: number;
  /** Surface frame and plane-rectified descriptor (planeDescriptors). */
  plane?: { f: PlaneFrame; desc: Uint32Array };
  /** Camera path without the marker when the point was made, m (its drift exposure). */
  sinceMarkerM?: number;
  /** Ray geometry from before the last corrections (see freezeRays); export only. */
  frozenA?: Float64Array;
  frozenN?: number;
  /** Moved by the drift correction at this marker reacquisition (ms); see postReacqMs. */
  corrAt?: number;
  /** Placed on the floor from one ray (floorSeedMaxM), not triangulated yet. */
  floorSeed?: boolean;
}

interface Track {
  id: number;
  x: number;
  y: number;
  lm: Landmark | null;
  birth: { x: number; y: number; T: Rt } | null;
  outlierRun: number;
  /** Original patch for drift-free refinement (src/klt.ts AffineTemplate, or its WASM record). */
  tpl: PatchTemplate;
}

interface Keyframe {
  id: number;
  tMs: number;
  /** Current estimate (corrected by the pose graph). */
  T: Rt;
  landmarks: number;
  /** Odometer (camera path since the session start) at this keyframe, m. */
  odo: number;
  /** Camera path walked without the marker when this keyframe was made, m (its drift exposure). */
  sinceMarkerM?: number;
}

/** Last pose known to be right (marker in view, or a closed loop): the fixed node of drift corrections. */
interface Reference {
  tMs: number;
  T: Rt;
  odo: number;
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
  /** Extra isotropic 1σ (metres) left by a drift correction; 0 or absent for points made with the marker in view. */
  driftM?: number;
  /** Camera path without the marker when the point was made, m. */
  sinceMarkerM?: number;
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

/** Smallest 1σ given to a point moved by a drift correction (see Landmark.driftM). */
const DRIFT_FLOOR_M = 0.04;
/**
 * Growth of that σ with the camera path walked without the marker before the
 * point was made (synthetic walk-3m / room-scan: median error 2–5 cm up to
 * 6 m, 6–7 cm at 6–12 m, p90 up to 10 cm).
 */
const DRIFT_PER_M = 0.008;
const driftSigma = (l: Landmark, moved: number) => Math.max(l.driftM ?? 0, DRIFT_FLOOR_M, DRIFT_PER_M * (l.sinceMarkerM ?? 0), 0.5 * moved);

/**
 * A correction (marker return, loop closure, BA) moved the point: tracking
 * starts its ray accumulator again (old rays were taken from the old poses),
 * but the geometry of those rays still tells how well the point is pinned down
 * in each direction. Keep it, turned by the correction's rotation when rigid,
 * for the map export only (LandmarkSnapshot.A), so corrected points are not
 * dropped from the map as "σ unknown".
 */
function freezeRays(lm: Landmark, R: Mat3 | null): void {
  if (lm.nObs > 0 || lm.frozenN) {
    const sum = Array.from(lm.A, (v, k) => v + (lm.frozenA?.[k] ?? 0));
    const out = R ? mmul(mmul(R, sum), mT(R)) : sum;
    lm.frozenA = Float64Array.from(out);
    lm.frozenN = (lm.frozenN ?? 0) + lm.nObs;
  }
  lm.A.fill(0);
  lm.b.fill(0);
  lm.nObs = 0;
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
  /** A prior map was loaded and this session has not yet had a pose. */
  private priorLoaded = false;
  private everPosed = false;
  private lastT: Rt | null = null;
  private prevT: Rt | null = null;
  private lastTMs = -Infinity;
  private prevTMs = -Infinity;
  private lastGoodMs = -Infinity;
  private lastPose: Pose | null = null;
  private lostFrames = 0;
  private relocAttempts = 0;
  private readonly autoRecoveryScales: boolean;
  private lastMarkerMs = -Infinity;
  private pathSinceMarker = 0;
  /** Time of the last accepted marker reacquisition with a drift correction (postReacqMs). */
  private reacqAt = -Infinity;
  private recorrected = new Set<number>();
  private offset: { T0: Rt; startMs: number } | null = null;
  private lastOut: FrameOutput | null = null;
  private trainCache: { desc: Uint32Array; ids: number[] } | null = null;
  private rejected: number[] = [];
  private readonly rng: () => number;
  // IMU
  private readonly Rcd: number[];
  private imuBuf = new ImuBuffer(21000);
  private timeSync = new TimeOffsetEstimator();
  private gravityEst = new GravityEstimator();
  private filter: InertialFilter;
  private imuOffset: number | null = null;
  /** IMU samples (IMU clock) already forwarded to the filter up to this time. */
  private fedUntil = -Infinity;
  private frameImuSigma: number | null = null;
  // Map expansion / loop closure
  private odometer = 0;
  private ref: Reference | null = null;
  private loopTick = 0;
  private loopCands: { tMs: number; dC: Vec3; dR: Vec3; baseMs: number }[] = [];
  private lastLoopMs = -Infinity;
  /** Median depth of the tracked map points (EMA) and the far-scene switch (see farSceneDepthM). */
  private sceneDepthM = 0;
  private farScene = false;
  private planePts = new Float64Array(0);
  private planePtsFor = -1;
  /** Markerless start (cfg.markerless): phase, scale estimate, hint; null until the floor start. */
  private floor: { phase: 'measuring' | 'ready'; startMs: number; scaleApplied: number; est: ScaleEstimate | null; sigma: number | null; tick: number; accelOffset: number | null;
    source: 'imu' | 'marker';
    /** Marker scales (metres per map unit) seen before ready. */
    markerScales: number[];
    /** This frame's marker check (marker on the floor, seen in a floor-started map). */
    markerCheck: StartStatus['markerCheck'];
  } | null = null;
  private accelScale = new AccelScale();
  private startHint: StartHint | null = null;
  /** Why loop attempts stopped (diagnostics for the bench). */
  readonly loopStats: Record<string, number> = {};
  private loopWhy(k: string): null {
    this.loopStats[k] = (this.loopStats[k] ?? 0) + 1;
    return null;
  }
  /** Gyroscope-integrated camera rotation since the reference, with its 1σ (rad). */
  private gyroChain: { R: Mat3; tMs: number; sigma: number; refMs: number } | null = null;
  private gyroTick = 0;
  /** Window of BA keyframes: pose, observed landmarks (pixel), marker in view. */
  private baFrames: { tMs: number; T: Rt; obs: { lm: number; x: number; y: number }[]; anchored: boolean }[] = [];
  baStats = { runs: 0, ms: 0, maxMs: 0, msList: [] as number[] };
  /** Local BA implementation: src/ba.ts by default, the C++/WASM core via setBaSolver (src/ba-wasm.ts). */
  private baSolve: BaSolve = localBundleAdjust;

  /** Swap the local BA implementation (same contract as src/ba.ts localBundleAdjust). */
  setBaSolver(solve: BaSolve | null): void {
    this.baSolve = solve ?? localBundleAdjust;
  }

  /** Per-frame image kernels: TypeScript (src/vision.ts) by default, the C++/WASM core via setVision (src/vision-wasm.ts). */
  private vision: VisionKernels = tsVision;

  /**
   * Swap the KLT / template / detector / PnP implementation (same results).
   * Takes effect from a clean state: existing tracks hold templates of the old
   * implementation, so they are dropped (the map and the pose are kept).
   */
  setVision(v: VisionKernels | null): void {
    const next = v ?? tsVision;
    if (next === this.vision) return;
    this.vision = next;
    this.tracks = [];
    this.hasPrev = false;
  }

  get visionImpl(): 'ts' | 'wasm' {
    return this.vision.impl;
  }

  constructor(cfg: Partial<TrackerConfig> = {}) {
    this.cfg = { ...DEFAULT_CONFIG, ...cfg };
    this.autoRecoveryScales = cfg.relocScales === undefined;
    this.Rcd = cameraFromDevice(this.cfg.screenAngleDeg);
    this.filter = new InertialFilter(this.Rcd, this.cfg.vio);
    this.imuOffset = this.cfg.imuOffsetPriorMs;
    this.prevPyr = new Pyramid(this.cfg.pyramidLevels);
    this.curPyr = new Pyramid(this.cfg.pyramidLevels);
    this.rng = mulberry32(this.cfg.seed);
  }

  get trackingState(): TrackingState {
    return this.state;
  }

  /**
   * Whether the caller may skip the marker detector on the next frame (detectEvery > 1).
   * Only while the map itself carries a well-supported pose: right after initialisation the
   * pose is the marker's alone (a frame without it is lost), and while the map support is
   * thinning out (e.g. walking back onto the marker, old landmarks leaving the view) the
   * marker frame must not come one or two frames late, after the map pose has failed: the
   * drift could then not be measured and the whole map made since the marker would be
   * dropped (walk-3m at 15 fps, detector every 3rd frame).
   */
  get detectorSkippable(): boolean {
    const o = this.lastOut;
    if (this.state !== 'tracking' || !o || (o.source !== 'map' && o.source !== 'marker+map')) return false;
    return o.stats.inliers >= this.cfg.detectSkipMinInliers;
  }

  /** Change run-time knobs (adaptive performance); only settings that are safe mid-session. */
  tune(k: Partial<Pick<TrackerConfig, 'maxTracks' | 'loopEvery' | 'relocEvery' | 'loopClosure'>>): void {
    Object.assign(this.cfg, k);
  }

  /** Forget everything (new session epoch). */
  reset(): void {
    this.priorLoaded = false;
    this.everPosed = false;
    this.hasPrev = false;
    this.tracks = [];
    this.landmarks.clear();
    this.keyframes = [];
    this.state = 'initializing';
    this.lastT = this.prevT = null;
    this.lastTMs = this.prevTMs = this.lastGoodMs = this.lastMarkerMs = -Infinity;
    this.lastPose = null;
    this.lostFrames = 0;
    this.relocAttempts = 0;
    this.pathSinceMarker = 0;
    this.reacqAt = -Infinity;
    this.offset = null;
    this.lastOut = null;
    this.trainCache = null;
    this.rejected = [];
    this.filter.reset();
    this.gravityEst = new GravityEstimator();
    this.filter.gravity = null;
    this.odometer = 0;
    this.ref = null;
    this.loopCands = [];
    this.lastLoopMs = -Infinity;
    this.gyroChain = null;
    this.baFrames = [];
    this.floor = null;
    this.accelScale.clear();
    this.startHint = null;
  }

  /**
   * One IMU reading (IMU clock, see imu.ts). Can be called at any rate,
   * between frames; samples must be in time order.
   */
  addImu(s: ImuSample): void {
    if (!this.cfg.imu) return;
    this.imuBuf.push(s);
    this.feedFilter();
  }

  /** Forward buffered IMU samples to the filter (camera clock) once the offset is known. */
  private feedFilter(): void {
    if (this.imuOffset === null) return;
    const S = this.imuBuf.samples;
    for (let i = this.imuBuf.indexAfter(this.fedUntil); i < S.length; i++) {
      const x = S[i]!;
      this.filter.addImu({ tMs: x.tMs - this.imuOffset, gyro: x.gyro, accel: x.accel });
      this.fedUntil = x.tMs;
    }
  }

  /**
   * Pose prediction for a frame at tMs. VIO when running; else, with a known
   * time offset, gyroscope rotation + constant-velocity translation; else
   * null (caller uses the constant-velocity model).
   */
  private imuPredict(tMs: number, cv: Rt | null): { T: Rt; sigmaP: number; kind: 'vio' | 'gyro' } | null {
    if (!this.cfg.imu || this.imuOffset === null || !this.imuBuf.length) return null;
    if (this.filter.initialized) {
      const p = this.filter.predict(tMs);
      if (p) return { T: p.T, sigmaP: p.sigmaP, kind: 'vio' };
    }
    if (!this.lastT || !Number.isFinite(this.lastTMs)) return null;
    const bias = this.timeSync.estimate?.bias ?? [0, 0, 0];
    const dR = this.imuBuf.integrateGyro(this.lastTMs + this.imuOffset, tMs + this.imuOffset, bias);
    if (!dR) return null;
    const R = rotateCamByGyro(this.lastT.R, dR, this.Rcd);
    // Translation: keep the camera centre of the constant-velocity prediction (or the last one).
    const C = cameraCenter(cv ?? this.lastT);
    return { T: { R, t: vscale(mvec(R, C), -1) }, sigmaP: Infinity, kind: 'gyro' };
  }

  /** After a frame with a visual pose: time sync, gravity, filter update. */
  private imuAfterVisual(tMs: number, T: Rt, good: boolean, anchored: boolean, events: TrackerEvent[]): void {
    if (!this.cfg.imu || !this.imuBuf.length) return;
    if (good) this.timeSync.addFrame(tMs, T.R, this.Rcd);
    if (this.cfg.imuOffsetPriorMs === null) {
      const e = this.timeSync.update(this.imuBuf, tMs);
      if (e?.confident) {
        const first = this.imuOffset === null;
        // Follow the estimate slowly once running (it should not jump).
        this.imuOffset = first ? e.offsetMs : this.imuOffset! + 0.2 * (e.offsetMs - this.imuOffset!);
        if (first) {
          events.push('imu-synced');
          this.filter.initialGyroBias = e.bias;
          // Mean of the per-window rate mismatch: its standard error (windows overlap 5×).
          this.filter.initialGyroBiasSigma = Math.max(0.001, e.rmsRadS / Math.sqrt(Math.max(1, e.pairs * 0.2)));
          this.fedUntil = -Infinity;
          this.filter.reset();
          // Gravity from the history the sync was solved on: the IMU becomes useful at once,
          // even when the frames right after the sync are weak (slow turn, poor texture).
          for (const h of this.timeSync.history) {
            for (const x of this.imuBuf.range(h.t + e.offsetMs - 40, h.t + e.offsetMs + 40)) this.gravityEst.add(x.accel, h.Rwd, x.gyro);
          }
          if (this.gravityEst.gravity) this.filter.gravity = this.gravityEst.gravity;
        }
      }
    }
    if (this.imuOffset === null) return;
    this.feedFilter();
    if (!this.filter.gravity && good) {
      // Accelerometer samples within ±40 ms of this frame, rotated by the visual orientation.
      const Rwd = mmul(mT(T.R), this.Rcd);
      for (const x of this.imuBuf.range(tMs + this.imuOffset - 40, tMs + this.imuOffset + 40)) this.gravityEst.add(x.accel, Rwd, x.gyro);
      if (this.gravityEst.gravity) this.filter.gravity = this.gravityEst.gravity;
    }
    // A floor-started map has no metric scale until it is measured: visual fixes in assumed
    // units would teach the filter a wrong accelerometer bias and velocity.
    if (this.filter.gravity && (!this.floor || this.floor.phase === 'ready')) {
      this.filter.addVisual({ tMs, T, sigmaP: good ? 0.01 : 0.03, sigmaTh: ((good ? 0.5 : 1.5) * Math.PI) / 180, anchored });
    }
  }

  private imuStatus(sigmaM: number | null): ImuStatus {
    const e = this.timeSync.estimate;
    const b = this.filter.biases;
    const g = this.filter.gravityMap;
    return {
      samples: this.imuBuf.length,
      rateHz: this.imuBuf.rateHz(),
      offsetMs: this.imuOffset,
      offsetConfident: this.imuOffset !== null,
      gyroBias: b?.bg ?? e?.bias ?? null,
      accelBias: b?.ba ?? null,
      gravityMap: g ? (vscale(g, 1 / vnorm(g)) as Vec3) : null,
      vio: !this.cfg.imu || !this.imuBuf.length ? 'off' : this.filter.initialized ? 'running' : 'syncing',
      sigmaM,
    };
  }

  /**
   * Copy of the current map for the map builder. Drains the list of rejected
   * ids, so call it from one consumer only.
   */
  /** Map point positions and how often each was seen (room geometry); cheap, no descriptors. */
  /** Current keyframe poses (camFromMap), for scan coverage (scan-coverage.ts); cheap, no landmarks. */
  keyframePoses(): Rt[] {
    return this.keyframes.map((k) => rtCopy(k.T));
  }

  mapPoints(): { X: Vec3; seen: number }[] {
    return [...this.landmarks.values()].map((l) => ({ X: [l.X[0], l.X[1], l.X[2]] as Vec3, seen: l.seen }));
  }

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
      A: l.frozenA ? l.A.map((v, k) => v + l.frozenA![k]!) : l.A.slice(),
      nObs: l.nObs + (l.frozenN ?? 0),
      driftM: l.driftM ?? 0,
      sinceMarkerM: l.sinceMarkerM ?? 0,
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
        kf: -1,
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
    this.priorLoaded = true;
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
    this.vision.beginFrame(this.curPyr.levels, this.tracks.map((t) => t.tpl));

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
    let floorMk: MarkerPose | null = null;
    if (mk && this.floor) {
      // A map started from the floor has its own frame: the marker is not its origin. It
      // still measures the scale (and checks it, once ready): floorStep.
      reasons.push('marker-in-floor-map');
      floorMk = mk;
      mk = null;
    }
    timings.markerMs = performance.now() - tm;

    // Not initialised: wait for the marker.
    if (this.state === 'initializing') {
      if (mk && c.markerless && c.floorOnly) {
        reasons.push('marker-not-used-for-start');
        mk = null;
      }
      if (!mk && c.markerless) {
        const T0 = this.tryFloorStart(f, level0, K, reasons);
        if (T0) {
          events.push('initialized', 'floor-start');
          return this.finish(f, t0, timings, { state: 'limited', T: T0, source: 'map', consistency: 'unverified', events, reasons, mk: null, markerCornersOut, ignoredMarkers, refine: null, newLandmarks: this.landmarks.size });
        }
      }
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
    this.filter.checkBlind(f.tMs);
    const ip = this.imuPredict(f.tMs, gap ? null : pred);
    if (ip && (ip.kind === 'vio' || !gap)) pred = ip.T;
    if (this.hasPrev && this.tracks.length) {
      const guesses = this.tracks.map((t) => {
        if (!t.lm || !pred) return null;
        const q = project(K, pred, t.lm.X);
        return q && inImage(K, q, 2) ? q : null;
      });
      const res = this.vision.trackPoints(this.prevPyr.levels, this.curPyr.levels, this.tracks, guesses, { radius: c.kltRadius });
      // Drift-free refinement of every surviving track against its original patch, in one batch.
      const alive = this.tracks.filter((_, i) => res[i]!.ok && inImage(K, res[i]!, 3));
      const pos = this.tracks.map((_, i) => res[i]!).filter((r) => r.ok && inImage(K, r, 3));
      const al = this.vision.alignTemplates(level0, alive.map((t, k) => ({ tpl: t.tpl, x: pos[k]!.x, y: pos[k]!.y })));
      // The patch changed too much (scale, occlusion edge): restart the template there.
      const restart = alive.map((_, k) => k).filter((k) => !al[k]);
      const fresh = this.vision.newTemplates(level0, restart.map((k) => pos[k]!));
      const freshAt = new Map(restart.map((k, j) => [k, fresh[j]!]));
      const kept: Track[] = [];
      alive.forEach((t, k) => {
        const a = al[k];
        if (a) {
          t.x = a.x;
          t.y = a.y;
        } else {
          t.x = pos[k]!.x;
          t.y = pos[k]!.y;
          t.tpl = freshAt.get(k)!;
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
      vo = this.vision.refinePose(K, corrs, pred ?? this.lastT!, { inlierPx: c.reprojPx, huberPx: c.reprojPx });
      if (vo.nInliers < c.minInliers && corrs.length >= c.minInliers) {
        const rs = ransacPnP(K, corrs, { thresholdPx: c.reprojPx * 1.5, minInliers: c.limitedInliers, rng: this.rng });
        if (rs && rs.nInliers > vo.nInliers) vo = this.vision.refinePose(K, corrs, rs.T, { inlierPx: c.reprojPx, huberPx: c.reprojPx });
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
        // A weak map pose is no proof against the marker, but a disagreement far beyond
        // anything drift can explain (several gates) still is: a moved or copied marker
        // must not be accepted just because the map happens to be weak at that moment.
        const plausible = d.dt <= 3 * gateM && (d.dr * 180) / Math.PI <= 3 * gateDeg;
        if (within || (!voGood && plausible)) {
          // On reacquisition the landmarks made while the marker was away carry the drift being
          // measured: fusing them would pull the "corrected" pose back toward the drifted map, the
          // landmarks would then be corrected to a wrong pose and every later marker frame would
          // read as a conflict. Fuse only landmarks that do not drift (made with the marker in view,
          // or before it was lost); with none left, the marker pose is the correction target.
          const steady = (i: number) => !reacquire || mapped[i]!.lm!.anchored || mapped[i]!.lm!.createdMs <= this.lastMarkerMs;
          const inl = corrs.filter((_, i) => vo!.inliers[i] && steady(i));
          const fused = inl.length >= c.limitedInliers || !reacquire ? this.vision.refinePose(K, [...inl, ...markerCorrs(mk.corrs.map((x) => x.p), c.markerSizeM, c.markerWeight)], mk.T, { inlierPx: c.reprojPx * 1.5, huberPx: c.reprojPx }) : mk.refine;
          T = fused.T;
          refine = fused;
          source = within ? 'marker+map' : 'marker';
          consistency = within ? 'consistent' : 'unverified';
          state = 'tracking';
          if (reacquire) {
            drift = { tMs: f.tMs, driftM: d.dt, driftDeg: (d.dr * 180) / Math.PI, pathM: path, gapMs: f.tMs - this.lastMarkerMs, accepted: true };
            events.push('marker-reacquired');
            this.reacqAt = f.tMs;
            this.recorrected.clear();
            if (this.ref) this.applyCorrection(this.ref, vo.T, T, true);
            else this.correctDriftingLandmarks(vo.T, T, f.tMs);
            this.anchorVerifiedLandmarks();
            this.startSmoothing(vo.T, T, f.tMs);
          }
          if (!reacquire && within && f.tMs - this.reacqAt <= c.postReacqMs) this.recorrectAfterReacq(vo, mk.T, mapped);
          this.lastMarkerMs = f.tMs;
        } else {
          // A confident map disagrees with the marker: moved marker, a second copy, or real drift
          // beyond the gate. Report, do not correct (ADR: no automatic trust from marker identity).
          T = vo.T;
          source = 'map';
          consistency = 'conflict';
          state = voGood ? 'tracking' : 'limited';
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
    // A weak visual pose that the inertial prediction confirms: the IMU supplies the
    // constraint the few or badly spread points lack, so mapping may go on (this is
    // what keeps the map growing through slow turns and texture-poor stretches).
    let imuVerified = false;
    if (T && c.imuVerify && state === 'limited' && vo && ip && ip.kind === 'vio' && ip.sigmaP <= c.bridgeMaxSigmaM) {
      const d = rtDistance(vo.T, ip.T);
      imuVerified = d.dt <= Math.max(0.02, 3 * ip.sigmaP) && (d.dr * 180) / Math.PI <= 2;
      if (imuVerified) {
        state = 'tracking';
        reasons.push('imu-verified');
      }
    }
    timings.poseMs = performance.now() - tm;

    // 6a. Guided re-acquisition around the inertial prediction (fast: local descriptor search).
    if (!T && ip && ip.kind === 'vio' && ip.sigmaP <= c.bridgeMaxSigmaM * 2 && this.landmarks.size >= c.minInliers) {
      tm = performance.now();
      const r = this.relocalizeGuided(level0, K, f.tMs, ip.T);
      timings.relocMs += performance.now() - tm;
      if (r) {
        T = r.T;
        refine = r;
        source = 'relocalization';
        state = r.relStd1px * c.assumedSigmaPx <= c.maxRelStd ? 'tracking' : 'limited';
        events.push('relocalized');
      }
    }

    // 6. Relocalisation by descriptors.
    if (!T) {
      this.lostFrames++;
      if (this.landmarks.size >= c.minInliers && (this.lostFrames - 1) % c.relocEvery === 0) {
        tm = performance.now();
        this.relocAttempts++;
        const r = this.relocalize(level0, K, f.tMs);
        timings.relocMs += performance.now() - tm;
        if (r) {
          T = r.T;
          refine = r;
          source = 'relocalization';
          state = r.relStd1px * c.assumedSigmaPx <= c.maxRelStd ? 'tracking' : 'limited';
          events.push('relocalized');
        } else reasons.push('relocalization-failed');
      }
    }

    // 6b. Inertial bridge: a short outage is carried by the IMU (never mapped, flagged limited).
    let inertial = false;
    if (!T && ip && ip.kind === 'vio' && c.bridgeMs > 0 && f.tMs - this.filter.lastVisualTime <= c.bridgeMs && ip.sigmaP <= c.bridgeMaxSigmaM) {
      T = ip.T;
      refine = null;
      source = 'inertial';
      state = 'limited';
      inertial = true;
      events.push('inertial-bridge');
    }

    if (T) {
      this.lostFrames = 0;
      this.relocAttempts = 0;
      if (this.lastT && !gap) {
        const step = vnorm(vsub(cameraCenter(T), cameraCenter(this.lastT)));
        this.pathSinceMarker += step;
        this.odometer += step;
      }
      if (source === 'marker' || source === 'marker+map') {
        this.pathSinceMarker = 0;
        if (consistency !== 'conflict') this.ref = { tMs: f.tMs, T: rtCopy(T), odo: this.odometer };
      }
    } else if (this.state !== 'lost') events.push('lost');

    // A pose not from tracking the map (lost, bridged, relocalised) breaks the BA window's chain.
    if (!T || inertial || source === 'relocalization') this.baFrames = [];

    // 6c. Gyroscope attitude check of the visual rotation (map drift).
    this.stepGyroChain(f.tMs);
    if (T && c.gyroClosure && !mk && source === 'map' && state === 'tracking') {
      const g = this.tryGyroClosure(f.tMs, T, events);
      if (g) {
        this.startSmoothing(T, g, f.tMs);
        T = g;
      }
    }

    // 7. Loop closure: an older part of the map seen again (no marker needed).
    let loop: LoopEvent | null = null;
    if (T && c.loopClosure && !mk && source === 'map' && (state === 'tracking' || state === 'limited') && f.tMs - this.lastLoopMs >= c.loopCooldownMs && ++this.loopTick % c.loopEvery === 0) {
      tm = performance.now();
      const r = this.tryLoop(level0, K, f.tMs, T, events);
      timings.relocMs += performance.now() - tm;
      if (r) {
        loop = r.event;
        if (r.T) {
          // The corrected pose becomes this frame's pose; the display glides to it.
          this.startSmoothing(T, r.T, f.tMs);
          T = r.T;
        }
      }
    }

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
    if (T) this.updateSceneDepth(T);
    const mapFactor = this.farScene ? c.farLimitedMapFactor : c.limitedMapFactor;
    const mappable =
      !inertial && (state === 'tracking' || imuVerified ||
      (state === 'limited' && !!refine && refine.nInliers >= c.limitedInliers + 2 && refine.relStd1px * c.assumedSigmaPx <= c.maxRelStd * mapFactor));
    if (T && mappable) {
      tm = performance.now();
      // 5a. Local bundle adjustment when a new BA keyframe is taken (no marker in view).
      if (c.localBA && vo && (source === 'map' || source === 'marker+map' || source === 'marker') && consistency !== 'conflict') {
        const adj = this.localBA(K, f.tMs, T, !!mk);
        if (adj) T = adj;
      }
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
      if (this.floorSeedOk(mapT)) this.freeSlotsForSeeding(K, mapT);
      this.spawnTracks(level0, mapT);
      timings.mapMs = performance.now() - tm;
    } else if (T && !inertial && this.farScene) {
      // Far scene, not mappable (e.g. turning round at the end of a street): keep new KLT
      // tracks coming, so there is something to triangulate once the pose is good again.
      // Indoors the room rule (no new tracks from a poor pose) stays as it was.
      // Tracks going down to the paving can be placed at once (floor seeding).
      if (this.floorSeedOk(T)) {
        this.freeSlotsForSeeding(K, T);
        const kfId = this.nextId++;
        let n = 0;
        for (const t of this.tracks) if (!t.lm && this.seedOnFloor(level0, K, T, f.tMs, t, kfId, false)) n++;
        if (n) {
          newLandmarks += n;
          this.trainCache = null;
          this.keyframes.push({ id: kfId, tMs: f.tMs, T: rtCopy(T), landmarks: n, odo: this.odometer, sinceMarkerM: this.pathSinceMarker });
          if (this.keyframes.length > c.maxKeyframes) this.keyframes.shift();
        }
      }
      this.spawnTracks(level0, T);
    } else if (!T || inertial) {
      // Lost: the KLT tracks keep following the image; unmapped tracks lose their (unknown) birth pose.
      for (const t of this.tracks) t.birth = null;
    }

    if (T && !inertial) this.imuAfterVisual(f.tMs, T, state === 'tracking' && !imuVerified && (source === 'map' || source === 'marker+map' || source === 'marker'), (source === 'marker' || source === 'marker+map') && consistency !== 'conflict', events);
    this.frameImuSigma = ip?.kind === 'vio' ? ip.sigmaP : null;

    if (this.floor) {
      const r = this.floorStep(f.tMs, K, T, state, source, refine, mapped.length, events, floorMk);
      if (r === 'restart') {
        this.reset();
        events.push('floor-restart');
        reasons.push('floor-start-lost');
        return this.finish(f, t0, timings, { state: 'initializing', T: null, source: null, consistency: 'unverified', events, reasons, mk: null, markerCornersOut, ignoredMarkers, refine: null, newLandmarks: 0 });
      }
      T = r;
    }

    return this.finish(f, t0, timings, { state: T ? state : 'lost', T, source, consistency, events, reasons, mk, markerCornersOut, ignoredMarkers, refine, newLandmarks, drift, loop });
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
      loop?: LoopEvent | null;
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
      this.everPosed = true;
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
    const imu = this.imuStatus(this.frameImuSigma);
    this.frameImuSigma = null;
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
      loop: r.loop ?? null,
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
      imu,
      tracks: this.tracks.map((t) => ({ x: t.x, y: t.y, mapped: !!t.lm, inlier: isInlier(t) })),
      markerCorners: r.markerCornersOut,
      start: this.startStatus(),
    };
    this.lastOut = out;
    return out;
  }

  private startStatus(): StartStatus {
    const fl = this.floor;
    if (fl) {
      return {
        mode: 'floor',
        phase: fl.phase,
        scaleSource: fl.phase === 'ready' ? fl.source : 'assumed',
        scaleSigma: fl.sigma,
        scaleApplied: fl.scaleApplied,
        hint: fl.phase === 'ready' ? null : this.startHint,
        markerCheck: fl.markerCheck,
        diag: {
          offsetMs: this.imuOffset ?? fl.accelOffset,
          offsetFrom: this.imuOffset !== null ? 'gyro' : fl.accelOffset !== null ? 'accel' : null,
          excitation: fl.est ? fl.est.excitation : null,
          windows: fl.est ? fl.est.windows : 0,
          scale: fl.est ? fl.est.scale : null,
        },
      };
    }
    if (this.everPosed) return { mode: 'marker', phase: 'ready', scaleSource: 'marker', scaleSigma: 0, scaleApplied: 1, hint: null };
    return {
      mode: this.cfg.markerless ? 'floor' : 'marker',
      phase: 'searching',
      scaleSource: null,
      scaleSigma: null,
      scaleApplied: 1,
      hint: this.cfg.markerless ? this.startHint : 'find-marker',
    };
  }

  /**
   * "Up" in the camera frame from the accelerometer over the last ~0.3 s, when the phone is
   * steady enough for the specific force to be gravity; null otherwise.
   */
  private recentUp(): Vec3 | null {
    const last = this.imuBuf.last;
    if (!last) return null;
    const S = this.imuBuf.range(last.tMs - 300, last.tMs);
    if (S.length < 4) return null;
    let a: Vec3 = [0, 0, 0];
    let w = 0;
    for (const x of S) {
      a = [a[0] + x.accel[0], a[1] + x.accel[1], a[2] + x.accel[2]];
      w = Math.max(w, vnorm(x.gyro));
    }
    a = vscale(a, 1 / S.length);
    if (Math.abs(vnorm(a) - GRAVITY) > 1.2 || w > 1.0) return null;
    // Specific force at rest points up (a phone face up reads +g on its screen normal).
    return vunit(mvec(this.Rcd as Mat3, a));
  }

  /**
   * Markerless start: the floor under the camera becomes the map. World Y = up (gravity),
   * −Z = the camera's heading on the floor, origin = the floor point under the camera, camera
   * at the assumed height. Every KLT corner whose ray meets the floor nearby becomes a floor
   * landmark. Null (with a hint) when the view or the sensors do not allow it yet.
   */
  private tryFloorStart(f: FrameInput, g: Gray, K: Intrinsics, reasons: string[]): Rt | null {
    const c = this.cfg;
    this.startHint = null;
    let sum = 0;
    let n = 0;
    for (let i = 0; i < g.d.length; i += 7) {
      sum += g.d[i]!;
      n++;
    }
    if (sum / n < c.floorStartMinLuma) {
      this.startHint = 'too-dark';
      reasons.push('too-dark');
      return null;
    }
    if (!c.imu || !this.imuBuf.length || f.tMs - this.imuBuf.last!.tMs > 1500) {
      this.startHint = 'no-motion-sensors';
      reasons.push('no-imu');
      return null;
    }
    const up = this.recentUp();
    if (!up) {
      this.startHint = 'hold-steady';
      reasons.push('no-gravity');
      return null;
    }
    // Optical axis (camera +Z) below the horizon.
    if (-up[2] < Math.sin((c.floorStartMinDownDeg * Math.PI) / 180)) {
      this.startHint = 'point-at-floor';
      reasons.push('not-looking-down');
      return null;
    }
    // Heading: the optical axis on the floor; straight down, the top of the image instead.
    let fwd: Vec3 = vsub([0, 0, 1], vscale(up, up[2]));
    if (vnorm(fwd) < 0.2) fwd = vsub([0, -1, 0], vscale(up, -up[1]));
    fwd = vunit(fwd);
    const zW = vscale(fwd, -1); // world +Z in camera coordinates
    const xW = vunit([up[1] * zW[2] - up[2] * zW[1], up[2] * zW[0] - up[0] * zW[2], up[0] * zW[1] - up[1] * zW[0]]);
    // R_cw columns are the world axes in camera coordinates.
    const R: Mat3 = [xW[0], up[0], zW[0], xW[1], up[1], zW[1], xW[2], up[2], zW[2]];
    const C: Vec3 = [0, c.floorStartHeightM, 0];
    const T: Rt = { R, t: vscale(mvec(R, C), -1) };
    this.tracks = [];
    this.landmarks.clear();
    this.spawnTracks(g, T);
    const kfId = this.nextId++;
    let seeded = 0;
    for (const t of this.tracks) if (this.seedOnFloor(g, K, T, f.tMs, t, kfId, false, c.floorStartMaxM)) seeded++;
    if (seeded < c.floorStartMinPoints) {
      this.tracks = [];
      this.landmarks.clear();
      this.startHint = 'low-texture';
      reasons.push('few-floor-points');
      return null;
    }
    this.trainCache = null;
    this.keyframes.push({ id: kfId, tMs: f.tMs, T: rtCopy(T), landmarks: seeded, odo: 0, sinceMarkerM: 0 });
    this.floor = { phase: 'measuring', startMs: f.tMs, scaleApplied: 1, est: null, sigma: null, tick: 0, accelOffset: null, source: 'imu', markerScales: [], markerCheck: null };
    this.accelScale.clear();
    this.startHint = 'move-sideways';
    return T;
  }

  /**
   * Per frame of a floor-started map: feed the scale estimator, and once the scale is known
   * well enough rescale the map to metres and declare it ready. Returns the (possibly
   * rescaled) pose, or 'restart' when the start failed (lost before it was ready).
   */
  private floorStep(tMs: number, K: Intrinsics, T: Rt | null, state: TrackingState, source: PoseSource | null, refine: RefineResult | null, mapped: number, events: TrackerEvent[], mk: MarkerPose | null): Rt | null | 'restart' {
    const c = this.cfg;
    const fl = this.floor!;
    fl.markerCheck = null;
    if (T && mk) {
      // The marker lies on the floor: its centre's floor point in the map vs its metric distance.
      const q = project(K, mk.T, [0, 0, 0]);
      const C = cameraCenter(T);
      const d = q ? vunit(mvec(mT(T.R), bearing(K, q))) : null;
      if (d && d[1] < -0.1 && C[1] > 0) {
        const k = -C[1] / d[1];
        const X: Vec3 = [C[0] + k * d[0], 0, C[2] + k * d[2]];
        const scale = vnorm(mk.T.t) / vnorm(vsub(X, C));
        fl.markerCheck = { scale, x: X[0], z: X[2], sidePx: mk.sidePx };
        if (fl.phase === 'measuring' && c.floorMarkerScale && mk.sidePx >= c.floorMarkerMinSidePx) {
          fl.markerScales.push(scale);
          if (fl.markerScales.length > 15) fl.markerScales.shift();
        }
      }
    }
    // Before ready, a marker seen well for a few frames gives the scale at once (its size is known).
    if (T && fl.phase === 'measuring' && fl.markerScales.length >= 5) {
      const v = [...fl.markerScales].sort((a, b) => a - b);
      const med = v[v.length >> 1]!;
      const spread = (v[Math.floor(v.length * 0.8)]! - v[Math.floor(v.length * 0.2)]!) / med;
      if (spread <= 0.03) {
        const T1: Rt = { R: [...T.R] as Mat3, t: vscale(T.t, med) };
        this.rescaleMap(med);
        fl.scaleApplied *= med;
        this.rescaleMarkerCheck(med);
        fl.phase = 'ready';
        fl.source = 'marker';
        fl.sigma = Math.max(0.01, spread / 2);
        this.startHint = null;
        events.push('floor-ready');
        return T1;
      }
    }
    if (fl.phase === 'measuring' && (!T || source === 'inertial')) {
      this.startHint = 'keep-moving';
      return tMs - this.lastGoodMs > 1000 ? 'restart' : T;
    }
    if (!T) return T;
    const good = state === 'tracking' && !!refine && source !== 'inertial';
    if (good) this.accelScale.addFrame(tMs, T);
    if (++fl.tick % (fl.phase === 'ready' ? 10 : 3) !== 0) return T;
    // Time offset: the gyroscope's when known, else from the accelerometer (a sideways sweep
    // has too little rotation for the gyroscope alignment), searched again every ~1.5 s.
    let off = this.imuOffset;
    if (off === null) {
      if (fl.accelOffset === null || fl.tick % 30 === 0) fl.accelOffset = this.accelScale.findOffset(this.imuBuf, this.Rcd as Mat3) ?? fl.accelOffset;
      off = fl.accelOffset;
    }
    if (off === null) {
      if (fl.phase === 'measuring') this.startHint = 'move-sideways';
      return T;
    }
    const est = this.accelScale.estimate(this.imuBuf, off, this.Rcd as Mat3);
    fl.est = est;
    if (fl.phase === 'ready') {
      // Keep measuring for the report; the map is not rescaled any more (things are placed).
      if (est) fl.sigma = Math.hypot(est.sigma, est.scale - 1);
      return T;
    }
    if (!est) {
      this.startHint = 'move-sideways';
      return T;
    }
    fl.sigma = est.sigma;
    // The floor really is a plane under the camera: the map made from it keeps tracking well.
    const planeOk = good && refine!.nInliers >= c.minInliers && refine!.nInliers >= 0.5 * mapped;
    // At least three windows: one window has no spread to check its formal error against.
    if (est.sigma > c.floorReadySigma || est.windows < 3 || !planeOk) {
      this.startHint = est.excitation < 1.2 ? 'move-sideways' : 'keep-moving';
      return T;
    }
    const s = est.scale;
    // Copy first: T may be shared with map state that rescaleMap scales in place (BA window).
    const T1: Rt = { R: [...T.R] as Mat3, t: vscale(T.t, s) };
    this.rescaleMap(s);
    fl.scaleApplied *= s;
    this.rescaleMarkerCheck(s);
    fl.phase = 'ready';
    this.startHint = null;
    events.push('floor-ready');
    return T1;
  }

  /** This frame's marker check was taken in the old units. */
  private rescaleMarkerCheck(s: number): void {
    const m = this.floor?.markerCheck;
    if (m) this.floor!.markerCheck = { ...m, scale: m.scale / s, x: m.x * s, z: m.z * s };
  }

  /** Scale every metric quantity of the map about its origin (floor start: assumed units → metres). */
  private rescaleMap(s: number): void {
    // Poses can be shared between lists (keyframes, BA window, last pose): scale each object once.
    const done = new Set<Rt>();
    const sc = (T: Rt) => {
      if (done.has(T)) return;
      done.add(T);
      T.t = vscale(T.t, s);
    };
    const s2 = 1 / (s * s);
    for (const lm of this.landmarks.values()) {
      lm.X = vscale(lm.X, s);
      // A = Σ w (I − ddᵀ), b = Σ w (I − ddᵀ) C with w = 1/range²: A/s², b/s.
      for (let i = 0; i < 9; i++) lm.A[i]! *= s2;
      for (let i = 0; i < 3; i++) lm.b[i]! /= s;
      if (lm.frozenA) for (let i = 0; i < 9; i++) lm.frozenA[i]! *= s2;
      if (lm.driftM !== undefined) lm.driftM *= s;
      if (lm.sinceMarkerM !== undefined) lm.sinceMarkerM *= s;
    }
    for (const k of this.keyframes) {
      sc(k.T);
      k.odo *= s;
      if (k.sinceMarkerM !== undefined) k.sinceMarkerM *= s;
    }
    for (const t of this.tracks) if (t.birth) sc(t.birth.T);
    for (const b of this.baFrames) sc(b.T);
    if (this.lastT) sc(this.lastT);
    if (this.prevT) sc(this.prevT);
    if (this.ref) sc(this.ref.T);
    if (this.offset) sc(this.offset.T0);
    for (const l of this.loopCands) l.dC = vscale(l.dC, s);
    this.lastPose = null;
    this.odometer *= s;
    this.pathSinceMarker *= s;
    this.sceneDepthM *= s;
    this.planePtsFor = -1;
    this.trainCache = null;
    this.accelScale.rescale(s);
    // The inertial filter starts again from metric fixes.
    this.filter.reset();
    if (this.gravityEst.gravity) this.filter.gravity = this.gravityEst.gravity;
  }

  private spawnTracks(g: Gray, T: Rt): void {
    const c = this.cfg;
    if (this.tracks.length >= c.maxTracks) return;
    const cell = Math.max(12, Math.round(g.w * c.cellFrac));
    const occ = occupancy(g.w, g.h, cell, this.tracks);
    const { cols, rows } = gridSize(g.w, g.h, cell);
    if (occ.reduce((a, b) => a + b, 0) >= cols * rows) return;
    const corners = this.vision.detectCorners(g, { cell, occupied: occ, minScore: cornerMinScore(g, c.spawnRefLuma), border: 10, max: c.maxTracks - this.tracks.length });
    const tpls = this.vision.newTemplates(g, corners);
    corners.forEach((p, i) => {
      const tpl = tpls[i]!;
      if (tpl.ok) this.tracks.push({ id: this.nextId++, x: p.x, y: p.y, lm: null, birth: { x: p.x, y: p.y, T: rtCopy(T) }, outlierRun: 0, tpl });
    });
  }

  private readonly blur = new TileBlur();
  private blurredFor = -1;
  /** This frame's image blurred for descriptors, whole (matching over the frame). */
  private blurredImage(g: Gray, tMs: number): Gray {
    return this.blurOf(g, tMs).all();
  }

  /** The same, only around one point (new landmarks: a few patches per frame). */
  private blurredPatch(g: Gray, tMs: number, p: Px, rx = DESC_REACH, ry = rx): Gray {
    return this.blurOf(g, tMs).around(p.x, p.y, rx, ry);
  }

  private blurOf(g: Gray, tMs: number): TileBlur {
    if (this.blurredFor !== tMs) {
      this.blur.start(g);
      this.blurredFor = tMs;
    }
    return this.blur;
  }

  /** Plane-rectified descriptor of a landmark, when its neighbours show a flat surface. */
  private describePlane(g: Gray, K: Intrinsics, T: Rt, tMs: number, lm: Landmark, p: Px, depth: number): void {
    // One packed snapshot of the map per frame (the landmark itself is in it: one extra point).
    if (this.planePtsFor !== tMs) {
      const a = new Float64Array(this.landmarks.size * 3);
      let i = 0;
      for (const l of this.landmarks.values()) {
        a[i++] = l.X[0];
        a[i++] = l.X[1];
        a[i++] = l.X[2];
      }
      this.planePts = a;
      this.planePtsFor = tMs;
    }
    let n = surfaceNormal(lm.X, this.planePts, Math.max(0.3, 0.15 * depth), 7, 0.3);
    if (!n) return;
    const C = cameraCenter(T);
    if (n[0] * (C[0] - lm.X[0]) + n[1] * (C[1] - lm.X[1]) + n[2] * (C[2] - lm.X[2]) < 0) n = [-n[0], -n[1], -n[2]];
    const f = planeFrame(n, depth / K.fx);
    const A = planeAffine(K, T, lm.X, f);
    if (!A || !canDescribeAffine(g, p.x, p.y, A)) return;
    const bl = this.blurredPatch(g, tMs, p, AFFINE_REACH * (Math.abs(A[0]!) + Math.abs(A[1]!)) + 2, AFFINE_REACH * (Math.abs(A[2]!) + Math.abs(A[3]!)) + 2);
    lm.plane = { f, desc: describeAffine(bl, p.x, p.y, A) };
  }

  /** Median camera depth of the tracked map points, smoothed; switches the far-scene mapping values. */
  private updateSceneDepth(T: Rt): void {
    const d: number[] = [];
    for (const t of this.tracks) {
      if (!t.lm) continue;
      const X = t.lm.X;
      const z = T.R[6]! * X[0] + T.R[7]! * X[1] + T.R[8]! * X[2] + T.t[2];
      if (z > 0) d.push(z);
    }
    if (d.length < 8) return;
    d.sort((a, b) => a - b);
    const med = d[d.length >> 1]!;
    this.sceneDepthM = this.sceneDepthM ? 0.7 * this.sceneDepthM + 0.3 * med : med;
    const c = this.cfg;
    if (!this.farScene && this.sceneDepthM > c.farSceneDepthM) this.farScene = true;
    else if (this.farScene && this.sceneDepthM < 0.7 * c.farSceneDepthM) this.farScene = false;
  }

  /** Floor seeding allowed from this pose: outdoor mode, camera well above the floor. */
  private floorSeedOk(T: Rt): boolean {
    const c = this.cfg;
    return c.outdoor && c.floorSeedMaxM > 0 && cameraCenter(T)[1] >= c.floorMinBelowM;
  }

  /**
   * Map running out while floor seeding is on (a turn at the end of a street): free the
   * track slots held by unmapped tracks that cannot be seeded (above the floor band), so
   * new corners on the paving get tracks and seeds on the next frames.
   */
  private freeSlotsForSeeding(K: Intrinsics, T: Rt): void {
    const c = this.cfg;
    let mapped = 0;
    for (const t of this.tracks) if (t.lm) mapped++;
    if (mapped >= 2 * c.minInliers || this.tracks.length < c.maxTracks) return;
    const Rt_ = mT(T.R);
    const C = cameraCenter(T);
    this.tracks = this.tracks.filter((t) => {
      if (t.lm) return true;
      const d = vunit(mvec(Rt_, bearing(K, t)));
      return d[1] <= -0.14 && Math.hypot(d[0], d[2]) * (C[1] / -d[1]) <= c.floorSeedMaxM;
    });
  }

  /** Place an unmapped track on the floor (y = 0) where its ray meets it; true when made. */
  private seedOnFloor(g: Gray, K: Intrinsics, T: Rt, tMs: number, t: Track, kfId: number, markerVisible: boolean, maxM = this.cfg.floorSeedMaxM): boolean {
    const c = this.cfg;
    const p = { x: t.x, y: t.y };
    const C = cameraCenter(T);
    const d = vunit(mvec(mT(T.R), bearing(K, p)));
    // At least ~8° below the horizon, so the floor point is not a grazing guess.
    if (d[1] > -0.14) return false;
    const s = -C[1] / d[1];
    const X: Vec3 = [C[0] + s * d[0], 0, C[2] + s * d[2]];
    if (Math.hypot(X[0] - C[0], X[2] - C[2]) > maxM) return false;
    if (!canDescribe(g, t.x, t.y)) return false;
    const lm: Landmark = {
      id: this.nextId++,
      X,
      desc: describe(this.blurredPatch(g, tMs, p), t.x, t.y),
      createdMs: tMs,
      anchored: markerVisible,
      sinceMarkerM: markerVisible ? 0 : this.pathSinceMarker,
      kf: kfId,
      lastSeenMs: tMs,
      lastPx: p,
      seen: 1,
      outliers: 0,
      A: new Float64Array(9),
      b: new Float64Array(3),
      nObs: 0,
      floorSeed: true,
    };
    addRay(lm, K, T, p);
    this.landmarks.set(lm.id, lm);
    t.lm = lm;
    return true;
  }

  /** Triangulate unmapped tracks with enough parallax; returns the number of new landmarks. */
  private extendMap(g: Gray, K: Intrinsics, T: Rt, tMs: number, markerVisible: boolean): number {
    const c = this.cfg;
    // Far scene, per point: a far point (≥ farPointDepthM) may be made with less ray angle, since
    // walking never gives it 3°; a near point still needs the room value (it gets there soon).
    // Not in rooms: low-angle points there made a long room worse (large-area 6 → 14 cm).
    const farOk = this.farScene;
    let mapped = 0;
    for (const t of this.tracks) if (t.lm) mapped++;
    const nearPar = this.imuOffset !== null && mapped < c.starvingTracks ? Math.min(c.minParallaxDeg, c.starvingParallaxDeg) : c.minParallaxDeg;
    const minPar = farOk ? Math.min(nearPar, c.farMinParallaxDeg) : nearPar;
    let created = 0;
    const kfId = this.nextId++;
    const seed = this.floorSeedOk(T);
    for (const t of this.tracks) {
      if (t.lm) {
        this.refineLandmark(K, t, T, markerVisible);
        // The surface is usually clear only once the map around has filled in, so the
        // plane-rectified descriptor is taken at a later observation (throttled: a neighbour
        // search per try).
        const lm = t.lm;
        if (c.planeDescriptors && !lm.plane && lm.seen % 16 === 4) {
          const z = T.R[6]! * lm.X[0] + T.R[7]! * lm.X[1] + T.R[8]! * lm.X[2] + T.t[2];
          if (z > 0.1) this.describePlane(g, K, T, tMs, lm, { x: t.x, y: t.y }, z);
        }
        continue;
      }
      if (!t.birth) continue;
      const p = { x: t.x, y: t.y };
      const par = rayParallaxDeg(K, t.birth.T, t.birth, T, p);
      if (par < minPar) {
        if (seed && this.seedOnFloor(g, K, T, tMs, t, kfId, markerVisible)) created++;
        continue;
      }
      const tri = triangulate(K, t.birth.T, t.birth, T, p);
      // Not triangulable well (e.g. moving object, bad track): forget the birth, re-born now.
      const far = farOk && !!tri && tri.depth >= c.farPointDepthM;
      if (tri && !far && par < nearPar) continue; // near point: wait for more angle, keep the birth
      if (!tri || tri.reprojPx > 2 * c.reprojPx || tri.depth > (far ? c.farMaxTriDepthM : c.maxTriDepthM) || tri.parallaxDeg < (far ? c.farMinParallaxDeg : nearPar) * 0.8) {
        t.birth = { x: t.x, y: t.y, T: rtCopy(T) };
        continue;
      }
      if (!canDescribe(g, t.x, t.y)) continue;
      const lm: Landmark = {
        id: this.nextId++,
        X: tri.X,
        desc: describe(this.blurredPatch(g, tMs, p), t.x, t.y),
        createdMs: tMs,
        anchored: markerVisible,
        sinceMarkerM: markerVisible ? 0 : this.pathSinceMarker,
        kf: kfId,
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
      if (c.planeDescriptors) this.describePlane(g, K, T, tMs, lm, p, tri.depth);
      this.landmarks.set(lm.id, lm);
      t.lm = lm;
      created++;
    }
    if (created) {
      this.trainCache = null;
      this.keyframes.push({ id: kfId, tMs, T: rtCopy(T), landmarks: created, odo: this.odometer, sinceMarkerM: this.pathSinceMarker });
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
    if (!q || Math.hypot(q.x - t.x, q.y - t.y) > Math.max(this.cfg.reprojPx, this.cfg.refineGateRad * K.fx)) return;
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
    // Weak landmarks first (seen in few frames: least useful for relocalisation), then least recently seen.
    const weak = (l: Landmark) => (l.seen < 3 ? 0 : 1);
    const cand = [...this.landmarks.values()].filter((l) => !inUse.has(l.id) && !l.prior).sort((a, b) => weak(a) - weak(b) || a.lastSeenMs - b.lastSeenMs || a.seen - b.seen);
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
  /**
   * The marker came back within the drift gate: the whole trip is now checked
   * against it. Points made on the trip before the correction's reference
   * keyframe (already moved by a markerless loop closure, so applyCorrection
   * does not touch them) count as anchored too, with the drift-level σ.
   */
  private anchorVerifiedLandmarks(): void {
    for (const l of this.landmarks.values()) {
      if (l.prior || l.anchored || l.createdMs <= this.lastMarkerMs) continue;
      l.anchored = true;
      l.driftM = driftSigma(l, 0);
    }
  }

  /**
   * Second pass of a reacquisition's drift correction (see postReacqMs): the landmarks the map
   * pose of this frame was computed from, moved by that correction, are moved again by the
   * remaining map ↔ marker difference, once each.
   */
  private recorrectAfterReacq(vo: RefineResult, mkT: Rt, mapped: Track[]): void {
    const d = rtDistance(vo.T, mkT);
    if (d.dt <= this.cfg.postReacqGateM) return;
    const full = rtCompose(rtInverse(mkT), vo.T);
    let n = 0;
    mapped.forEach((t, i) => {
      const l = t.lm!;
      // Moved by this correction, or by an earlier one (a markerless loop closure sets the
      // reference, and the reacquisition then leaves everything before it alone).
      if (!vo.inliers[i] || this.recorrected.has(l.id) || (l.corrAt !== this.reacqAt && !((l.driftM ?? 0) > 0))) return;
      l.X = rtApply(full, l.X);
      this.recorrected.add(l.id);
      freezeRays(l, full.R);
      n++;
    });
    if (n) this.trainCache = null;
  }

  private correctDriftingLandmarks(voT: Rt, trueT: Rt, tMs: number): void {
    // X_true = inv(T_true) · T_vo · X_drift
    const full = rtCompose(rtInverse(trueT), voT);
    const t0 = this.lastMarkerMs;
    const span = Math.max(1, tMs - t0);
    for (const l of this.landmarks.values()) {
      if (l.anchored || l.createdMs <= t0) continue;
      const s = Math.min(1, Math.max(0, (l.createdMs - t0) / span));
      const D = rtInterpolate(rtIdentity(), full, s);
      // The linear spread is a guess about when the drift happened, and the
      // poses in between drifted too: such points are about as good as the
      // trajectory without the marker (synthetic walk-3m: 3–6 cm).
      l.driftM = driftSigma(l, vnorm(vsub(rtApply(full, l.X), l.X)));
      l.X = rtApply(D, l.X);
      l.anchored = true;
      l.corrAt = tMs;
      freezeRays(l, D.R);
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

  /**
   * Pose-graph drift correction. The chain is: reference (fixed) → keyframes
   * made since → the current frame, whose pose becomes `Ttrue`. Every
   * landmark created at a keyframe of the chain moves rigidly with that
   * keyframe; the motion model and track birth poses move with the current
   * frame. `markAnchored`: the correction comes from the marker (metric
   * reference), so the corrected landmarks count as anchored.
   */
  private applyCorrection(ref: Reference, Tcur: Rt, Ttrue: Rt, markAnchored: boolean, o: { freeEnd?: boolean } = {}): Rt {
    const win = this.keyframes.filter((k) => k.tMs > ref.tMs);
    const res = correctChain([ref.T, ...win.map((k) => k.T), Tcur], Ttrue, o);
    const byKf = new Map<number, Rt>();
    win.forEach((k, i) => {
      k.T = res.poses[i + 1]!;
      byKf.set(k.id, res.corrections[i + 1]!);
    });
    const Dcur = res.corrections[res.corrections.length - 1]!;
    for (const l of this.landmarks.values()) {
      if (l.prior || l.createdMs <= ref.tMs) continue;
      const D = byKf.get(l.kf) ?? Dcur;
      const Xn = rtApply(D, l.X);
      l.driftM = driftSigma(l, vnorm(vsub(Xn, l.X)));
      l.X = Xn;
      if (markAnchored) {
        l.anchored = true;
        l.corrAt = this.reacqAt;
      }
      freezeRays(l, D.R);
    }
    const Dinv = rtInverse(Dcur);
    for (const t of this.tracks) if (t.birth) t.birth.T = rtCompose(t.birth.T, Dinv);
    if (this.lastT) this.lastT = rtCompose(this.lastT, Dinv);
    if (this.prevT) this.prevT = rtCompose(this.prevT, Dinv);
    // The inertial filter's state is in the old (drifted) frame: carry it over by the
    // correction of the current pose (velocity and biases stay valid).
    this.filter.applyMapTransform(Dcur);
    this.trainCache = null;
    // BA window poses are from before the correction.
    this.baFrames = [];
    return res.poses[res.poses.length - 1]!;
  }

  /**
   * Take a BA keyframe when the camera moved enough; then adjust the window
   * (poses and the points they see) and return the corrected current pose.
   */
  private localBA(K: Intrinsics, tMs: number, T: Rt, markerInView: boolean): Rt | null {
    const c = this.cfg;
    const last = this.baFrames[this.baFrames.length - 1];
    if (last) {
      const d = rtDistance(last.T, T);
      // A turn alone is a keyframe reason only with the gyroscope: without it, frames
      // from a fast turn have no baseline and the window's rotation goes unconstrained.
      const gyro = c.baGyro && c.imu && this.imuOffset !== null && this.filter.initialized;
      const turnDeg = gyro ? c.baMinTurnDeg : Infinity;
      if (d.dt < c.baMinMoveM && (d.dr * 180) / Math.PI < turnDeg && tMs - last.tMs < c.baMaxGapMs) return null;
    }
    const obs: { lm: number; x: number; y: number }[] = [];
    for (const t of this.tracks) {
      const lm = t.lm;
      if (!lm) continue;
      const q = project(K, T, lm.X);
      if (q && Math.hypot(q.x - t.x, q.y - t.y) <= c.reprojPx) obs.push({ lm: lm.id, x: t.x, y: t.y });
    }
    this.baFrames.push({ tMs, T: rtCopy(T), obs, anchored: markerInView });
    if (this.baFrames.length > c.baWindow) this.baFrames.shift();
    const W = this.baFrames;
    if (markerInView || W.length < 4) return null;
    const t0 = performance.now();
    // Points seen by ≥ 2 window frames are free unless they carry the metric frame (marker / prior).
    const count = new Map<number, number>();
    for (const fr of W) for (const o of fr.obs) count.set(o.lm, (count.get(o.lm) ?? 0) + 1);
    const ptIdx = new Map<number, number>();
    const points: Vec3[] = [];
    const pointFixed: boolean[] = [];
    const lms: Landmark[] = [];
    const obsAll: { pose: number; point: number; x: number; y: number }[] = [];
    W.forEach((fr, i) => {
      for (const o of fr.obs) {
        const lm = this.landmarks.get(o.lm);
        if (!lm) continue;
        let j = ptIdx.get(o.lm);
        if (j === undefined) {
          j = points.length;
          ptIdx.set(o.lm, j);
          points.push([...lm.X] as Vec3);
          // Points older than the window are the established map: fixed, they hold the window's
          // scale when its frames have little baseline (fast turns, turning on the spot).
          pointFixed.push(!!lm.prior || lm.anchored || lm.createdMs < W[0]!.tMs || (count.get(o.lm) ?? 0) < 2);
          lms.push(lm);
        }
        obsAll.push({ pose: i, point: j, x: o.x, y: o.y });
      }
    });
    // Gauge and scale: the two oldest frames and every frame with the marker are fixed.
    const poseFixed = W.map((fr, i) => i < 2 || fr.anchored);
    const rotPriors: BaRotationPrior[] = [];
    if (c.baGyro && c.imu && this.imuOffset !== null && this.filter.initialized) {
      const bias = this.filter.biases!.bg;
      const sb = this.filter.gyroBiasSigma ?? 0.003;
      const n2 = this.filter.cfg.gyroNoise ** 2;
      for (let i = 0; i + 1 < W.length; i++) {
        const a = W[i]!;
        const b = W[i + 1]!;
        const dR = this.imuBuf.integrateGyro(a.tMs + this.imuOffset, b.tMs + this.imuOffset, bias);
        if (!dR) continue;
        const Rb = rotateCamByGyro(a.T.R, dR, this.Rcd);
        const dt = (b.tMs - a.tMs) / 1000;
        rotPriors.push({ i, j: i + 1, rel: mmul(Rb, mT(a.T.R)), sigma: Math.sqrt((sb * dt) ** 2 + n2 * dt + 1e-6) });
      }
    }
    const planePriors: BaPlanePrior[] = [];
    if (c.outdoor && c.floorPriorSigmaM > 0) {
      const camY = -(T.R[1]! * T.t[0] + T.R[4]! * T.t[1] + T.R[7]! * T.t[2]);
      points.forEach((X, j) => {
        if (!pointFixed[j] && Math.abs(X[1]) < c.floorBandM && camY - X[1] > c.floorMinBelowM) planePriors.push({ point: j, n: [0, 1, 0], d: 0, sigma: c.floorPriorSigmaM });
      });
    }
    const res = this.baSolve({ K, poses: W.map((fr) => fr.T), poseFixed, points, pointFixed, obs: obsAll, rotPriors, planePriors, sigmaPx: c.assumedSigmaPx, huberPx: c.reprojPx, iterations: 5 });
    const ms = performance.now() - t0;
    this.baStats.runs++;
    this.baStats.ms += ms;
    this.baStats.maxMs = Math.max(this.baStats.maxMs, ms);
    this.baStats.msList.push(ms);
    if (this.baStats.msList.length > 4096) this.baStats.msList.shift();
    if (!(res.cost < res.cost0) || res.outliers > obsAll.length * 0.2) return null;
    // Sanity: a local adjustment nudges; a jump means the window was ill-posed.
    const jump = rtDistance(W[W.length - 1]!.T, res.poses[res.poses.length - 1]!);
    if (jump.dt > c.baMaxStepM || (jump.dr * 180) / Math.PI > c.baMaxStepDeg) return null;
    W.forEach((fr, i) => (fr.T = res.poses[i]!));
    lms.forEach((lm, j) => {
      if (pointFixed[j]) return;
      lm.X = res.points[j]!;
      // The ray accumulator holds rays from the old poses.
      freezeRays(lm, null);
    });
    this.trainCache = null;
    return res.poses[res.poses.length - 1]!;
  }

  /** Advance the gyroscope-integrated rotation to this frame (restart at a new reference). */
  private stepGyroChain(tMs: number): void {
    const ref = this.ref;
    if (!ref || this.imuOffset === null || !this.cfg.imu) {
      this.gyroChain = null;
      return;
    }
    const g = this.gyroChain;
    if (!g || g.refMs !== ref.tMs) {
      this.gyroChain = { R: [...ref.T.R] as Mat3, tMs: ref.tMs, sigma: (0.1 * Math.PI) / 180, refMs: ref.tMs };
      if (tMs === ref.tMs) return;
    }
    const ch = this.gyroChain!;
    const bias = this.filter.biases?.bg ?? this.filter.initialGyroBias;
    const dR = this.imuBuf.integrateGyro(ch.tMs + this.imuOffset, tMs + this.imuOffset, bias);
    if (!dR) {
      this.gyroChain = null;
      return;
    }
    const dt = (tMs - ch.tMs) / 1000;
    const sb = this.filter.gyroBiasSigma ?? 0.003;
    // Bias error grows the error linearly in time; white noise as √t (≈ 0.01 rad/s/√Hz).
    ch.sigma = Math.sqrt((ch.sigma + sb * dt) ** 2 + 1e-4 * dt);
    ch.R = rotateCamByGyro(ch.R, dR, this.Rcd);
    ch.tMs = tMs;
  }

  /**
   * Fuse the visual rotation with the gyroscope chain; when they disagree by
   * more than the visual drift model allows, correct the keyframe chain since
   * the reference. Returns the corrected current pose.
   */
  private tryGyroClosure(tMs: number, T: Rt, events: TrackerEvent[]): Rt | null {
    const c = this.cfg;
    const ch = this.gyroChain;
    const ref = this.ref;
    if (!ch || !ref || ch.tMs !== tMs || ++this.gyroTick % c.gyroClosureEvery !== 0) return null;
    const path = this.odometer - ref.odo;
    const sv = ((c.voRotDriftDeg0 + c.voRotDriftDegPerM * path) * Math.PI) / 180;
    const k = (sv * sv) / (sv * sv + ch.sigma * ch.sigma);
    // Error of the visual rotation in the camera frame, e = log(R_gyro · R_voᵀ).
    const e = logSO3(mmul(ch.R, mT(T.R)));
    const corr = vscale(e, k);
    if ((vnorm(corr) * 180) / Math.PI < c.gyroClosureMinDeg) return null;
    const Rt_: Rt = { R: orthonormalize(mmul(expSO3(corr), T.R)), t: T.t };
    const out = this.applyCorrection(ref, T, Rt_, false, { freeEnd: true });
    events.push('gyro-corrected');
    return out;
  }

  /**
   * Loop closure. Landmarks made long ago near the camera but not tracked
   * now are projected with the current pose and matched by descriptor only
   * against corners within the drift the gate allows; RANSAC-P3P gives
   * the pose in the older part of the map. Protection against false loops
   * (repeated textures, similar rooms):
   *  1. enough inliers, spread over the image, from ≥ 2 keyframes;
   *  2. plausibility: the implied correction must be within what drift can
   *     explain for the path since the matched keyframe (like the marker gate);
   *  3. consistency: `loopConfirm` consecutive detections must imply the same
   *     correction (a chance match is not repeatable from a moving camera).
   * Only then the pose graph is corrected.
   */
  private tryLoop(g: Gray, K: Intrinsics, tMs: number, T: Rt, events: TrackerEvent[]): { event: LoopEvent; T: Rt | null } | null {
    const c = this.cfg;
    this.loopWhy('attempt');
    const C = cameraCenter(T);
    const fwd: Vec3 = [T.R[6]!, T.R[7]!, T.R[8]!];
    const inUse = new Set(this.tracks.filter((t) => t.lm).map((t) => t.lm!.id));
    const kfById = new Map(this.keyframes.map((k) => [k.id, k] as const));
    const cand: Landmark[] = [];
    for (const l of this.landmarks.values()) {
      if (l.prior || inUse.has(l.id) || tMs - l.createdMs < c.loopMinAgeMs || !kfById.has(l.kf)) continue;
      const d = vsub(l.X, C);
      const r = vnorm(d);
      if (r > c.loopRadiusM || r < 0.2) continue;
      if (d[0] * fwd[0] + d[1] * fwd[1] + d[2] * fwd[2] < 0.3 * r) continue;
      if (!inImage(K, project(K, T, l.X) ?? { x: -1e9, y: -1e9 }, -K.width * 0.25)) continue;
      cand.push(l);
    }
    if (cand.length < c.loopMinInliers * 2) return this.loopWhy('few-candidates');
    const cell = Math.max(10, Math.round(g.w / 20));
    const corners = this.vision.detectCorners(g, { cell, minScore: cornerMinScore(g, c.cornerRefLuma), border: 18, max: 300 }).filter((p) => canDescribe(g, p.x, p.y));
    if (corners.length < c.loopMinInliers) return this.loopWhy('few-corners');
    // Guided search: the drift the gate allows for the path since the candidates were made, in pixels.
    const kfOdo = Math.min(...cand.map((l) => kfById.get(l.kf)!.odo));
    const pathMax = Math.max(0, this.odometer - kfOdo);
    const gateRad = ((c.loopGateDeg + c.loopGateDegPerM * pathMax) * Math.PI) / 180;
    const depth = cand.reduce((s, l) => s + vnorm(vsub(l.X, C)), 0) / cand.length;
    const radiusPx = Math.min(c.loopSearchPx, Math.max(8, K.fx * (gateRad + (c.loopGateM + c.loopGatePerM * pathMax) / Math.max(0.5, depth))));
    const used = this.guidedMatch(g, tMs, K, T, corners, cand, radiusPx, 0.85);
    if (used.size < c.loopMinInliers) return this.loopWhy('few-matches');
    const pairs = [...used.entries()];
    const corrs: Corr[] = pairs.map(([i, m]) => ({ X: m.lm.X, p: corners[i]! }));
    // RANSAC from scratch (not from the prediction) so the result is not biased toward the drifted pose.
    const rs = ransacPnP(K, corrs, { thresholdPx: c.reprojPx * 1.5, minInliers: c.loopMinInliers, rng: this.rng, maxIterations: 300 });
    if (!rs) return this.loopWhy('ransac');
    const r = this.vision.refinePose(K, corrs, rs.T, { inlierPx: c.reprojPx * 1.5, huberPx: c.reprojPx });
    if (r.nInliers < c.loopMinInliers || r.relStd1px * c.assumedSigmaPx > c.maxRelStd * c.loopRelStdFactor) return this.loopWhy('refine');
    // 1. Support: spread over the image and over keyframes.
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    const kfs = new Map<number, number>();
    pairs.forEach(([q, m], i) => {
      if (!r.inliers[i]) return;
      const p = corners[q]!;
      x0 = Math.min(x0, p.x);
      x1 = Math.max(x1, p.x);
      y0 = Math.min(y0, p.y);
      y1 = Math.max(y1, p.y);
      const k = m.lm.kf;
      kfs.set(k, (kfs.get(k) ?? 0) + 1);
    });
    if (kfs.size < 2 || (x1 - x0) * (y1 - y0) < 0.1 * g.w * g.h) return this.loopWhy('support');
    // Base node: the matched keyframe with most support.
    const baseId = [...kfs.entries()].sort((a, b) => b[1] - a[1])[0]![0];
    const base = kfById.get(baseId)!;
    const d = rtDistance(T, r.T);
    const path = Math.max(0, this.odometer - base.odo);
    const ev: LoopEvent = { tMs, correctionM: d.dt, correctionDeg: (d.dr * 180) / Math.PI, inliers: r.nInliers, pathM: path, accepted: false };
    // 2. Plausibility gate.
    if (d.dt > c.loopGateM + c.loopGatePerM * path || ev.correctionDeg > c.loopGateDeg + c.loopGateDegPerM * path) {
      this.loopCands = [];
      events.push('loop-rejected');
      this.loopWhy('gate');
      return { event: { ...ev, reason: 'gate' }, T: null };
    }
    if (d.dt < c.loopMinCorrectionM) {
      this.loopCands = [];
      return this.loopWhy('small-correction');
    }
    if (d.dt < c.loopMinCorrectionSigma * r.relStd1px * c.assumedSigmaPx * depth) {
      this.loopCands = [];
      return this.loopWhy('below-noise');
    }
    // 3. Consistency of consecutive detections (corrections in the map frame).
    const dC = vsub(cameraCenter(r.T), C);
    const dR = logSO3(mmul(mT(r.T.R), T.R));
    this.loopCands = this.loopCands.filter((x) => tMs - x.tMs < 2000);
    const agree = this.loopCands.filter((x) => vnorm(vsub(x.dC, dC)) <= c.loopAgreeM && vnorm(vsub(x.dR, dR)) <= (c.loopAgreeDeg * Math.PI) / 180);
    if (this.loopCands.length && agree.length < this.loopCands.length) {
      // A disagreeing detection resets the streak.
      events.push('loop-rejected');
      this.loopCands = [{ tMs, dC, dR, baseMs: base.tMs }];
      this.loopWhy('inconsistent');
      return { event: { ...ev, reason: 'inconsistent' }, T: null };
    }
    this.loopCands.push({ tMs, dC, dR, baseMs: base.tMs });
    if (this.loopCands.length < c.loopConfirm) return this.loopWhy('confirming');
    this.loopCands = [];
    this.applyCorrection({ tMs: base.tMs, T: base.T, odo: base.odo }, T, r.T, false);
    this.ref = { tMs, T: rtCopy(r.T), odo: this.odometer };
    this.lastLoopMs = tMs;
    events.push('loop-closed');
    return { event: { ...ev, accepted: true }, T: r.T };
  }

  /**
   * Re-acquisition around a predicted pose (inertial): each landmark that
   * projects into the image is matched only against corners within
   * `guidedRadiusPx` of its predicted position, then the pose is refined from
   * the prediction (RANSAC-P3P if that fails). Much cheaper and less
   * ambiguous than the global search, and works right after a covered lens or
   * a blurred whip while the IMU still knows roughly where the camera is.
   */
  private relocalizeGuided(g: Gray, K: Intrinsics, tMs: number, predT: Rt): RefineResult | null {
    const c = this.cfg;
    const cell = Math.max(10, Math.round(g.w / 20));
    const corners = this.vision.detectCorners(g, { cell, minScore: cornerMinScore(g, c.cornerRefLuma), border: 18, max: 300 }).filter((p) => canDescribe(g, p.x, p.y));
    if (corners.length < c.minInliers) return null;
    const used = this.guidedMatch(g, tMs, K, predT, corners, this.landmarks.values(), c.guidedRadiusPx, 0.9);
    if (used.size < c.minInliers) return null;
    const pairs = [...used.entries()];
    const corrs: Corr[] = pairs.map(([i, m]) => ({ X: m.lm.X, p: corners[i]! }));
    let r: RefineResult | null = this.vision.refinePose(K, corrs, predT, { inlierPx: c.reprojPx * 1.5, huberPx: c.reprojPx });
    if (r.nInliers < c.minInliers) {
      const rs = ransacPnP(K, corrs, { thresholdPx: c.reprojPx * 1.5, minInliers: c.minInliers, rng: this.rng, maxIterations: 200 });
      r = rs ? this.vision.refinePose(K, corrs, rs.T, { inlierPx: c.reprojPx * 1.5, huberPx: c.reprojPx }) : null;
    }
    if (!r || r.nInliers < c.minInliers) return null;
    // A re-acquired pose far from the prediction is not trusted (wrong matches agreeing by chance).
    const d = rtDistance(r.T, predT);
    if (d.dt > 0.3 || d.dr > (20 * Math.PI) / 180) return null;
    this.tracks = [];
    const inl = pairs.filter((_, k) => r!.inliers[k]);
    const tpls = this.vision.newTemplates(g, inl.map(([i]) => corners[i]!));
    inl.forEach(([i, m], k) => {
      const p = corners[i]!;
      const tpl = tpls[k]!;
      if (tpl.ok) this.tracks.push({ id: this.nextId++, x: p.x, y: p.y, lm: m.lm, birth: null, outlierRun: 0, tpl });
    });
    return r;
  }

  /**
   * Descriptor matching guided by a predicted pose: each landmark that projects
   * into the image is compared only with corners within `radiusPx` of its
   * predicted pixel (best must beat the second best by `ratio`); a corner keeps
   * its best landmark. Returns corner index → landmark.
   */
  private guidedMatch(g: Gray, tMs: number, K: Intrinsics, predT: Rt, corners: readonly Px[], landmarks: Iterable<Landmark>, radiusPx: number, ratio: number): Map<number, { lm: Landmark; d: number }> {
    const bl = this.blurredImage(g, tMs);
    const desc = new Uint32Array(corners.length * DESC_WORDS);
    const tmp = new Uint32Array(DESC_WORDS);
    corners.forEach((p, i) => desc.set(describe(bl, p.x, p.y, tmp), i * DESC_WORDS));
    const R = radiusPx;
    const bw = Math.ceil(g.w / R);
    const buckets = new Map<number, number[]>();
    corners.forEach((p, i) => {
      const k = Math.floor(p.y / R) * bw + Math.floor(p.x / R);
      (buckets.get(k) ?? buckets.set(k, []).get(k)!).push(i);
    });
    const used = new Map<number, { lm: Landmark; d: number }>();
    const tmpPlane = new Uint32Array(DESC_WORDS);
    for (const lm of landmarks) {
      const q = project(K, predT, lm.X);
      if (!q || !inImage(K, q, 4)) continue;
      // Plane-rectified comparison where the landmark has one and its surface faces the camera.
      const A = this.cfg.planeDescriptors && lm.plane ? planeAffine(K, predT, lm.X, lm.plane.f) : null;
      let best = -1;
      let bd = 1e9;
      let second = 1e9;
      const bx = Math.floor(q.x / R);
      const by = Math.floor(q.y / R);
      for (let yy = by - 1; yy <= by + 1; yy++)
        for (let xx = bx - 1; xx <= bx + 1; xx++)
          for (const i of buckets.get(yy * bw + xx) ?? []) {
            const p = corners[i]!;
            if (Math.hypot(p.x - q.x, p.y - q.y) > R) continue;
            let d = 0;
            const usePlane = !!A && canDescribeAffine(bl, p.x, p.y, A);
            const qd = usePlane ? describeAffine(bl, p.x, p.y, A!, tmpPlane) : desc;
            const qo = usePlane ? 0 : i * DESC_WORDS;
            const td = usePlane ? lm.plane!.desc : lm.desc;
            for (let w = 0; w < DESC_WORDS; w++) {
              let v = qd[qo + w]! ^ td[w]!;
              v -= (v >>> 1) & 0x55555555;
              v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
              d += (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
            }
            if (d < bd) {
              second = bd;
              bd = d;
              best = i;
            } else if (d < second) second = d;
          }
      if (best < 0 || bd > 64 || bd > ratio * second) continue;
      const prev = used.get(best);
      if (!prev || bd < prev.d) used.set(best, { lm, d: bd });
    }
    return used;
  }

  /**
   * Far-wall matches may constrain the camera poorly despite a small pixel
   * residual. Check both marginal blocks of the full pose covariance, so
   * rotation/translation coupling is included. For a left camera-frame
   * perturbation the centre moves by -R^T v, preserving its principal sigmas.
   * These are local estimates, not bounds on real device error.
   */
  private supportsLimitedRecovery(r: RefineResult): boolean {
    const c = this.cfg;
    if (r.nInliers < 2 * c.minInliers || !Number.isFinite(r.relStd1px)) return false;
    const sigmaPx = Math.max(c.assumedSigmaPx, r.rmsPx / Math.SQRT2);
    for (const start of [0, 3]) {
      const block = new Float64Array(9);
      for (let i = 0; i < 3; i++) {
        const unit = new Float64Array(6);
        unit[start + i] = 1;
        const column = solveSPD(r.H, unit, 6);
        if (!column) return false;
        block.set(column.subarray(start, start + 3), i * 3);
      }
      const variance = symEigen(block, 3).values[2]!;
      // Keep the normal angular budget and cap the largest translation
      // sigma at 5 cm. Never promote this fallback to full tracking.
      const limit = start === 0 ? c.maxRelStd : 0.05;
      if (!(variance > 0 && sigmaPx * Math.sqrt(variance) <= limit)) return false;
    }
    return true;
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
    const minScore = cornerMinScore(g, c.cornerRefLuma);
    // Query descriptors at several image scales: the map's descriptors were taken
    // from wherever the first visit stood, and BRIEF does not survive a 1.5× change.
    const corners: { x: number; y: number }[] = [];
    const descs: Uint32Array[] = [];
    const tmp = new Uint32Array(DESC_WORDS);
    let scales = c.relocScales;
    let alternate = false;
    if (this.priorLoaded && !this.everPosed) {
      scales = c.priorRelocScales;
    } else if (this.autoRecoveryScales && this.relocAttempts >= 3 && this.relocAttempts % 2 === 1) {
      // During prolonged loss a new viewing distance can defeat BRIEF.
      // Alternate native resolution with one other scale per attempt, keeping
      // the normal path and caller-specified scale lists unchanged.
      alternate = true;
      const alternatives = [1.25, 0.8, 1.56, 0.64];
      scales = [alternatives[((this.relocAttempts - 3) / 2) % alternatives.length]!];
    }
    for (const s of scales) {
      const lg = s === 1 ? g : resize(g, s);
      // Enlarged images can exceed the fixed WASM workspace even when g fits.
      const detector = s < 1 ? tsVision : this.vision;
      // Only spend extra work on the enlarged retries. For large maps keep
      // the old 200-corner budget or cap brute-force comparisons at 600k.
      const dense = alternate && s < 1;
      const max = dense ? Math.max(200, Math.min(480, Math.floor(600_000 / this.landmarks.size))) : s === 1 ? 300 : 200;
      const found = detector.detectCorners(lg, {
        cell: dense ? Math.max(10, Math.round(cell * s)) : cell, minScore, border: 18, max,
      }).filter((p) => canDescribe(lg, p.x, p.y));
      const bl = s === 1 ? this.blurredImage(g, tMs) : blur121(lg, 2);
      for (const p of found) {
        const x = (p.x + 0.5) * s - 0.5;
        const y = (p.y + 0.5) * s - 0.5;
        if (x < 2 || y < 2 || x > g.w - 3 || y > g.h - 3) continue;
        corners.push({ x, y });
        descs.push(describe(bl, p.x, p.y, tmp).slice());
      }
    }
    if (corners.length < c.minInliers) return null;
    const q = new Uint32Array(corners.length * DESC_WORDS);
    descs.forEach((d, i) => q.set(d, i * DESC_WORDS));
    if (this.priorLoaded && !this.everPosed && c.priorHypInliers > 0) {
      const found = this.findInPriorMap(g, K, corners, q);
      if (!found) return null;
      this.startTracks(g, found.pairs.filter((_, i) => found.r.inliers[i]).map((m) => ({ p: corners[m.q]!, lm: this.landmarks.get(this.trainCache!.ids[m.t]!)! })));
      return found.r;
    }
    const matches = matchDescriptors(q, this.trainCache.desc, 70, 0.85);
    if (matches.length < c.minInliers) return null;
    const corrs: Corr[] = matches.map((m) => ({ X: this.landmarks.get(this.trainCache!.ids[m.t]!)!.X, p: corners[m.q]! }));
    const r = ransacPnP(K, corrs, { thresholdPx: c.reprojPx * 1.5, minInliers: c.minInliers, rng: this.rng, maxIterations: 400 });
    if (!r) return null;
    // A small reprojection error can still hide a poorly constrained pose
    // (e.g. a far wall). The extra path can only seed a limited pose:
    // the original relStd is retained for state classification and mapping.
    if (alternate) {
      const factor = this.farScene ? c.farLimitedMapFactor : c.limitedMapFactor;
      const relative = r.relStd1px * c.assumedSigmaPx;
      if (!(relative <= c.maxRelStd * factor)) {
        if (!(scales[0]! < 1 && relative > c.maxRelStd && this.supportsLimitedRecovery(r))) return null;
      }
    }
    this.startTracks(g, matches.filter((_, i) => r.inliers[i]).map((m) => ({ p: corners[m.q]!, lm: this.landmarks.get(this.trainCache!.ids[m.t]!)! })));
    return r;
  }

  /** Replace the tracks by mapped ones at these corners (relocalisation). */
  private startTracks(g: Gray, found: readonly { p: Px; lm: Landmark }[]): void {
    this.tracks = [];
    const tpls = this.vision.newTemplates(g, found.map((m) => m.p));
    found.forEach(({ p, lm }, k) => {
      const tpl = tpls[k]!;
      if (tpl.ok) this.tracks.push({ id: this.nextId++, x: p.x, y: p.y, lm, birth: null, outlierRun: 0, tpl });
    });
  }

  /**
   * The first pose of a phone in a map somebody else made. The ratio test keeps few true matches when the
   * light or the things in the room changed, so a small consensus only proposes the pose and the map
   * itself decides: its points must be found where the pose puts them (lookUpMap). True matches from one
   * flat patch have a mirror solution (alternativePose); both are looked up and a close call is refused:
   * the next frame, from another place, tries again.
   */
  private findInPriorMap(g: Gray, K: Intrinsics, corners: readonly Px[], q: Uint32Array): MapLookup | null {
    const c = this.cfg;
    const matches = matchDescriptors(q, this.trainCache!.desc, 70, 0.85);
    const corrs: Corr[] = matches.map((m) => ({ X: this.landmarks.get(this.trainCache!.ids[m.t]!)!.X, p: corners[m.q]! }));
    const hyp = ransacPnP(K, corrs, { thresholdPx: c.reprojPx * 1.5, minInliers: c.priorHypInliers, rng: this.rng, maxIterations: 400 });
    const first = hyp && this.lookUpMap(g, K, corners, q, hyp.T);
    if (!first) return null;
    let best: MapLookup = first;
    for (let round = 0; round < 2; round++) {
      const { r, corrs: seen } = best;
      const inl = seen.filter((_, i) => r.inliers[i]);
      const alt = alternativePose(K, inl, r.T, this.rng);
      const other = alt && this.lookUpMap(g, K, corners, q, alt);
      if (!other) break;
      const d = rtDistance(other.r.T, r.T);
      const same = d.dt < 0.05 * meanRange(inl, r.T) && d.dr < 0.06;
      const better = other.r.nInliers > r.nInliers;
      if (better) best = other;
      if (same) break;
      if (best.r.nInliers < c.priorWinRatio * Math.min(r.nInliers, other.r.nInliers)) return null;
      if (!better) break;
    }
    return best.r.nInliers >= c.priorMinPoints ? best : null;
  }

  /** Every map point is looked for among the corners around its place in the pose T, the pose refined, twice. */
  private lookUpMap(g: Gray, K: Intrinsics, corners: readonly Px[], q: Uint32Array, T: Rt): MapLookup | null {
    const c = this.cfg;
    const { desc, ids } = this.trainCache!;
    const R = 8;
    const bw = Math.ceil(g.w / R) + 1;
    const buckets = new Map<number, number[]>();
    corners.forEach((p, i) => {
      const k = Math.floor(p.y / R) * bw + Math.floor(p.x / R);
      (buckets.get(k) ?? buckets.set(k, []).get(k)!).push(i);
    });
    let out: MapLookup | null = null;
    for (const radius of [R, R / 2]) {
      const used = new Map<number, { t: number; d: number }>();
      ids.forEach((id, t) => {
        const p = project(K, T, this.landmarks.get(id)!.X);
        if (!p || !inImage(K, p, 2)) return;
        const bx = Math.floor(p.x / R);
        const by = Math.floor(p.y / R);
        let best = -1;
        let bd = 71;
        for (let yy = by - 1; yy <= by + 1; yy++)
          for (let xx = bx - 1; xx <= bx + 1; xx++)
            for (const i of buckets.get(yy * bw + xx) ?? []) {
              if (Math.hypot(corners[i]!.x - p.x, corners[i]!.y - p.y) > radius) continue;
              const d = hamming(q, i * DESC_WORDS, desc, t * DESC_WORDS);
              if (d < bd) {
                bd = d;
                best = i;
              }
            }
        const prev = best < 0 ? undefined : used.get(best);
        if (best >= 0 && (!prev || bd < prev.d)) used.set(best, { t, d: bd });
      });
      if (used.size < c.limitedInliers + 2) return null;
      const pairs = [...used].map(([i, m]) => ({ q: i, t: m.t })).sort((a, b) => a.q - b.q);
      const corrs: Corr[] = pairs.map((m) => ({ X: this.landmarks.get(ids[m.t]!)!.X, p: corners[m.q]! }));
      const r = this.vision.refinePose(K, corrs, T, { inlierPx: c.reprojPx * 1.5, huberPx: c.reprojPx });
      T = r.T;
      out = { r, corrs, pairs };
    }
    return out;
  }
}
