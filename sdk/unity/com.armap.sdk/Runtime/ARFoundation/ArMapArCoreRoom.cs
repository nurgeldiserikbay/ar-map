using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.XR.ARFoundation;
using ArMap.Sdk.Unity;

namespace ArMap.Sdk.ARFoundation
{
    /// <summary>
    /// The real room on a phone with ARCore: ARCore's feature points (<see cref="ARPointCloudManager"/>), put into the
    /// marker's map frame, feed the same room builder the native tracker uses (<see cref="ArMapNativeRoom"/> on this
    /// GameObject: floor, walls, furniture boxes, free floor, colliders and occluder under its roomParent, events).
    /// Where the map is: either <see cref="contentRoot"/> (the AR Foundation session with markers,
    /// <see cref="ArMapArFoundationSession"/>) or, set from code, <see cref="MapFromSession"/> (e.g. the native tracker
    /// fitted to ARCore, <see cref="ArMapArCoreReference.Comparison"/>). Points are taken only while that pose is known,
    /// and forgotten when the map frame starts over (<see cref="Clear"/>).
    /// </summary>
    [DisallowMultipleComponent]
    [RequireComponent(typeof(ArMapNativeRoom))]
    public sealed class ArMapArCoreRoom : MonoBehaviour
    {
        [Tooltip("ARCore's point cloud (on the XR Origin).")]
        public ARPointCloudManager pointClouds;
        [Tooltip("Content root bound to the marker session: its pose is the map in session space. Not needed when MapFromSession is set.")]
        public ArMapContentRoot contentRoot;
        [Tooltip("Take points at most this often, seconds.")]
        [Min(0.05f)] public float collectEverySeconds = 0.25f;
        [Tooltip("ARCore points below this confidence are skipped (ARCore gives 0–1; some devices give none).")]
        [Range(0f, 1f)] public float minConfidence = 0.2f;
        [Tooltip("The space MapFromSession is about (ARCore world). Empty: the XR Origin holding the point cloud manager. With contentRoot: its parent.")]
        public Transform sessionSpace;

        /// <summary>
        /// Map ← AR session space (XR Origin space, converted to the SDK's right-handed frame with
        /// <see cref="EngineFrames.FromUnity(RigidPose)"/>), or null while unknown. Overrides <see cref="contentRoot"/>.
        /// </summary>
        public Func<RigidPose?> MapFromSession;

        public PointCloudMap Points { get; } = new PointCloudMap();
        public ArMapNativeRoom Room { get; private set; }

        private float _next;
        private readonly List<RoomBuilder.MapPoint> _snapshot = new List<RoomBuilder.MapPoint>();

        private void Awake()
        {
            Room = GetComponent<ArMapNativeRoom>();
            Room.PointSource = list =>
            {
                Points.Snapshot(list);
                return list.Count > 0;
            };
        }

        /// <summary>Forget the collected points (the map frame changed).</summary>
        public void Clear() => Points.Clear();

        private void Update()
        {
            if (pointClouds == null || Time.unscaledTime < _next) return;
            _next = Time.unscaledTime + collectEverySeconds;
            if (!TryMapFromSession(out var mapFromSession, out var session)) return;
            Points.BeginBatch();
            foreach (var cloud in pointClouds.trackables)
            {
                if (cloud.trackingState == UnityEngine.XR.ARSubsystems.TrackingState.None) continue;
                var positions = cloud.positions;
                var ids = cloud.identifiers;
                if (!positions.HasValue || !ids.HasValue) continue;
                var conf = cloud.confidenceValues;
                var p = positions.Value;
                var id = ids.Value;
                int n = Math.Min(p.Length, id.Length);
                bool hasConf = conf.HasValue && conf.Value.Length >= n;
                var ct = cloud.transform;
                for (int i = 0; i < n; i++)
                {
                    if (hasConf && conf.Value[i] < minConfidence) continue;
                    // Cloud space → scene → session space, Unity axes → SDK frame → map.
                    var inSession = session.InverseTransformPoint(ct.TransformPoint(p[i]));
                    Points.Add(id[i], mapFromSession.Apply(EngineFrames.FromUnity(UnityConvert.ToV3(inSession))));
                }
            }
        }

        private bool TryMapFromSession(out RigidPose mapFromSession, out Transform space)
        {
            mapFromSession = default;
            space = null;
            if (MapFromSession != null)
            {
                var m = MapFromSession();
                if (!m.HasValue || !m.Value.IsRigid) return false;
                mapFromSession = m.Value;
                space = sessionSpace != null ? sessionSpace : pointClouds.transform;
                return true;
            }
            if (contentRoot == null || contentRoot.transform.parent == null || !contentRoot.HasPose || contentRoot.Tracking != TrackingState.Tracking || contentRoot.LastEstimate == null) return false;
            // The content root's target pose is session ← map in Unity axes (relative to its parent, the session space).
            UnityConvert.MapPoseInUnity(contentRoot.LastEstimate, out var pos, out var rot);
            var sessionFromMap = EngineFrames.FromUnity(new RigidPose(UnityConvert.ToV3(pos), UnityConvert.ToQ4(rot)));
            mapFromSession = Poses.Invert(sessionFromMap);
            space = contentRoot.transform.parent;
            return true;
        }
    }
}
