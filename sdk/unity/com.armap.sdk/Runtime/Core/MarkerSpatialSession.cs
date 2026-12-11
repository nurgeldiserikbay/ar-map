using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

namespace ArMap.Sdk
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
    /// ISpatialSession (docs/contracts/sdk-v1.md) over local marker relocalization, for any Unity game. Same rules as
    /// sdk/web/src/session.ts:
    /// STANDARD (AR Foundation world tracking): the room pose holds while the world tracks; world loss drops it and the
    /// next fix opens a new epoch. LIGHT marker-relative (no world tracking): a pose only while a marker is seen, held
    /// for FreezeMs as Limited, then Lost. Estimates are uncalibrated. Single-threaded: call Push and Pump from the
    /// main thread; Pump (once per Update) delivers the latest state and pose only (bounded queue, latest wins).
    /// No callbacks after StopAsync; StopAsync is idempotent and cancels pending LocalizeAsync and anchor requests.
    /// Anchors (sdk-server-v1): with a MapContext and an IAnchorTransport, CreateAnchorAsync / ResolveAnchorAsync go
    /// to anchors-v2 bound to that context; without them they fail with Unsupported. Nearby and scene check stay
    /// Unsupported until the server has them.
    /// </summary>
    public sealed class MarkerSpatialSession : ISpatialSession
    {
        public const string LocalConvention = "ar-map/local-rh-y-up/v1";

        private readonly List<Action<PoseEstimate>> _poseHandlers = new List<Action<PoseEstimate>>();
        private readonly List<Action<TrackingState>> _stateHandlers = new List<Action<TrackingState>>();
        private readonly List<TaskCompletionSource<PoseEstimate>> _waiters = new List<TaskCompletionSource<PoseEstimate>>();

        private readonly string _mapId, _mapRevision, _frameId, _sessionId, _source;
        private readonly MapContext _context;
        private readonly IAnchorTransport _anchors;
        private readonly CancellationTokenSource _stopCts = new CancellationTokenSource();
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

        /// <summary>Legacy local marker session: mapId doubles as an ephemeral frame id; nothing can be persisted.</summary>
        public MarkerSpatialSession(string mapId, string mapRevision, bool worldTracking, double freezeMs = 300, string sessionId = null, string source = "marker-core")
            : this(mapId, mapRevision, null, null, worldTracking, freezeMs, sessionId, source) { }

        /// <summary>Session bound to a server map (sdk-server-v1 §2). The map FrameRef id is context.FrameId.</summary>
        public MarkerSpatialSession(MapContext context, IAnchorTransport anchors, bool worldTracking, double freezeMs = 300, string sessionId = null, string source = "marker-core")
            : this(context?.MapId, context?.MapRevision, context ?? throw new SdkException(SdkErrorCode.InvalidArgument, "context is required"), anchors, worldTracking, freezeMs, sessionId, source) { }

        private MarkerSpatialSession(string mapId, string mapRevision, MapContext context, IAnchorTransport anchors, bool worldTracking, double freezeMs, string sessionId, string source)
        {
            if (context != null && !context.IsValid) throw new SdkException(SdkErrorCode.InvalidArgument, "invalid map context");
            if (string.IsNullOrEmpty(mapId) || string.IsNullOrEmpty(mapRevision)) throw new SdkException(SdkErrorCode.InvalidArgument, "mapId and mapRevision are required");
            if (!(freezeMs >= 0) || double.IsInfinity(freezeMs)) throw new SdkException(SdkErrorCode.InvalidArgument, "freezeMs must be finite and >= 0");
            _mapId = mapId; _mapRevision = mapRevision; _frameId = context?.FrameId ?? mapId; _world = worldTracking; _freezeMs = freezeMs;
            _context = context; _anchors = anchors;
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
            if (_anchors != null) flags[Capability.SharedAnchors] = new CapabilityStatus(Availability.Available, "configured anchors-v2 server, bound to the map context");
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
            var child = new FrameRef(FrameKind.Map, _frameId, _mapRevision, LocalConvention);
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
            if (_delivered != _state) { _delivered = _state; foreach (var h in _stateHandlers.ToArray()) h(_state); }
            var p = _pending;
            _pending = null;
            if (p == null || _stopped) return;
            foreach (var h in _poseHandlers.ToArray()) h(p);
            if (p.Tracking == TrackingState.Tracking)
            {
                var ws = _waiters.ToArray();
                _waiters.Clear();
                foreach (var w in ws) w.TrySetResult(p);
            }
        }

        public IDisposable SubscribePose(Action<PoseEstimate> handler) => Subscribe(_poseHandlers, handler);
        public IDisposable SubscribeState(Action<TrackingState> handler) => Subscribe(_stateHandlers, handler);

        private IDisposable Subscribe<T>(List<Action<T>> list, Action<T> handler)
        {
            if (handler == null) throw new ArgumentNullException(nameof(handler));
            if (_stopped) return new Unsubscriber(() => { });
            list.Add(handler);
            return new Unsubscriber(() => list.Remove(handler));
        }

        private sealed class Unsubscriber : IDisposable
        {
            private Action _a;
            public Unsubscriber(Action a) { _a = a; }
            public void Dispose() { _a?.Invoke(); _a = null; }
        }

        /// <summary>Completes with the next Tracking estimate (delivered by Pump); cancelled by the token or StopAsync.</summary>
        public Task<PoseEstimate> LocalizeAsync(LocalizationRequest input, CancellationToken ct = default)
        {
            if (_stopped) return Task.FromException<PoseEstimate>(new SdkException(SdkErrorCode.Cancelled, "session stopped"));
            if (input?.SpaceId != null && input.SpaceId != _context?.SpaceId) return Task.FromException<PoseEstimate>(new SdkException(SdkErrorCode.InvalidArgument, "space is not the one this session is bound to"));
            if (input?.MapId != null && input.MapId != _mapId) return Task.FromException<PoseEstimate>(new SdkException(SdkErrorCode.InvalidArgument, "map is not the one this session tracks"));
            if (ct.IsCancellationRequested) return Task.FromException<PoseEstimate>(new SdkException(SdkErrorCode.Cancelled, "cancelled"));
            var tcs = new TaskCompletionSource<PoseEstimate>(TaskCreationOptions.RunContinuationsAsynchronously);
            _waiters.Add(tcs);
            if (ct.CanBeCanceled)
            {
                var reg = ct.Register(() => { _waiters.Remove(tcs); tcs.TrySetException(new SdkException(SdkErrorCode.Cancelled, "cancelled")); });
                tcs.Task.ContinueWith(_ => reg.Dispose(), TaskScheduler.Default);
            }
            return tcs.Task;
        }

        /// <summary>
        /// anchors-v2 create, then a read-back (sdk-server-v1 §2). input.Pose is T_map_from_anchor (see
        /// AnchorPoseFromSession). After an ambiguous failure repeat with the same key and pose.
        /// </summary>
        public async Task<AnchorRecord> CreateAnchorAsync(AnchorCreate input, CancellationToken ct = default)
        {
            var tr = RequireAnchors("CreateAnchor");
            if (input == null || !Ids.Valid(input.IdempotencyKey) || !input.Pose.IsRigid)
                throw new SdkException(SdkErrorCode.InvalidArgument, "CreateAnchor: an idempotency key and a rigid T_map_from_anchor are required");
            var receipt = await Call(c => tr.CreateAsync(input.IdempotencyKey, input.Pose, c), ct).ConfigureAwait(false);
            return await ResolveAnchorAsync(receipt.AnchorId, ct).ConfigureAwait(false);
        }

        public async Task<AnchorRecord> ResolveAnchorAsync(string id, CancellationToken ct = default)
        {
            var tr = RequireAnchors("ResolveAnchor");
            if (!Ids.Valid(id)) throw new SdkException(SdkErrorCode.InvalidArgument, "invalid anchor id");
            var a = await Call(c => tr.ResolveAsync(id, c), ct).ConfigureAwait(false);
            if (a == null || a.Pose.Child.Kind != FrameKind.Anchor || a.Id != id || !a.Pose.Transform.IsRigid) throw new SdkException(SdkErrorCode.Internal, "malformed anchor record");
            // The transport checks this too; the session must not apply a pose of another map state.
            if (a.MapRevision != _context.MapRevision || a.Generation != _context.Generation || a.Pose.Parent.Kind != FrameKind.Map || a.Pose.Parent.Id != _context.FrameId)
                throw new SdkException(SdkErrorCode.RevisionMismatch, "anchor does not belong to the session map context");
            return a;
        }

        /// <summary>
        /// T_map_from_anchor for AnchorCreate from a placement in the session frame and the current estimate
        /// T_session_from_map (sdk-server-v1 forbids sending the session pose itself).
        /// </summary>
        public static RigidPose AnchorPoseFromSession(PoseEstimate estimate, RigidPose sessionFromAnchor)
        {
            if (estimate == null || (estimate.Tracking != TrackingState.Tracking && estimate.Tracking != TrackingState.Limited)) throw new SdkException(SdkErrorCode.TrackingLost, "no current map pose");
            if (!sessionFromAnchor.IsRigid || !estimate.Pose.Transform.IsRigid) throw new SdkException(SdkErrorCode.InvalidArgument, "pose is not rigid");
            return Poses.Compose(Poses.Invert(estimate.Pose.Transform), sessionFromAnchor);
        }

        private IAnchorTransport RequireAnchors(string what)
        {
            if (_stopped) throw new SdkException(SdkErrorCode.Cancelled, "session stopped");
            if (_anchors == null) throw new SdkException(SdkErrorCode.Unsupported, what + ": no anchor server configured for this session");
            return _anchors;
        }

        /// <summary>One transport call that StopAsync and the caller's token both cancel; foreign errors become Internal.</summary>
        private async Task<T> Call<T>(Func<CancellationToken, Task<T>> fn, CancellationToken ct)
        {
            if (ct.IsCancellationRequested) throw new SdkException(SdkErrorCode.Cancelled, "cancelled");
            using (var linked = CancellationTokenSource.CreateLinkedTokenSource(ct, _stopCts.Token))
            {
                try
                {
                    var r = await fn(linked.Token).ConfigureAwait(false);
                    if (linked.IsCancellationRequested) throw Cancelled();
                    return r;
                }
                catch (Exception) when (linked.IsCancellationRequested) { throw Cancelled(); }
                catch (SdkException) { throw; }
                catch (Exception) { throw new SdkException(SdkErrorCode.Internal, "anchor transport failed"); }
            }
        }

        private SdkException Cancelled() => new SdkException(SdkErrorCode.Cancelled, _stopped ? "session stopped" : "cancelled");

        public Task<AnchorPage> NearbyAnchorsAsync(NearbyQuery input, CancellationToken ct = default) => Task.FromException<AnchorPage>(Unsupported("NearbyAnchors"));
        public Task<SceneCheckResult> CheckSceneAsync(SceneCheckRequest input) => Task.FromException<SceneCheckResult>(Unsupported("CheckScene"));
        private SdkException Unsupported(string what) => new SdkException(_stopped ? SdkErrorCode.Cancelled : SdkErrorCode.Unsupported, what + ": not implemented by the server yet (sdk-server-v1)");

        /// <summary>Idempotent. Delivers Stopped once, cancels pending LocalizeAsync; then no handler is called again.</summary>
        public Task StopAsync()
        {
            if (_stopped) return Task.CompletedTask;
            _stopped = true;
            _state = TrackingState.Stopped;
            _pending = null;
            var hs = _stateHandlers.ToArray();
            _poseHandlers.Clear();
            _stateHandlers.Clear();
            foreach (var h in hs) h(TrackingState.Stopped);
            var ws = _waiters.ToArray();
            _waiters.Clear();
            foreach (var w in ws) w.TrySetException(new SdkException(SdkErrorCode.Cancelled, "session stopped"));
            _stopCts.Cancel();
            return Task.CompletedTask;
        }
    }
}
