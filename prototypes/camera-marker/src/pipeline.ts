/**
 * Plain-camera marker pipeline (no WebXR, no ARCore): DOM-free so it is
 * unit-tested in Node.
 *
 * What it can do: for every camera image, the pose of each visible printed
 * marker relative to the camera, and, when a room with marker bindings was
 * imported, where the room's anchors are relative to the camera.
 * What it cannot do: track the phone when no marker is visible. There is no
 * world tracking without ARCore; the pose is recomputed from scratch per image.
 *
 * Gravity (accelerometer) makes floor/wall poses well conditioned; without it
 * the marker's own homography is used, whose tilt is noisy (see marker-core).
 */
import { relocalize, type MarkerBinding, type MarkerObservation, type Tolerance } from '../../marker-core/src/bindings.ts';
import type { Detection } from '../../marker-core/src/detector.ts';
import { gravityFrameFromView } from '../../marker-core/src/gravity.ts';
import { FocalEstimator, intrinsicsFromHfov } from '../../marker-core/src/intrinsics.ts';
import { FrameError, compose, invert, norm, type Pose, type Vec3 } from '../../marker-core/src/math.ts';
import { markerPoseFromCorners, type Intrinsics } from '../../marker-core/src/pose.ts';
import { cornerRays, fitSurface, gravityFrameOfMarker, type Surface } from '../../marker-core/src/surface.ts';
import type { MarkerSpec } from '../../marker-core/src/tracker.ts';

export type IntrinsicsSource = 'focal-estimate' | 'prior';

export interface MarkerView {
  id: number;
  corners: Detection['corners'];
  sizeM: number;
  surface: Surface;
  /** view ← marker (WebXR view axes: x right, y up, z backwards). */
  viewFromMarker: Pose;
  /** Camera → marker centre, metres. */
  distanceM: number;
  /** 'gravity': surface solver with the accelerometer; 'homography': marker alone (noisy tilt). */
  source: 'gravity' | 'homography';
}

export interface RoomView {
  /** view ← room. */
  viewFromRoom: Pose;
  verified: boolean;
  used: number[];
  outliers: number[];
}

export interface FrameResult {
  K: Intrinsics;
  intrinsics: IntrinsicsSource;
  markers: MarkerView[];
  /** Gravity-aligned camera frame F ← view, if gravity was steady. */
  frameFromView: Pose | null;
  room: RoomView | { conflict: true; used: number[] } | null;
  errors: string[];
}

/** Per-frame tolerance is looser than the averaged WebXR one: single images, focal not exactly known. Hypothesis. */
export const CAMERA_TOLERANCE: Tolerance = { posM: 0.1, yawDeg: 6, sizeRel: 0.05 };
/** Detections smaller than this (mean side, px) do not feed the focal estimate: corner noise dominates. */
export const MIN_SIDE_FOR_FOCAL_PX = 40;

const sideMeanPx = (c: Detection['corners']) => {
  let s = 0;
  for (let i = 0; i < 4; i++) s += Math.hypot(c[(i + 1) % 4]!.x - c[i]!.x, c[(i + 1) % 4]!.y - c[i]!.y) / 4;
  return s;
};

export class CameraMarkerPipeline {
  readonly focal = new FocalEstimator();
  /** Fixed horizontal FOV, degrees (from a spec sheet or a calibration), overrides the estimate. */
  fixedHfovDeg: number | null = null;
  learnFocal = true;
  bindings: MarkerBinding[] = [];
  /** Anchor positions of the room: candidates must agree there too (uncertainty-v1). */
  evalPointsRoom: Vec3[] = [];

  constructor(private readonly specFor: (id: number) => MarkerSpec | null) {}

  intrinsics(width: number, height: number): { K: Intrinsics; source: IntrinsicsSource } {
    if (this.fixedHfovDeg) return { K: intrinsicsFromHfov(width, height, this.fixedHfovDeg), source: 'prior' };
    const e = this.focal.estimate();
    return { K: this.focal.intrinsics(width, height), source: e.fromPrior ? 'prior' : 'focal-estimate' };
  }

  /** `upInView`: steady gravity "up" in view axes, or null when the phone is moving / no sensor. */
  process(dets: readonly Detection[], width: number, height: number, upInView: Vec3 | null): FrameResult {
    const errors: string[] = [];
    const known = dets.filter((d) => this.specFor(d.id));
    if (this.learnFocal && !this.fixedHfovDeg) {
      for (const d of known) if (sideMeanPx(d.corners) >= MIN_SIDE_FOR_FOCAL_PX) this.focal.add(d.corners, width, height);
    }
    const { K, source } = this.intrinsics(width, height);
    const frameFromView = upInView ? gravityFrameFromView(upInView) : null;
    const markers: MarkerView[] = [];
    const obs: MarkerObservation[] = [];
    for (const d of known) {
      const spec = this.specFor(d.id)!;
      try {
        const h = markerPoseFromCorners(K, d.corners, spec.sizeM);
        let viewFromMarker = h.cameraFromMarker;
        let src: MarkerView['source'] = 'homography';
        if (frameFromView) {
          const fit = fitSurface(spec.surface, [0, 0, 0], cornerRays(frameFromView, K, d.corners), spec.sizeM);
          viewFromMarker = compose(invert(frameFromView), fit.frameFromMarker);
          src = 'gravity';
          obs.push({ markerId: d.id, sizeM: spec.sizeM, sessionFromMarker: gravityFrameOfMarker(fit.frameFromMarker) });
        }
        markers.push({ id: d.id, corners: d.corners, sizeM: spec.sizeM, surface: spec.surface, viewFromMarker, distanceM: norm(viewFromMarker.t), source: src });
      } catch (e) {
        errors.push(e instanceof FrameError || e instanceof RangeError ? `#${d.id}: ${e.message}` : String(e));
      }
    }
    let room: FrameResult['room'] = null;
    if (frameFromView && obs.length && this.bindings.length) {
      const r = relocalize(this.bindings, obs, CAMERA_TOLERANCE, { evalPointsRoom: this.evalPointsRoom });
      if (r.kind === 'ok') {
        room = {
          viewFromRoom: compose(invert(frameFromView), r.sessionFromRoom),
          verified: r.verified,
          used: r.used.map((u) => u.markerId),
          outliers: r.outliers.map((o) => o.markerId),
        };
      } else if (r.kind === 'conflict') {
        room = { conflict: true, used: r.used.map((u) => u.markerId) };
      }
    }
    return { K, intrinsics: source, markers, frameFromView, room, errors };
  }
}
