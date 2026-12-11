using System;
using System.Collections.Generic;

namespace ArMap.Sdk
{
    // C# shapes of docs/contracts/sdk-v1.md (owned by ChatGPT). The adapter builds against them and does not
    // redefine them: when the common C# wrapper of the contract appears, these types are replaced by it.
    // CapabilitySnapshot is prose-only in the contract; its shape here is the adapter's reading.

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

    public enum SdkErrorCode { Unsupported, PermissionDenied, TrackingLost, RevisionMismatch, Conflict, Unauthorized, RateLimited, Network, InvalidArgument, Cancelled, Internal }

    public sealed class SdkException : Exception
    {
        public SdkErrorCode Code { get; }
        public bool Retryable { get; }
        public string RequestId { get; }
        public SdkException(SdkErrorCode code, string message, bool retryable = false, string requestId = null) : base(message) { Code = code; Retryable = retryable; RequestId = requestId; }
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

    // Inputs and records described in prose only by sdk-v1; minimal reading, same as sdk/web/src/sdk-types.ts.
    public sealed class LocalizationRequest { public string SpaceId; public string MapId; public string[] Methods; }
    public sealed class AnchorCreate { public FrameRef Parent; public RigidPose Pose; public string IdempotencyKey; public string Scope; }
    public sealed class AnchorRecord { public string Id; public string Revision; public SdkPose Pose; public string MapRevision; public IReadOnlyDictionary<string, object> Provenance; }
    public sealed class NearbyQuery { public string Scope; public double RadiusM; public string Cursor; }
    public sealed class AnchorPage { public IReadOnlyList<AnchorRecord> Anchors; public string Cursor; public bool Approximate; }
    public sealed class SceneCheckRequest { }
    public sealed class SceneCheckResult { public SdkPose? Correction; public double[] Covariance6; public string Reason; }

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
