using System;
using System.Collections.Generic;

namespace ArMap.Sdk
{
    // C# shapes of docs/contracts/sdk-v1.md and docs/contracts/sdk-server-v1.md (owned by ChatGPT). The adapter
    // builds against them and does not redefine them: when the common C# wrapper of the contract appears, these
    // types are replaced by it. Same shapes as sdk/web/src/sdk-types.ts.

    public enum FrameKind { Session, Map, Anchor, Marker, Enu, Ecef, Camera }

    public readonly struct FrameRef : IEquatable<FrameRef>
    {
        public readonly FrameKind Kind;
        public readonly string Id, Revision, Convention;
        public FrameRef(FrameKind kind, string id, string revision, string convention) { Kind = kind; Id = id; Revision = revision; Convention = convention; }
        public bool Equals(FrameRef o) => Kind == o.Kind && Id == o.Id && Revision == o.Revision && Convention == o.Convention;
        public override bool Equals(object obj) => obj is FrameRef o && Equals(o);
        public override int GetHashCode() => HashCode.Combine(Kind, Id, Revision, Convention);
    }

    /// <summary>T_parent_from_child: p_parent = R(q) p_child + t. q is Hamilton [x, y, z, w].</summary>
    public readonly struct SdkPose
    {
        public readonly FrameRef Parent, Child;
        public readonly RigidPose Transform;
        public SdkPose(FrameRef parent, FrameRef child, RigidPose transform) { Parent = parent; Child = child; Transform = transform; }
    }

    public enum TrackingState { Initializing, Tracking, Limited, Lost, Stopped }
    public enum Consistency { Unverified, Consistent, Conflict }

    public sealed class PoseEstimate
    {
        public SdkPose Pose;
        /// <summary>36 values or null (null here: the marker adapter is uncalibrated).</summary>
        public double[] Covariance6;
        public bool[] ObservedDofs;
        public string Source;
        public string CorrelationGroup;
        public double CaptureMonotonicMs;
        public string SessionEpoch;
        public TrackingState Tracking;
        public Consistency Consistency;
        public bool Calibrated;
    }

    public enum SdkErrorCode { Unsupported, PermissionDenied, TrackingLost, RevisionMismatch, Conflict, Unauthorized, RateLimited, Network, InvalidArgument, NotFound, Cancelled, Internal }

    /// <summary>Why the server answered 409 (sdk-server-v1). StaleVersion: the anchor or map head moved since it
    /// was read; re-read and retry with fresh state. IdempotencyConflict: the Idempotency-Key was already used for a
    /// different request; retry with a new key.</summary>
    public enum ConflictReason { StaleVersion, IdempotencyConflict }

    public sealed class SdkException : Exception
    {
        public SdkErrorCode Code { get; }
        public bool Retryable { get; }
        public string RequestId { get; }
        /// <summary>Set only for Conflict when the server named a known reason; otherwise null.</summary>
        public ConflictReason? Reason { get; }
        public SdkException(SdkErrorCode code, string message, bool retryable = false, string requestId = null, ConflictReason? reason = null) : base(message) { Code = code; Retryable = retryable; RequestId = requestId; Reason = code == SdkErrorCode.Conflict ? reason : null; }
    }

    public enum Capability { Camera, Orientation, Metric6Dof, PersistentRelocalization, PlaneHitTest, Depth, LightEstimate, MarkerDetection, BackgroundTracking, GeoPosition, SharedAnchors }
    public enum Availability { Available, Unavailable, Unknown }
    public enum SessionMode { Full, Standard, Light, Virtual }

    public readonly struct CapabilityStatus
    {
        public readonly Availability Status;
        public readonly string Reason;
        public CapabilityStatus(Availability status, string reason = null) { Status = status; Reason = reason; }
    }

    public sealed class CapabilitySnapshot
    {
        public IReadOnlyDictionary<Capability, CapabilityStatus> Flags;
        public SessionMode Mode;
        /// <summary>"marker-relative" or "orientation-only" in LIGHT, else null.</summary>
        public string Submode;
        public string Reason;
        public string Epoch;
    }
}

namespace ArMap.Sdk
{
    using System.Threading;
    using System.Threading.Tasks;

    // sdk-server-v1 §2 and its reserved types.
    /// <summary>Server map a session is bound to at start. The map FrameRef id is FrameId, not MapId.</summary>
    public sealed class MapContext
    {
        public readonly string SpaceId, MapId, FrameId, MapRevision;
        /// <summary>Nonnegative safe integer (≤ 2^53 − 1, the same bound as the web wrapper).</summary>
        public readonly long Generation;
        public MapContext(string spaceId, string mapId, string frameId, string mapRevision, long generation)
        {
            SpaceId = spaceId; MapId = mapId; FrameId = frameId; MapRevision = mapRevision; Generation = generation;
        }
        public bool IsValid => Ids.Valid(SpaceId) && Ids.Valid(MapId) && Ids.Valid(FrameId) && Ids.Valid(MapRevision) && Generation >= 0 && Generation <= Ids.MaxSafeInteger;
    }

    public static class Ids
    {
        public const long MaxSafeInteger = 9007199254740991;
        /// <summary>[A-Za-z0-9_-]{1,80}, as everywhere in the server API.</summary>
        public static bool Valid(string x)
        {
            if (string.IsNullOrEmpty(x) || x.Length > 80) return false;
            foreach (var c in x) if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-')) return false;
            return true;
        }
    }

    /// <summary>Optional fields mean "the configured context", never arbitrary access.</summary>
    public sealed class LocalizationRequest { public string SpaceId; public string MapId; public string[] Methods; }
    /// <summary>Pose is T_map_from_anchor in metres (never T_session_from_anchor).</summary>
    public sealed class AnchorCreate { public RigidPose Pose; public string IdempotencyKey; }
    /// <summary>Pose change of an existing anchor: compare-and-set on the AnchorVersion the caller last saw. Pose is T_map_from_anchor.</summary>
    public sealed class AnchorUpdate { public string AnchorVersion; public RigidPose Pose; }
    /// <summary>Options of MarkerSpatialSession.StartAnchorSync.</summary>
    public sealed class AnchorSyncOptions
    {
        /// <summary>Poll period while healthy, ms; 1000–60000 (spatial-sync-client-v1 suggests 2–5 s).</summary>
        public int IntervalMs = 3000;
        /// <summary>± fraction of random jitter on every delay, 0–0.5.</summary>
        public double Jitter = 0.2;
        /// <summary>Upper bound of the exponential backoff after transient failures, ms.</summary>
        public int MaxBackoffMs = 60000;
        /// <summary>Test hooks: monotonic clock in ms and a [0,1) random source.</summary>
        public Func<double> NowMs;
        public Func<double> Random;
    }
    /// <summary>Child (anchor) revision = immutable creation revision; parent (map) revision = current resolved revision.</summary>
    public sealed class AnchorRecord
    {
        public string Id; public SdkPose Pose; public string CreatedRevision; public string MapRevision; public long Generation; public double[] Covariance6;
        /// <summary>Per-anchor edit version (anchor-lifecycle-v1), decimal string ≥ 1; needed for update and delete. Additive.</summary>
        public string AnchorVersion;
    }
    public sealed class NearbyQuery { public V3 Center; public double RadiusM; public string Cursor; }
    public sealed class AnchorPage { public IReadOnlyList<AnchorRecord> Anchors; public string Cursor; public bool Approximate; }
    public sealed class SceneCheckRequest { public PoseEstimate Pose; }
    public sealed class SceneCheckResult { public SdkPose? Correction; public double[] Covariance6; public string Reason; }

    /// <summary>Wire receipt of a create (anchors-v2): the id, and whether it was an idempotent replay.</summary>
    public readonly struct AnchorReceipt
    {
        public readonly string AnchorId;
        public readonly bool Replayed;
        public AnchorReceipt(string anchorId, bool replayed) { AnchorId = anchorId; Replayed = replayed; }
    }

    /// <summary>
    /// Anchor transport bound to one MapContext: the C# shape of createAnchorClient() in
    /// contracts/sdk-anchor-client.mjs. Fails with SdkException carrying the contract's error code.
    /// </summary>
    public interface IAnchorTransport
    {
        Task<AnchorReceipt> CreateAsync(string idempotencyKey, RigidPose mapFromAnchor, CancellationToken ct);
        Task<AnchorRecord> ResolveAsync(string anchorId, CancellationToken ct);
    }

    /// <summary>Receipt of an anchor update or delete (anchor-lifecycle-v1): the new anchor version.</summary>
    public readonly struct AnchorMutation
    {
        public readonly string AnchorId, AnchorVersion;
        public readonly bool Deleted;
        public AnchorMutation(string anchorId, string anchorVersion, bool deleted) { AnchorId = anchorId; AnchorVersion = anchorVersion; Deleted = deleted; }
    }

    /// <summary>
    /// Anchor transport that can also edit (anchor-lifecycle-v1): PATCH / DELETE, compare-and-set on the anchor
    /// version and the map head, no automatic retry (Conflict means re-read first).
    /// </summary>
    public interface IAnchorEditTransport : IAnchorTransport
    {
        Task<AnchorMutation> UpdateAsync(string anchorId, string anchorVersion, RigidPose mapFromAnchor, CancellationToken ct);
        Task<AnchorMutation> DeleteAsync(string anchorId, string anchorVersion, CancellationToken ct);
    }

    public enum AnchorSyncStatus { Idle, Syncing, Ready, Stale, Reset, Unauthorized, Closed }

    /// <summary>Synchronized view of every anchor of a map context; Anchors is empty unless Status is Ready.</summary>
    public sealed class AnchorSyncSnapshot
    {
        public AnchorSyncStatus Status;
        public string Cursor;
        public IReadOnlyList<AnchorRecord> Anchors;
    }

    /// <summary>Delivered by Pump: a committed snapshot, or an error (Final: the sync loop has ended).</summary>
    public sealed class AnchorSyncEvent
    {
        public AnchorSyncSnapshot Snapshot;
        public SdkException Error;
        public bool Final;
    }

    /// <summary>
    /// Sync transport bound to one MapContext: the C# shape of createSpatialSyncClient() in
    /// contracts/spatial-sync-client.mjs (spatial-sync-client-v1). RefreshAsync is called serially.
    /// </summary>
    public interface ISpatialSyncTransport
    {
        AnchorSyncSnapshot Snapshot();
        Task<AnchorSyncSnapshot> RefreshAsync(CancellationToken ct);
        void Close();
    }

    /// <summary>
    /// The contract interface of sdk-v1 in C#: same semantics as the TypeScript SpatialSession, with C# ownership
    /// rules (subscriptions are IDisposable, async calls take a CancellationToken; cancelling = AbortSignal).
    /// </summary>
    public interface ISpatialSession
    {
        CapabilitySnapshot Capabilities();
        IDisposable SubscribePose(Action<PoseEstimate> handler);
        IDisposable SubscribeState(Action<TrackingState> handler);
        Task<PoseEstimate> LocalizeAsync(LocalizationRequest input, CancellationToken ct = default);
        Task<AnchorRecord> CreateAnchorAsync(AnchorCreate input, CancellationToken ct = default);
        Task<AnchorRecord> ResolveAnchorAsync(string id, CancellationToken ct = default);
        Task<AnchorPage> NearbyAnchorsAsync(NearbyQuery input, CancellationToken ct = default);
        Task<SceneCheckResult> CheckSceneAsync(SceneCheckRequest input);
        Task StopAsync();
    }
}
