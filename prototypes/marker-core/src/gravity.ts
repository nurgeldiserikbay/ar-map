/**
 * Gravity for a plain camera, from the DeviceMotion API.
 *
 * `accelerationIncludingGravity` is in the device frame (x right, y towards
 * the top of the device in its natural orientation, z out of the screen) and,
 * at rest, points UP (the reaction to gravity): a phone lying screen-up reads
 * z ≈ +9.81. Some iOS versions report the opposite sign; `invert` covers it.
 *
 * The rear camera looks along −z of the device, so with the screen in its
 * natural orientation the WebXR-style view axes (x right, y up, z backwards)
 * coincide with the device axes. Browsers deliver camera frames rotated to
 * the current screen orientation, so image axes follow the screen.
 * screen.orientation.angle α is taken as the counter-clockwise rotation of the
 * device from its natural orientation. At α = 90° the device top points left,
 * so screen-right = −y_dev and screen-up = +x_dev:
 *   s_x = cos α · d_x − sin α · d_y
 *   s_y = sin α · d_x + cos α · d_y
 *
 * NOT VERIFIED ON A DEVICE. The camera-marker prototype shows a horizon line
 * from this vector so a person can check the sign and rotation at a glance.
 */
import { cross, norm, quatFromMatrix, scale, type Pose, type Vec3 } from './math.ts';

export const G = 9.80665;

export interface GravityReading {
  /** Unit "up" vector in view axes (x right, y up, z backwards), as seen by the rear camera. */
  upInView: Vec3;
  /** | |a| − g | of the last sample, m/s²: large while the phone is being moved. */
  dynamicMs2: number;
  /** True when the filtered vector is trustworthy (phone held still enough, enough samples). */
  steady: boolean;
}

/** Device-frame vector → screen-aligned (= camera image / view) axes for screen angle α (degrees). */
export function deviceToScreen(v: Vec3, angleDeg: number): Vec3 {
  const a = (angleDeg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [c * v[0] - s * v[1], s * v[0] + c * v[1], v[2]];
}

/**
 * Low-pass filter of accelerationIncludingGravity with motion rejection.
 * τ ≈ 0.25 s. A sample whose magnitude differs from g by more than
 * `maxDynamic` is ignored (the phone is being swung, not held).
 */
export class GravityFilter {
  private v: Vec3 | null = null;
  private lastT = 0;
  private dyn = 0;
  private count = 0;
  constructor(
    readonly tauS = 0.25,
    readonly maxDynamic = 1.5,
    readonly invert = false,
  ) {}

  /** `a` = accelerationIncludingGravity (device frame, m/s²), `tMs` = event timeStamp. */
  push(a: Vec3, tMs: number): void {
    const s = this.invert ? -1 : 1;
    const x: Vec3 = [a[0] * s, a[1] * s, a[2] * s];
    const m = norm(x);
    this.dyn = Math.abs(m - G);
    if (!Number.isFinite(m) || m < 1e-6 || this.dyn > this.maxDynamic) return;
    if (!this.v) {
      this.v = x;
    } else {
      const dt = Math.min(0.5, Math.max(0, (tMs - this.lastT) / 1000));
      const k = 1 - Math.exp(-dt / this.tauS);
      this.v = [this.v[0] + k * (x[0] - this.v[0]), this.v[1] + k * (x[1] - this.v[1]), this.v[2] + k * (x[2] - this.v[2])];
    }
    this.lastT = tMs;
    this.count++;
  }

  read(screenAngleDeg: number): GravityReading | null {
    if (!this.v) return null;
    const up = deviceToScreen(scale(this.v, 1 / norm(this.v)), screenAngleDeg);
    return { upInView: up, dynamicMs2: this.dyn, steady: this.count >= 5 && this.dyn < 0.6 };
  }
}

/**
 * F ← view for a camera at the origin of a gravity-aligned frame F (+Y up),
 * with F's yaw chosen so that the camera looks along −Z of F (heading 0).
 * Without a tracker there is no world-fixed yaw; F is rebuilt every frame and
 * only relations to the marker are meaningful.
 */
export function gravityFrameFromView(upInView: Vec3): Pose {
  const Y = scale(upInView, 1 / norm(upInView)); // F's +Y in view axes
  // F's −Z = horizontal part of the view forward (−Z_view); fall back to view +Y when looking straight down/up.
  let fwd: Vec3 = [-Y[0] * -Y[2], -Y[1] * -Y[2], -1 - Y[2] * -Y[2]]; // −Z_view minus its component along Y
  if (norm(fwd) < 0.05) fwd = [-Y[0] * Y[1], 1 - Y[1] * Y[1], -Y[2] * Y[1]];
  const mZ = scale(fwd, 1 / norm(fwd));
  const Z = scale(mZ, -1);
  const X = cross(Y, Z);
  // Columns X, Y, Z are F's axes in view coordinates: view ← F. Return F ← view = transpose.
  const viewFromF = [X[0], Y[0], Z[0], X[1], Y[1], Z[1], X[2], Y[2], Z[2]];
  const fFromView = [viewFromF[0]!, viewFromF[3]!, viewFromF[6]!, viewFromF[1]!, viewFromF[4]!, viewFromF[7]!, viewFromF[2]!, viewFromF[5]!, viewFromF[8]!];
  return { t: [0, 0, 0], q: quatFromMatrix(fFromView) };
}
