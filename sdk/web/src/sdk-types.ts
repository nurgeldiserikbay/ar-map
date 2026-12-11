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

/*
 * Inputs and records the contract describes in prose only. Shapes below are
 * the wrapper's minimal reading, kept opaque where the contract says nothing,
 * so that the contract owner can fix them without breaking callers that only
 * pass them through. Proposed exact shapes: sdk/README.md, "Предложения к контракту".
 */
/** "identifies authorized space and method preferences" */
export type LocalizationRequest = { spaceId?: string; mapId?: string; methods?: readonly string[] };
/** "parent frame/revision, pose, idempotency key and scope" */
export type AnchorCreate = { parent: FrameRef; t: [number, number, number]; q: [number, number, number, number]; idempotencyKey: string; scope: string };
/** "immutable id, revision, pose, map revision and provenance" */
export type AnchorRecord = { id: string; revision: string; pose: Pose; mapRevision: string; provenance?: Record<string, unknown> };
/** "scoped, bounded radius and cursor" */
export type NearbyQuery = { scope: string; radiusM: number; cursor?: string };
export type AnchorPage = { anchors: readonly AnchorRecord[]; cursor?: string; approximate?: boolean };
export type SceneCheckRequest = Record<string, unknown>;
/** "local corrections only, with uncertainty and reason" */
export type SceneCheckResult = { correction: Pose | null; covariance6: readonly number[] | null; reason: string };

/** The contract interface, verbatim from sdk-v1 ("Language-neutral interface"). */
export interface SpatialSession {
  capabilities(): CapabilitySnapshot;
  subscribePose(handler: (p: PoseEstimate) => void): () => void;
  subscribeState(handler: (s: TrackingState) => void): () => void;
  localize(input: LocalizationRequest, signal?: AbortSignal): Promise<PoseEstimate>;
  createAnchor(input: AnchorCreate, signal?: AbortSignal): Promise<AnchorRecord>;
  resolveAnchor(id: string, signal?: AbortSignal): Promise<AnchorRecord>;
  nearbyAnchors(input: NearbyQuery, signal?: AbortSignal): Promise<AnchorPage>;
  checkScene(input: SceneCheckRequest): Promise<SceneCheckResult>;
  stop(): Promise<void>;
}
