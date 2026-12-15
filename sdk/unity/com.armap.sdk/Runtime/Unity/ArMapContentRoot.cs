using System;
using UnityEngine;
using UnityEngine.Events;

namespace ArMap.Sdk.Unity
{
    /// <summary>
    /// Keeps game content in its place in the room: put this on the parent of everything that
    /// is laid out in room (map) coordinates, then call <see cref="Bind"/> with a session.
    ///
    /// Every frame the root's local pose becomes the session's latest map pose (ar-map frame
    /// converted to Unity axes); small corrections are blended over <see cref="smoothingSeconds"/>,
    /// a new session epoch (after a loss) or a jump above <see cref="snapDistanceM"/> moves it at once.
    /// The content (the root's children, or <see cref="content"/>) is shown only in the tracking
    /// states the game allows. Engine and game agnostic: no game-specific types.
    /// </summary>
    [DisallowMultipleComponent]
    public sealed class ArMapContentRoot : MonoBehaviour
    {
        [Tooltip("Object to show/hide with tracking. Empty: this object's children.")]
        public GameObject content;

        [Tooltip("Show content while tracking is Limited (pose may be a bit off).")]
        public bool showWhileLimited = true;

        [Tooltip("Blend time for small corrections, seconds (0 = jump at once).")]
        [Min(0f)] public float smoothingSeconds = 0.15f;

        [Tooltip("A correction larger than this (metres) is applied at once, not blended.")]
        [Min(0f)] public float snapDistanceM = 0.5f;

        [Tooltip("Call MarkerSpatialSession.Pump() from Update (turn off if the game pumps it).")]
        public bool pumpSession = true;

        /// <summary>Raised when content visibility changes (true = shown).</summary>
        public UnityEvent<bool> visibilityChanged = new UnityEvent<bool>();

        /// <summary>Raised on every tracking state change of the session.</summary>
        public event Action<TrackingState> TrackingChanged;

        public TrackingState Tracking { get; private set; } = TrackingState.Initializing;
        public bool HasPose { get; private set; }
        public bool ContentVisible { get; private set; }
        /// <summary>The latest pose estimate delivered by the session (null before the first).</summary>
        public PoseEstimate LastEstimate { get; private set; }

        private ISpatialSession _session;
        private IDisposable _poseSub, _stateSub;
        private Vector3 _targetPos;
        private Quaternion _targetRot = Quaternion.identity;
        private string _epoch;
        private bool _snapNext = true;
        private bool _visibilityKnown;

        /// <summary>Start following a session (replaces the previous one). The session stays owned by the caller.</summary>
        public void Bind(ISpatialSession session)
        {
            Unbind();
            _session = session ?? throw new ArgumentNullException(nameof(session));
            _poseSub = session.SubscribePose(OnPose);
            _stateSub = session.SubscribeState(OnState);
            _snapNext = true;
            ApplyVisibility();
        }

        /// <summary>Stop following; content is hidden until the next Bind.</summary>
        public void Unbind()
        {
            _poseSub?.Dispose();
            _stateSub?.Dispose();
            _poseSub = _stateSub = null;
            _session = null;
            HasPose = false;
            LastEstimate = null;
            _epoch = null;
            Tracking = TrackingState.Initializing;
            ApplyVisibility();
        }

        private void OnPose(PoseEstimate e)
        {
            UnityConvert.MapPoseInUnity(e, out var p, out var r);
            if (e.SessionEpoch != _epoch) _snapNext = true; // new epoch: the old pose means nothing
            if (HasPose && Vector3.Distance(p, _targetPos) > snapDistanceM) _snapNext = true;
            _epoch = e.SessionEpoch;
            _targetPos = p;
            _targetRot = r;
            HasPose = true;
            LastEstimate = e;
        }

        private void OnState(TrackingState s)
        {
            if (s == TrackingState.Lost || s == TrackingState.Stopped) _snapNext = true;
            if (s == Tracking) return;
            Tracking = s;
            TrackingChanged?.Invoke(s);
        }

        private void Update()
        {
            if (pumpSession && _session is MarkerSpatialSession m) m.Pump();
            Step(Time.deltaTime);
        }

        /// <summary>One frame of following (Update calls it; public so tests and custom loops can drive it).</summary>
        public void Step(float deltaSeconds)
        {
            if (HasPose)
            {
                var t = transform;
                if (_snapNext || smoothingSeconds <= 0f)
                {
                    t.SetLocalPositionAndRotation(_targetPos, _targetRot);
                    _snapNext = false;
                }
                else
                {
                    // Exponential approach: frame-rate independent, reaches ~95 % in 3·smoothingSeconds.
                    float a = 1f - Mathf.Exp(-Mathf.Max(0f, deltaSeconds) / smoothingSeconds);
                    t.GetLocalPositionAndRotation(out var p, out var r);
                    t.SetLocalPositionAndRotation(Vector3.Lerp(p, _targetPos, a), Quaternion.Slerp(r, _targetRot, a));
                }
            }
            ApplyVisibility();
        }

        private bool WantVisible() =>
            _session != null && HasPose &&
            (Tracking == TrackingState.Tracking || (showWhileLimited && Tracking == TrackingState.Limited));

        private void ApplyVisibility()
        {
            bool v = WantVisible();
            if (_visibilityKnown && v == ContentVisible) return;
            _visibilityKnown = true;
            ContentVisible = v;
            if (content != null) content.SetActive(v);
            else foreach (Transform c in transform) c.gameObject.SetActive(v);
            visibilityChanged.Invoke(v);
        }

        private void OnDestroy() => Unbind();
    }
}
