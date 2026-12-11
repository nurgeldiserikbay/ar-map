using System;
using System.Collections.Generic;

namespace ArMap.Integration
{
    public enum WorldTracking { Tracking, Limited, Lost, None }
    public enum FixKind { None, Ok, Conflict }

    /// <summary>Structural equivalent of marker-core's RelocOutcome as the session needs it.</summary>
    public readonly struct RoomFix
    {
        public readonly FixKind Kind;
        public readonly RigidPose SessionFromRoom;
        public readonly Consistency Consistency;
        private RoomFix(FixKind kind, RigidPose p, Consistency c) { Kind = kind; SessionFromRoom = p; Consistency = c; }
        public static readonly RoomFix NoFix = new RoomFix(FixKind.None, default, Consistency.Unverified);
        public static readonly RoomFix ConflictFix = new RoomFix(FixKind.Conflict, default, Consistency.Conflict);
        public static RoomFix Ok(RigidPose sessionFromRoom, Consistency c) => new RoomFix(FixKind.Ok, sessionFromRoom, c == Consistency.Conflict ? throw new ArgumentException("an ok fix cannot be a conflict") : c);

        /// <summary>
        /// One bound marker seen: sessionFromRoom = sessionFromMarker · roomFromMarker⁻¹. Always Unverified: a single
        /// moved marker cannot verify room identity (spatial-frames-v1). Multi-marker consensus lives in marker-core.
        /// </summary>
        public static RoomFix FromSingleMarker(RigidPose sessionFromMarker, RigidPose roomFromMarker)
        {
            if (!sessionFromMarker.IsRigid || !roomFromMarker.IsRigid) return NoFix;
            var inv = new Q4(-roomFromMarker.Q.X, -roomFromMarker.Q.Y, -roomFromMarker.Q.Z, roomFromMarker.Q.W);
            var q = Mul(sessionFromMarker.Q, inv);
            var t = sessionFromMarker.T - q.Rotate(roomFromMarker.T);
            return Ok(new RigidPose(t, q), Consistency.Unverified);
        }

        internal static Q4 Mul(Q4 a, Q4 b) => new Q4(
            a.W * b.X + a.X * b.W + a.Y * b.Z - a.Z * b.Y,
            a.W * b.Y - a.X * b.Z + a.Y * b.W + a.Z * b.X,
            a.W * b.Z + a.X * b.Y - a.Y * b.X + a.Z * b.W,
            a.W * b.W - a.X * b.X - a.Y * b.Y - a.Z * b.Z);
    }

    public readonly struct FrameSample
    {
        public readonly double CaptureMonotonicMs;
        public readonly WorldTracking World;
        public readonly RoomFix Fix;
        public FrameSample(double captureMonotonicMs, WorldTracking world, RoomFix fix) { CaptureMonotonicMs = captureMonotonicMs; World = world; Fix = fix; }
    }

    /// <summary>
    /// SpatialSession of docs/contracts/sdk-v1.md over local marker relocalization, for Unity games. Same rules as
    /// integrations/web/src/session.ts:
    /// STANDARD (AR Foundation world tracking): the room pose holds while the world tracks; world loss drops it and the
    /// next fix opens a new epoch. LIGHT marker-relative (no world tracking): a pose only while a marker is seen, held
    /// for FreezeMs as Limited, then Lost. Estimates are uncalibrated. Single-threaded: call Push and Pump from the
    /// main thread; Pump (once per Update) delivers the latest state and pose only (bounded queue, latest wins).
    /// No callbacks after Stop; Stop is idempotent. Server-backed calls are Unsupported here.
    /// </summary>
    public sealed class MarkerSpatialSession
    {
        public const string LocalConvention = "ar-map/local-rh-y-up/v1";

        public event Action<PoseEstimate> PoseUpdated;
        public event Action<TrackingState> StateChanged;

        private readonly string _mapId, _mapRevision, _sessionId, _source;
        private readonly bool _world;
        private readonly double _freezeMs;

        private bool _stopped;
        private TrackingState _state = TrackingState.Initializing;
        private TrackingState? _delivered;
        private PoseEstimate _pending;
        private long _epoch;
        private bool _fresh = true;
        private RigidPose? _room;
        private Consistency _consistency = Consistency.Unverified;
        private double _lastSeen = double.NegativeInfinity, _lastCapture = double.NegativeInfinity;

        public MarkerSpatialSession(string mapId, string mapRevision, bool worldTracking, double freezeMs = 300, string sessionId = null, string source = "marker-core")
        {
            if (string.IsNullOrEmpty(mapId) || string.IsNullOrEmpty(mapRevision)) throw new SdkException(SdkErrorCode.InvalidArgument, "mapId and mapRevision are required");
            if (!(freezeMs >= 0) || double.IsInfinity(freezeMs)) throw new SdkException(SdkErrorCode.InvalidArgument, "freezeMs must be finite and >= 0");
            _mapId = mapId; _mapRevision = mapRevision; _world = worldTracking; _freezeMs = freezeMs;
            _sessionId = sessionId ?? "s-" + Guid.NewGuid().ToString("N").Substring(0, 16);
            _source = source;
        }

        public TrackingState State => _state;
        public string SessionEpoch => _sessionId + "#" + _epoch;

        public CapabilitySnapshot Capabilities()
        {
            var flags = new Dictionary<Capability, CapabilityStatus>();
            foreach (Capability c in Enum.GetValues(typeof(Capability))) flags[c] = new CapabilityStatus(Availability.Unavailable, "not provided by the marker adapter");
            flags[Capability.Camera] = new CapabilityStatus(Availability.Available);
            flags[Capability.MarkerDetection] = new CapabilityStatus(Availability.Available);
            flags[Capability.PersistentRelocalization] = new CapabilityStatus(Availability.Available, "printed-marker bindings of one room");
            if (_world)
            {
                flags[Capability.Metric6Dof] = new CapabilityStatus(Availability.Available, "platform world tracking");
                flags[Capability.Orientation] = new CapabilityStatus(Availability.Available);
                return new CapabilitySnapshot { Flags = flags, Mode = SessionMode.Standard, Epoch = SessionEpoch };
            }
            flags[Capability.Orientation] = new CapabilityStatus(Availability.Unknown, "only while a marker is seen");
            return new CapabilitySnapshot { Flags = flags, Mode = SessionMode.Light, Submode = "marker-relative", Reason = "no world tracking: pose only while a marker is in view", Epoch = SessionEpoch };
        }

        /// <summary>Feed one frame. False when ignored (stopped, stale, out of order or non-rigid).</summary>
        public bool Push(FrameSample s)
        {
            if (_stopped) return false;
            double now = s.CaptureMonotonicMs;
            if (!V3.Fin(now) || now <= _lastCapture) return false;
            if (s.Fix.Kind == FixKind.Ok && !s.Fix.SessionFromRoom.IsRigid) return false;
            _lastCapture = now;
            if (_world) StepStandard(s); else StepLight(s);
            return true;
        }

        /// <summary>LIGHT: advance time without a camera frame so a held pose expires.</summary>
        public void Tick(double nowMonotonicMs)
        {
            if (_stopped || _world || !V3.Fin(nowMonotonicMs)) return;
            if (_room.HasValue && nowMonotonicMs - _lastSeen > _freezeMs) LoseRoom();
        }

        private void StepStandard(FrameSample s)
        {
            if (s.World == WorldTracking.Lost || s.World == WorldTracking.None) { LoseRoom(); return; }
            if (s.Fix.Kind == FixKind.Ok) { _room = s.Fix.SessionFromRoom; _consistency = s.Fix.Consistency; }
            else if (s.Fix.Kind == FixKind.Conflict && _room.HasValue) _consistency = Consistency.Conflict;
            if (!_room.HasValue) return;
            Emit(s.World == WorldTracking.Limited || _consistency == Consistency.Conflict ? TrackingState.Limited : TrackingState.Tracking, s.CaptureMonotonicMs);
        }

        private void StepLight(FrameSample s)
        {
            if (s.Fix.Kind == FixKind.Ok)
            {
                _room = s.Fix.SessionFromRoom; _consistency = s.Fix.Consistency; _lastSeen = s.CaptureMonotonicMs;
                Emit(TrackingState.Tracking, s.CaptureMonotonicMs);
                return;
            }
            if (!_room.HasValue) return;
            if (s.CaptureMonotonicMs - _lastSeen > _freezeMs) { LoseRoom(); return; }
            if (s.Fix.Kind == FixKind.Conflict) _consistency = Consistency.Conflict;
            Emit(TrackingState.Limited, _lastSeen);
        }

        private void LoseRoom()
        {
            _room = null;
            _consistency = Consistency.Unverified;
            _pending = null; // never deliver a pose from before the loss
            _fresh = true;
            _state = TrackingState.Lost;
        }

        private void Emit(TrackingState tracking, double captureMs)
        {
            if (!_room.HasValue) return;
            if (_fresh) { _epoch++; _fresh = false; }
            var parent = new FrameRef(FrameKind.Session, _sessionId, _epoch.ToString(), LocalConvention);
            var child = new FrameRef(FrameKind.Map, _mapId, _mapRevision, LocalConvention);
            _pending = new PoseEstimate
            {
                Pose = new SdkPose(parent, child, _room.Value),
                Covariance6 = null,
                ObservedDofs = new[] { true, true, true, true, true, true },
                Source = _source,
                CorrelationGroup = "marker:" + _mapId,
                CaptureMonotonicMs = captureMs,
                SessionEpoch = SessionEpoch,
                Tracking = tracking,
                Consistency = _consistency,
                Calibrated = false,
            };
            _state = tracking;
        }

        /// <summary>Deliver the latest state change and pose. Call once per frame (Update).</summary>
        public void Pump()
        {
            if (_stopped) return;
            if (_delivered != _state) { _delivered = _state; StateChanged?.Invoke(_state); }
            var p = _pending;
            _pending = null;
            if (p != null && !_stopped) PoseUpdated?.Invoke(p);
        }

        public void CreateAnchor() => throw Unsupported("CreateAnchor");
        public void ResolveAnchor() => throw Unsupported("ResolveAnchor");
        public void NearbyAnchors() => throw Unsupported("NearbyAnchors");
        public void CheckScene() => throw Unsupported("CheckScene");
        private SdkException Unsupported(string what) => new SdkException(_stopped ? SdkErrorCode.Cancelled : SdkErrorCode.Unsupported, what + ": not provided by the local marker adapter (server API)");

        /// <summary>Idempotent. Delivers Stopped once, then no handler is called again.</summary>
        public void Stop()
        {
            if (_stopped) return;
            _stopped = true;
            _state = TrackingState.Stopped;
            _pending = null;
            var h = StateChanged;
            PoseUpdated = null;
            StateChanged = null;
            h?.Invoke(TrackingState.Stopped);
        }
    }
}
