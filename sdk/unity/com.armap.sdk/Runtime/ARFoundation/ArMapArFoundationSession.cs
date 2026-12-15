using System;
using System.Collections.Generic;
using Unity.XR.CoreUtils;
using UnityEngine;
using UnityEngine.XR.ARFoundation;
using UnityEngine.XR.ARSubsystems;
using ArMap.Sdk.Unity;

namespace ArMap.Sdk.ARFoundation
{
    /// <summary>
    /// AR Map on phones with ARCore / ARKit: AR Foundation tracks the camera, printed markers
    /// (reference images of an ARTrackedImageManager) tie the AR session to the room, and the
    /// result is an <see cref="ISpatialSession"/> (STANDARD) that <see cref="ArMapContentRoot"/>
    /// follows. Put the content root under the XROrigin's trackables parent (session space).
    ///
    /// Each marker's reference image name is bound to where it hangs in the room
    /// (<see cref="markers"/>, room frame RH Y-up as everywhere in AR Map). One marker gives an
    /// unverified fix; several that agree, a consistent one; disagreeing ones are a conflict
    /// (Limited). Compiled only when com.unity.xr.arfoundation ≥ 6.0 is in the project.
    /// Not yet run on a phone.
    /// </summary>
    [DisallowMultipleComponent]
    public sealed class ArMapArFoundationSession : MonoBehaviour
    {
        [Serializable]
        public sealed class MarkerPlacement
        {
            [Tooltip("Reference image name in the image library.")]
            public string imageName = "aruco-0";
            [Tooltip("Marker centre in the room, metres (ar-map frame: +X right, +Y up, +Z towards the viewer of the room's front).")]
            public Vector3 roomPosition = new Vector3(0, 1.5f, 0);
            [Tooltip("Yaw of the marker in the room, degrees counter-clockwise seen from above.")]
            public float roomYawDeg = 0;
        }

        [Tooltip("XR Origin of the scene: its trackables parent is the AR session space.")]
        public XROrigin origin;

        [Tooltip("Image tracking with the printed markers in its reference library.")]
        public ARTrackedImageManager trackedImages;

        [Tooltip("Where each printed marker hangs in the room.")]
        public List<MarkerPlacement> markers = new List<MarkerPlacement> { new MarkerPlacement() };

        [Tooltip("Map id and revision reported in pose frames.")]
        public string mapId = "room";
        public string mapRevision = "1";

        [Tooltip("Content root to bind automatically on Start (optional).")]
        public ArMapContentRoot contentRoot;

        /// <summary>The session games subscribe to (created in Awake).</summary>
        public MarkerSpatialSession Session { get; private set; }
        public WorldMarkerFusion Fusion { get; private set; }

        private readonly List<ImageObservation> _images = new List<ImageObservation>();
        private double _lastMs;

        private void Awake() => Build();

        /// <summary>Creates the session and marker bindings from the inspector fields (Awake calls it; call it yourself when adding the component from code in the editor). No-op once built.</summary>
        public void Build()
        {
            if (Session != null) return;
            var b = new MarkerBindings();
            foreach (var m in markers)
                if (m != null && !string.IsNullOrEmpty(m.imageName))
                    b.Bind(m.imageName, new V3(m.roomPosition.x, m.roomPosition.y, m.roomPosition.z), m.roomYawDeg);
            Fusion = new WorldMarkerFusion(b);
            Session = new MarkerSpatialSession(mapId, mapRevision, worldTracking: true, source: "arfoundation+marker");
        }

        private void Start()
        {
            if (contentRoot != null) contentRoot.Bind(Session);
        }

        private void Update()
        {
            if (Session == null) return;
            double now = Time.realtimeSinceStartupAsDouble * 1000.0;
            if (now <= _lastMs) now = _lastMs + 0.001;
            _lastMs = now;
            _images.Clear();
            var parent = origin != null ? origin.TrackablesParent : null;
            if (trackedImages != null)
            {
                foreach (var img in trackedImages.trackables)
                {
                    var name = img.referenceImage.name;
                    var t = img.transform;
                    var pos = parent != null ? parent.InverseTransformPoint(t.position) : t.position;
                    var rot = parent != null ? Quaternion.Inverse(parent.rotation) * t.rotation : t.rotation;
                    _images.Add(new ImageObservation(name, UnityConvert.ToV3(pos), Unit(UnityConvert.ToQ4(rot)), img.trackingState == UnityEngine.XR.ARSubsystems.TrackingState.Tracking));
                }
            }
            Step(now, ARSession.state, _images);
        }

        /// <summary>One frame: AR session state and the images seen now (Unity session coordinates). Called from Update; public for tests and replays.</summary>
        public void Step(double nowMs, ARSessionState state, IEnumerable<ImageObservation> images)
        {
            Session.Push(Fusion.Sample(nowMs, World(state), images));
            // ArMapContentRoot pumps the session when bound with pumpSession; otherwise pump here.
            if (contentRoot == null || !contentRoot.pumpSession) Session.Pump();
        }

        private static Q4 Unit(Q4 q)
        {
            double n = q.Norm;
            return n > 1e-9 ? new Q4(q.X / n, q.Y / n, q.Z / n, q.W / n) : Q4.Identity;
        }

        /// <summary>AR Foundation session state → world tracking of the SDK session.</summary>
        public static WorldTracking World(ARSessionState s)
        {
            switch (s)
            {
                case ARSessionState.SessionTracking: return WorldTracking.Tracking;
                // ARCore / ARKit report Initializing while relocalizing after a loss: the frame stays, the pose is uncertain.
                case ARSessionState.SessionInitializing: return WorldTracking.Limited;
                default: return WorldTracking.None;
            }
        }

        private void OnDestroy()
        {
            if (contentRoot != null) contentRoot.Unbind();
            _ = Session?.StopAsync();
        }
    }
}
