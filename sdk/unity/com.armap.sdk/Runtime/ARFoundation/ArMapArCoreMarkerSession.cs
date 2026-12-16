using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using Unity.XR.CoreUtils;
using UnityEngine;
using UnityEngine.XR.ARFoundation;
using UnityEngine.XR.ARSubsystems;
using ArMap.Sdk.Unity;

namespace ArMap.Sdk.ARFoundation
{
    /// <summary>
    /// AR Map on phones with ARCore / ARKit and the printed AR Map marker (ArUco ARUCO_MIP_36h12, lying on the floor):
    /// AR Foundation tracks the camera, AR Map's own detector finds the marker in the CPU camera image, and the marker
    /// fixes the map frame (the same frame <see cref="ArMapNativeCamera"/> uses on phones without ARCore: marker centre,
    /// +Y up, metres), so one game layout works in both modes. The result is an <see cref="ISpatialSession"/>
    /// (STANDARD): <see cref="ArMapContentRoot"/> bound to <see cref="Session"/>, placed under the XR Origin's
    /// trackables parent, keeps content in the room while ARCore tracks, also with the marker out of view.
    /// No reference image library is needed (unlike <see cref="ArMapArFoundationSession"/>).
    /// The image is in the sensor's orientation, the camera pose in the screen's: <see cref="ImageCameraRoll"/> finds
    /// the roll between them from the floor marker itself. Detection runs on a worker thread, one image at a time.
    /// Compiled only with AR Foundation. Not yet run on a phone.
    /// </summary>
    [DisallowMultipleComponent]
    public sealed class ArMapArCoreMarkerSession : MonoBehaviour
    {
        [Tooltip("XR Origin of the scene: the session space is its trackables parent.")]
        public XROrigin origin;
        [Tooltip("The AR camera's ARCameraManager (CPU images and intrinsics). Empty: taken from the origin's camera.")]
        public ARCameraManager cameraManager;
        [Tooltip("Id in ARUCO_MIP_36h12 (0–249) of the printed marker that defines the map.")]
        public int markerId;
        [Tooltip("Printed side of the black square, metres.")]
        [Min(0.01f)] public float markerSizeM = 0.15f;
        [Tooltip("Look for the marker in every n-th camera image (1 = all; the detector takes ~5 ms at 640×480 on its own thread).")]
        [Min(1)] public int detectEvery = 2;
        [Tooltip("Content root to bind automatically on Start (optional). Put it under the XR Origin's trackables parent.")]
        public ArMapContentRoot contentRoot;
        public string mapId = "room";
        public string mapRevision = "1";

        /// <summary>The session games subscribe to (created in Awake).</summary>
        public MarkerSpatialSession Session { get; private set; }
        /// <summary>Roll between the CPU image and the screen camera (locked once the floor marker confirmed it).</summary>
        public ImageCameraRoll Roll { get; } = new ImageCameraRoll(ImageCameraRoll.ExpectedRollDeg(0));
        /// <summary>Whether the marker was found in the last searched image.</summary>
        public bool MarkerSeen { get; private set; }
        /// <summary>Time the last search took on the worker thread, ms.</summary>
        public double LastDetectMs { get; private set; }
        public int ImageWidth { get; private set; }
        public int ImageHeight { get; private set; }

        private CameraMarkerFusion _fusion;
        private readonly ArucoDetector _detector = new ArucoDetector();
        private Task<Result> _busy;
        private byte[] _grey;
        private double _lastImageS = double.NegativeInfinity, _lastMs;
        private int _imageCount;

        private struct Result
        {
            public double Ms;
            public WorldTracking World;
            public RigidPose SessionFromScreen;
            public bool HasPose;
            public List<ArucoMarker> Markers;
            public CameraIntrinsics K;
            public double WorkMs;
        }

        private void Awake() => Build();

        /// <summary>Creates the session (Awake calls it; call it yourself when adding the component from code in the editor). No-op once built.</summary>
        public void Build()
        {
            if (Session != null) return;
            _fusion = new CameraMarkerFusion(new MarkerBindings().Bind(markerId.ToString(System.Globalization.CultureInfo.InvariantCulture), new V3(0, 0, 0)), markerSizeM);
            Session = new MarkerSpatialSession(mapId, mapRevision, worldTracking: true, source: "arcore+armap-marker");
        }

        private void Start()
        {
            if (cameraManager == null && origin != null && origin.Camera != null) cameraManager = origin.Camera.GetComponent<ARCameraManager>();
            if (contentRoot != null) contentRoot.Bind(Session);
        }

        private void LateUpdate()
        {
            if (Session == null) return;
            if (_busy != null)
            {
                if (!_busy.IsCompleted) return;
                var done = _busy;
                _busy = null;
                if (done.Status == TaskStatus.RanToCompletion) Apply(done.Result);
                else Debug.LogWarning("AR Map marker search failed: " + done.Exception?.GetBaseException().Message);
            }
            Roll.Expect(ImageCameraRoll.ExpectedRollDeg(ScreenAngle(Screen.orientation)));
            if (cameraManager == null || origin == null || origin.Camera == null) return;
            if (!cameraManager.TryAcquireLatestCpuImage(out XRCpuImage image)) return;
            using (image)
            {
                if (image.timestamp <= _lastImageS) return;
                _lastImageS = image.timestamp;
                var world = ArMapArFoundationSession.World(ARSession.state);
                double now = NextMs();
                if (++_imageCount % Math.Max(1, detectEvery) != 0 || world != WorldTracking.Tracking)
                {
                    Session.Push(new FrameSample(now, world, RoomFix.NoFix));
                    if (contentRoot == null || !contentRoot.pumpSession) Session.Pump();
                    return;
                }
                BeginSearch(image, now, world);
            }
        }

        private double NextMs()
        {
            double now = Time.realtimeSinceStartupAsDouble * 1000.0;
            if (now <= _lastMs) now = _lastMs + 0.001;
            return _lastMs = now;
        }

        private void BeginSearch(XRCpuImage image, double now, WorldTracking world)
        {
            int w = image.width, h = image.height;
            if (w <= 16 || h <= 16 || image.planeCount < 1) return;
            var plane = image.GetPlane(0);
            var data = plane.data;
            if (_grey == null || _grey.Length != w * h) _grey = new byte[w * h];
            if (plane.pixelStride == 1)
                for (int y = 0; y < h; y++) global::Unity.Collections.NativeArray<byte>.Copy(data, y * plane.rowStride, _grey, y * w, w);
            else
                for (int y = 0; y < h; y++)
                    for (int x = 0; x < w; x++) _grey[y * w + x] = data[y * plane.rowStride + x * plane.pixelStride];
            ImageWidth = w;
            ImageHeight = h;

            CameraIntrinsics k;
            if (cameraManager.TryGetIntrinsics(out XRCameraIntrinsics ki) && ki.resolution.x > 0 && ki.resolution.y > 0)
            {
                double sx = (double)w / ki.resolution.x, sy = (double)h / ki.resolution.y;
                k = new CameraIntrinsics(ki.focalLength.x * sx, ki.focalLength.y * sy, ki.principalPoint.x * sx, ki.principalPoint.y * sy, w, h);
            }
            else k = CameraIntrinsics.FromHfov(w, h, 65 * Math.PI / 180);

            // The screen camera's pose in session space for this image (both are ARCore's latest frame in LateUpdate).
            var space = origin.TrackablesParent != null ? origin.TrackablesParent : origin.transform;
            var ct = origin.Camera.transform;
            var p = space.InverseTransformPoint(ct.position);
            var q = Quaternion.Inverse(space.rotation) * ct.rotation;
            var r = new Result
            {
                Ms = now,
                World = world,
                SessionFromScreen = EngineFrames.FromUnity(new RigidPose(UnityConvert.ToV3(p), UnityConvert.ToQ4(q))),
                HasPose = true,
                K = k,
            };
            var grey = _grey;
            var detector = _detector;
            int id = markerId;
            _busy = Task.Run(() =>
            {
                var sw = System.Diagnostics.Stopwatch.StartNew();
                var found = new List<ArucoMarker>();
                foreach (var m in detector.DetectGray(w, h, grey))
                    if (m.Id == id) found.Add(new ArucoMarker(m.Id, MarkerCornerRefiner.Refine(grey, w, h, m.Corners), m.HammingDistance));
                r.Markers = found;
                r.WorkMs = sw.Elapsed.TotalMilliseconds;
                return r;
            });
        }

        private void Apply(Result r)
        {
            LastDetectMs = r.WorkMs;
            MarkerSeen = r.Markers != null && r.Markers.Count > 0;
            if (MarkerSeen && !Roll.Locked)
                foreach (var m in r.Markers)
                {
                    try { Roll.Observe(r.SessionFromScreen, MarkerPoseSolver.FromCorners(r.K, m.Corners, markerSizeM).CvFromMarker); }
                    catch (ArgumentException) { }
                }
            var fix = MarkerSeen ? _fusion.Fix(r.Markers, r.K, Roll.ImageCamera(r.SessionFromScreen)) : RoomFix.NoFix;
            Session.Push(new FrameSample(r.Ms, r.World, fix));
            if (contentRoot == null || !contentRoot.pumpSession) Session.Pump();
        }

        /// <summary>Screen content angle from the phone's natural portrait, counter-clockwise degrees.</summary>
        public static int ScreenAngle(ScreenOrientation o)
        {
            switch (o)
            {
                case ScreenOrientation.LandscapeLeft: return 90;
                case ScreenOrientation.PortraitUpsideDown: return 180;
                case ScreenOrientation.LandscapeRight: return 270;
                default: return 0;
            }
        }

        private void OnDestroy()
        {
            try { _busy?.Wait(1000); } catch (AggregateException) { }
            _busy = null;
            Session?.StopAsync();
        }
    }
}
