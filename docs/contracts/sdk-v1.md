# SDK v1 — proposed cross-platform contracts
2026-12-11. Companion: spatial-frames-v1.md, uncertainty-v1.md. This is the language-neutral interface specification. Web and Unity adapters implement subsets; sdk-server-v1.md and anchor-lifecycle-v1.md define subsequent normative clarifications. Native Android and iOS parity is not established.

## Capability negotiation
Discover actual capabilities at runtime, not device model alone. independent flags: camera, orientation, metric6dof, persistentRelocalization, planeHitTest, depth, lightEstimate, markerDetection, backgroundTracking, geoPosition, sharedAnchors. Each has available/unavailable/unknown and reason. Permissions and feature availability re-evaluated after resume. Modes FULL (6DoF+depth), STANDARD (6DoF), LIGHT (marker-relative or orientation-only, explicit submode), VIRTUAL (no AR). Marker-only mode works only while a valid marker pose is observed; loss freezes briefly or hides world-locked objects, never pretends to track. GPS-only direction indicator not a precision world anchor. Game declares required/optional capabilities; SDK reports unmet requirements and safe fallback. Full ARCore replacement is not a promise.

## Language-neutral interface (TypeScript notation)
```ts
type FrameRef = { kind: 'session'|'map'|'anchor'|'marker'|'enu'|'ecef'|'camera'; id: string; revision: string; convention: string };
type Pose = { parent: FrameRef; child: FrameRef; t: [number,number,number]; q: [number,number,number,number] };
type TrackingState = 'initializing'|'tracking'|'limited'|'lost'|'stopped';
type PoseEstimate = { pose: Pose; covariance6: readonly number[] | null; observedDofs: readonly boolean[]; source: string; correlationGroup: string; captureMonotonicMs: number; sessionEpoch: string; tracking: TrackingState; consistency: 'unverified'|'consistent'|'conflict'; calibrated: boolean };
type SDKError = { code: 'UNSUPPORTED'|'PERMISSION_DENIED'|'TRACKING_LOST'|'REVISION_MISMATCH'|'CONFLICT'|'UNAUTHORIZED'|'RATE_LIMITED'|'NETWORK'|'INVALID_ARGUMENT'|'NOT_FOUND'|'CANCELLED'|'INTERNAL'; retryable: boolean; requestId?: string; reason?: 'STALE_VERSION'|'IDEMPOTENCY_CONFLICT' };
interface SpatialSession {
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
```
CapabilitySnapshot carries flags, selected mode/submode, reason and epoch; LocalizationRequest identifies authorized space and method preferences, never arbitrary cross-tenant access. AnchorCreate carries parent frame/revision, pose, idempotency key and scope; AnchorRecord contains immutable id, revision, pose, map revision and provenance (optional marker dictionary/instance/bindingVersion). NearbyQuery is scoped, bounded radius and cursor; approximate geo results marked approximate. SceneCheckResult suggests local corrections only, with uncertainty and reason; cannot persist map changes. observedDofs length=6, covariance length=36. Errors are typed across languages. Async calls cancel on stop; no callbacks after stop completes; stop idempotent. Bounded pose queue, latest sample wins; no network request per camera frame. Capture time is monotonic within session, wall time separate. Epoch changes invalidate stale poses; do not extrapolate indefinitely.

## Provider and security contract
Provider declares capabilities, coordinate convention, availability, license/data policy, local/cloud and storage permission. Router picks per capability (not single global provider); policy and consent enforced before invocation, no debug bypass in production. Local tracking continues offline when supported; persistent writes queued only with valid scope and revision, idempotent retries, rejected on revoked authorization. Public app key identifies project, not user; server verifies user/session and object ACL independently. Child policy enforced server-side and local; no raw frames or private descriptors in logs. Versioned marker binding is provenance, not authentication. Sign trusted room exports before cross-device sharing; unsigned local prototype imports explicitly untrusted. SDK does not implement game physics or content; exposes geometry/occlusion/light capabilities via optional future modules.

## Compatibility and acceptance
See [Game integration compatibility policy](compatibility-v1.md) for the pilot baseline and release checks.

Same semantic contract across TS/C#/Kotlin/Swift, platform-specific memory/callback ownership. Version API major for incompatible changes, tolerate additive fields only where schema permits; negotiate supported versions, reject unknown conventions. Shared conformance tests: frame vectors, permission denial, unsupported camera, marker loss, stop/cancel, stale revision, provider switch, offline/online, cross-tenant denial, duplicate write. First prototype adapters must identify uncalibrated estimates and report marker-only mode. No claim of parity until real Android/iOS/Web tests. Initial web adapter can wrap current marker-core, but not expose its verified boolean as global trust.
