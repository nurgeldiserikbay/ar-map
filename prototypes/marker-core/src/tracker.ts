/**
 * Several markers at once: per-id frame averaging (MarkerAccumulator) on top
 * of the surface solvers. Input is any frame F with +Y up (WebXR session, or
 * the camera-gravity frame of a plain camera held still).
 */
import type { MarkerObservation } from './bindings.ts';
import type { Detection } from './detector.ts';
import { FrameError, type Pose } from './math.ts';
import { MarkerAccumulator, type FlatEstimate, type Intrinsics } from './pose.ts';
import { cornerRays, fitSurface, gravityFrameOfMarker, type Surface } from './surface.ts';

export interface MarkerSpec {
  sizeM: number;
  surface: Surface;
}

export interface Converged {
  obs: MarkerObservation;
  est: FlatEstimate;
  t: number;
}

export class MultiMarkerTracker {
  private acc = new Map<number, MarkerAccumulator>();
  private done = new Map<number, Converged>();
  lastError = '';

  constructor(readonly needed = 10) {}

  /**
   * Feed one image's detections. `specFor` returns the printed size and the
   * surface for an id, or null to ignore it. Returns per-frame (unaveraged)
   * observations, useful for drawing.
   */
  push(dets: readonly Detection[], frameFromView: Pose, K: Intrinsics, specFor: (id: number) => MarkerSpec | null, now: number): MarkerObservation[] {
    const frameObs: MarkerObservation[] = [];
    for (const d of dets) {
      const spec = specFor(d.id);
      if (!spec) continue;
      try {
        const fit = fitSurface(spec.surface, frameFromView.t, cornerRays(frameFromView, K, d.corners), spec.sizeM);
        const g = gravityFrameOfMarker(fit.frameFromMarker);
        frameObs.push({ markerId: d.id, sizeM: spec.sizeM, sessionFromMarker: g });
        let a = this.acc.get(d.id);
        if (!a) this.acc.set(d.id, (a = new MarkerAccumulator(this.needed)));
        const est = a.push(g);
        if (est) this.done.set(d.id, { obs: { markerId: d.id, sizeM: spec.sizeM, sessionFromMarker: est.frame }, est, t: now });
      } catch (e) {
        this.lastError = e instanceof FrameError ? `#${d.id}: ${e.message}` : String(e);
      }
    }
    return frameObs;
  }

  /** Converged estimates not older than maxAgeMs. */
  converged(now: number, maxAgeMs: number): Converged[] {
    return [...this.done.values()].filter((c) => now - c.t <= maxAgeMs);
  }

  /** Forget one id (after it was used) or everything. */
  reset(id?: number): void {
    if (id === undefined) {
      this.acc.clear();
      this.done.clear();
    } else {
      this.acc.delete(id);
      this.done.delete(id);
    }
  }
}
