/**
 * Camera intrinsics for a plain camera (getUserMedia), where no projection
 * matrix is available.
 *
 * Model: square pixels, zero skew, principal point at the image centre; only
 * the focal length f (pixels) is unknown. Each marker detection gives a
 * homography H ~ K [r1 r2 t] from the marker plane to centred pixel
 * coordinates; orthonormality of r1, r2 gives two equations linear in
 * w = 1/f² (Zhang 2000, restricted to one unknown):
 *   (h11 h12 + h21 h22) w = −h31 h32
 *   (h11² + h21² − h12² − h22²) w = h32² − h31²
 * Least squares over many frames. A fronto-parallel view carries no
 * information (both sides ≈ 0), so the estimate needs tilted views; until
 * enough tilt is seen the prior (typical phone main camera FOV) is used.
 *
 * Limitation: the principal-point and square-pixel assumptions are not
 * checked; a stream that is cropped off-centre by the browser would bias f.
 */
import { homography4, markerCorners, type Intrinsics, type Pt } from './pose.ts';

/** Typical horizontal FOV of a phone main camera in a 4:3 stream (≈ 26 mm equiv. lens). Hypothesis, not measured. */
export const PRIOR_HFOV_DEG = 65;
const MIN_FOV_DEG = 35;
const MAX_FOV_DEG = 100;

export function intrinsicsFromHfov(width: number, height: number, hfovDeg = PRIOR_HFOV_DEG): Intrinsics {
  const f = width / 2 / Math.tan((hfovDeg * Math.PI) / 360);
  return { fx: f, fy: f, cx: width / 2, cy: height / 2, width, height };
}

/**
 * Prior intrinsics when nothing is known about the camera. PRIOR_HFOV_DEG is the FOV across the LONG
 * side of the sensor (a landscape 4:3 stream). A portrait stream (height > width, e.g. 960×1280 from a
 * phone held upright) has the narrow side horizontal: applying 65° to its width would make f ~34 % too
 * short. The 2026-12-18 portrait runs on A51 / Note 13 Pro fell back to exactly that.
 */
export function priorIntrinsics(width: number, height: number): Intrinsics {
  const f = Math.max(width, height) / 2 / Math.tan((PRIOR_HFOV_DEG * Math.PI) / 360);
  return { fx: f, fy: f, cx: width / 2, cy: height / 2, width, height };
}

/** Horizontal FOV, degrees, of intrinsics. */
export const hfovDeg = (K: Intrinsics) => (2 * Math.atan(K.width / 2 / K.fx) * 180) / Math.PI;

export interface FocalEstimate {
  /** Focal length as a fraction of the image width (resolution-independent). */
  fOverWidth: number;
  /** Frames that contributed. */
  frames: number;
  /** Information gathered (Σ A²) relative to the minimum needed; ≥ 1 means the estimate replaced the prior. */
  information: number;
  /** Rough 1-σ relative uncertainty of f from the residuals, or null while on the prior. */
  relSigma: number | null;
  fromPrior: boolean;
}

/** Equations contributed by one detection, normalised by the image width. */
export function focalEquations(cornersPx: readonly Pt[], width: number, height: number, sizeM = 1): { A: number[]; b: number[] } {
  const s = 1 / width;
  const dst = cornersPx.map((c) => ({ x: (c.x - width / 2) * s, y: (c.y - height / 2) * s }));
  const src = markerCorners(sizeM).map(([x, y]) => ({ x, y }));
  const H = homography4(src, dst);
  const [h11, h12, , h21, h22, , h31, h32] = H as [number, number, number, number, number, number, number, number, number];
  // Scale-free: divide both equations of a frame by the same factor so that frames weigh equally.
  const k = h11 * h11 + h21 * h21 + h12 * h12 + h22 * h22;
  return {
    A: [(h11 * h12 + h21 * h22) / k, (h11 * h11 + h21 * h21 - h12 * h12 - h22 * h22) / k],
    b: [(-h31 * h32) / k, (h32 * h32 - h31 * h31) / k],
  };
}

/**
 * Running least-squares estimate of f/width from marker detections.
 * `minInformation` is Σ A² needed before the data replaces the prior; the
 * default corresponds to ~10 frames tilted ~35° (see test/intrinsics.test.ts).
 */
export class FocalEstimator {
  private sAA = 0;
  private sAb = 0;
  private sbb = 0;
  private n = 0;
  constructor(
    readonly priorHfovDeg = PRIOR_HFOV_DEG,
    readonly minInformation = 2e-3,
  ) {}

  add(cornersPx: readonly Pt[], width: number, height: number): void {
    const { A, b } = focalEquations(cornersPx, width, height);
    for (let i = 0; i < 2; i++) {
      this.sAA += A[i]! * A[i]!;
      this.sAb += A[i]! * b[i]!;
      this.sbb += b[i]! * b[i]!;
    }
    this.n++;
  }

  estimate(): FocalEstimate {
    const prior = 0.5 / Math.tan((this.priorHfovDeg * Math.PI) / 360);
    const info = this.sAA / this.minInformation;
    if (info >= 1) {
      const w = this.sAb / this.sAA;
      if (w > 0) {
        const f = 1 / Math.sqrt(w);
        const fov = 2 * Math.atan(0.5 / f) * (180 / Math.PI);
        if (fov >= MIN_FOV_DEG && fov <= MAX_FOV_DEG) {
          const dof = Math.max(1, 2 * this.n - 1);
          const rss = Math.max(0, this.sbb - 2 * w * this.sAb + w * w * this.sAA);
          const sigmaW = Math.sqrt(rss / dof / this.sAA);
          return { fOverWidth: f, frames: this.n, information: info, relSigma: sigmaW / w / 2, fromPrior: false };
        }
      }
    }
    return { fOverWidth: prior, frames: this.n, information: info, relSigma: null, fromPrior: true };
  }

  intrinsics(width: number, height: number): Intrinsics {
    const f = this.estimate().fOverWidth * width;
    return { fx: f, fy: f, cx: width / 2, cy: height / 2, width, height };
  }

  reset(): void {
    this.sAA = this.sAb = this.sbb = 0;
    this.n = 0;
  }
}
