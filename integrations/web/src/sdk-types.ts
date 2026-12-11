/**
 * Types of docs/contracts/sdk-v1.md (owned by ChatGPT), copied verbatim where the
 * contract spells them out. This adapter builds against them and does not
 * redefine them: when a shared TS package of the contract appears, these
 * declarations are replaced by an import.
 *
 * CapabilitySnapshot is described in prose only ("flags, selected
 * mode/submode, reason and epoch"); its shape below is this adapter's reading
 * and is marked as such.
 */
export type FrameRef = { kind: 'session' | 'map' | 'anchor' | 'marker' | 'enu' | 'ecef' | 'camera'; id: string; revision: string; convention: string };
export type Pose = { parent: FrameRef; child: FrameRef; t: [number, number, number]; q: [number, number, number, number] };
export type TrackingState = 'initializing' | 'tracking' | 'limited' | 'lost' | 'stopped';
export type PoseEstimate = {
  pose: Pose;
  covariance6: readonly number[] | null;
  observedDofs: readonly boolean[];
  source: string;
  correlationGroup: string;
  captureMonotonicMs: number;
  sessionEpoch: string;
  tracking: TrackingState;
  consistency: 'unverified' | 'consistent' | 'conflict';
  calibrated: boolean;
};
export type SDKErrorCode =
  | 'UNSUPPORTED'
  | 'PERMISSION_DENIED'
  | 'TRACKING_LOST'
  | 'REVISION_MISMATCH'
  | 'CONFLICT'
  | 'UNAUTHORIZED'
  | 'RATE_LIMITED'
  | 'NETWORK'
  | 'INVALID_ARGUMENT'
  | 'CANCELLED'
  | 'INTERNAL';
export type SDKError = { code: SDKErrorCode; retryable: boolean; requestId?: string };

/** Thrown by the adapter: an Error that carries the contract's SDKError fields. */
export class ArMapSdkError extends Error implements SDKError {
  constructor(
    readonly code: SDKErrorCode,
    message: string,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'ArMapSdkError';
  }
}

export type CapabilityFlag =
  | 'camera'
  | 'orientation'
  | 'metric6dof'
  | 'persistentRelocalization'
  | 'planeHitTest'
  | 'depth'
  | 'lightEstimate'
  | 'markerDetection'
  | 'backgroundTracking'
  | 'geoPosition'
  | 'sharedAnchors';
export type Availability = { status: 'available' | 'unavailable' | 'unknown'; reason?: string };
export type Mode = 'FULL' | 'STANDARD' | 'LIGHT' | 'VIRTUAL';
/** Adapter reading of the contract's CapabilitySnapshot (prose only in sdk-v1). */
export type CapabilitySnapshot = {
  flags: Record<CapabilityFlag, Availability>;
  mode: Mode;
  submode?: 'marker-relative' | 'orientation-only';
  reason?: string;
  epoch: string;
};
