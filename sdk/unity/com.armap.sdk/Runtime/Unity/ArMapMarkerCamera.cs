using System;
using System.Collections.Generic;
using UnityEngine;

namespace ArMap.Sdk.Unity
{
    /// <summary>
    /// AR Map on phones without ARCore (e.g. Redmi Note 13 Pro 4G): the plain camera (WebCamTexture) finds printed
    /// ArUco markers (ARUCO_MIP_36h12, same detector as the web SDK) and the gyroscope keeps the view upright. The
    /// result is an <see cref="ISpatialSession"/> in LIGHT mode: the room pose exists while a marker is in view
    /// (held briefly after it leaves). The camera stays at the scene origin and only turns; put content under an
    /// <see cref="ArMapContentRoot"/> bound to <see cref="Session"/>. One marker gives an unverified fix, several that
    /// agree a consistent one, disagreeing ones a conflict. Binding of each marker id to where it hangs in the room is
    /// in <see cref="markers"/>. Not yet run on a phone.
    /// </summary>
    [DisallowMultipleComponent]
    public sealed class ArMapMarkerCamera : MonoBehaviour
    {
        [Serializable]
        public sealed class MarkerPlacement
        {
            [Tooltip("Marker id in ARUCO_MIP_36h12 (0–249).")]
            public int id;
            [Tooltip("Marker centre in the room, metres (ar-map frame: +X right, +Y up, +Z towards the viewer of the room's front).")]
            public Vector3 roomPosition = new Vector3(0, 1.5f, 0);
            [Tooltip("Yaw of the marker in the room, degrees counter-clockwise seen from above.")]
            public float roomYawDeg;
        }

        [Tooltip("Where each printed marker hangs in the room.")]
        public List<MarkerPlacement> markers = new List<MarkerPlacement> { new MarkerPlacement() };
        [Tooltip("Printed side of the black square, metres.")]
        [Min(0.01f)] public float markerSizeM = 0.15f;
        [Tooltip("Horizontal field of view of the phone camera image, degrees.")]
        [Range(20, 120)] public float horizontalFovDeg = 65;
        [Tooltip("Open the device camera on Start (off: feed frames with PushFrame).")]
        public bool startCamera = true;
        public int requestedWidth = 640, requestedHeight = 480;
        [Tooltip("Turn the camera with the gyroscope (otherwise its own rotation is used).")]
        public bool useGyro = true;
        [Tooltip("Run the detector on every n-th camera frame.")]
        [Min(1)] public int detectEvery = 1;
        [Tooltip("The scene camera: kept at the origin, turned by the gyroscope.")]
        public Camera targetCamera;
        [Tooltip("Content root to bind automatically on Start (optional).")]
        public ArMapContentRoot contentRoot;
        public string mapId = "room";
        public string mapRevision = "1";

        public MarkerSpatialSession Session { get; private set; }
        public CameraMarkerFusion Fusion { get; private set; }
        public ArucoDetector Detector { get; private set; }
        public WebCamTexture Texture { get; private set; }
        /// <summary>Markers found in the last processed frame (image pixels, rows top → bottom).</summary>
        public IReadOnlyList<ArucoMarker> LastMarkers { get; private set; } = Array.Empty<ArucoMarker>();

        private Color32[] _pixels;
        private byte[] _grey;
        private int _frame;
        private double _lastMs;

        private void Awake() => Build();

        /// <summary>Creates detector, bindings and session from the inspector fields (Awake calls it; call it yourself when adding the component from code in the editor). No-op once built.</summary>
        public void Build()
        {
            if (Session != null) return;
            var b = new MarkerBindings();
            foreach (var m in markers)
                if (m != null) b.Bind(m.id.ToString(System.Globalization.CultureInfo.InvariantCulture), new V3(m.roomPosition.x, m.roomPosition.y, m.roomPosition.z), m.roomYawDeg);
            Fusion = new CameraMarkerFusion(b, markerSizeM);
            Detector = new ArucoDetector();
            Session = new MarkerSpatialSession(mapId, mapRevision, worldTracking: false, source: "camera+marker");
        }

        private void Start()
        {
            if (contentRoot != null) contentRoot.Bind(Session);
            if (useGyro && SystemInfo.supportsGyroscope) Input.gyro.enabled = true;
            if (startCamera && WebCamTexture.devices.Length > 0)
            {
                Texture = new WebCamTexture(requestedWidth, requestedHeight);
                Texture.Play();
            }
        }

        private double NowMs()
        {
            double now = Time.realtimeSinceStartupAsDouble * 1000.0;
            if (now <= _lastMs) now = _lastMs + 0.001;
            return _lastMs = now;
        }

        private void Update()
        {
            if (Session == null) return;
            var rot = CameraRotation();
            if (targetCamera != null && useGyro && Input.gyro.enabled) targetCamera.transform.localRotation = rot;
            double now = NowMs();
            if (Texture != null && Texture.isPlaying && Texture.didUpdateThisFrame && Texture.width > 16 && (_frame++ % detectEvery) == 0)
            {
                int n = Texture.width * Texture.height;
                if (_pixels == null || _pixels.Length != n) _pixels = new Color32[n];
                Texture.GetPixels32(_pixels);
                PushFrame(_pixels, Texture.width, Texture.height, now, rot, bottomUp: true);
            }
            else Session.Tick(now);
            if (contentRoot == null || !contentRoot.pumpSession) Session.Pump();
        }

        /// <summary>Camera orientation in the session (gravity-aligned): gyroscope when on, else the target camera's.</summary>
        public Quaternion CameraRotation()
        {
            if (useGyro && Input.gyro.enabled) return GyroToUnity(Input.gyro.attitude);
            return targetCamera != null ? targetCamera.transform.rotation : Quaternion.identity;
        }

        /// <summary>Device attitude (right-handed, z up) → Unity camera rotation (y up, looking along +Z).</summary>
        public static Quaternion GyroToUnity(Quaternion q) => Quaternion.Euler(90, 0, 0) * new Quaternion(q.x, q.y, -q.z, -q.w);

        /// <summary>
        /// One camera image: find markers and push the room fix. <paramref name="cameraRotationUnity"/> is the camera's
        /// rotation in the scene (camera at the origin). Unity textures are bottom-up (<paramref name="bottomUp"/>).
        /// </summary>
        public void PushFrame(Color32[] pixels, int width, int height, double nowMs, Quaternion cameraRotationUnity, bool bottomUp = true)
        {
            Build();
            int n = width * height;
            if (pixels == null || pixels.Length < n) throw new ArgumentException("pixels must hold width*height colours");
            if (_grey == null || _grey.Length != n) _grey = new byte[n];
            for (int y = 0; y < height; y++)
            {
                int src = (bottomUp ? height - 1 - y : y) * width, dst = y * width;
                for (int x = 0; x < width; x++)
                {
                    var c = pixels[src + x];
                    _grey[dst + x] = (byte)((int)(c.r * 0.299 + c.g * 0.587 + c.b * 0.114 + 0.5) & 0xff);
                }
            }
            LastMarkers = Detector.DetectGray(width, height, _grey);
            var k = CameraIntrinsics.FromHfov(width, height, horizontalFovDeg * Math.PI / 180);
            var sessionFromCamera = new RigidPose(new V3(0, 0, 0), EngineFrames.FromUnity(UnityConvert.ToQ4(cameraRotationUnity)));
            Session.Push(Fusion.Sample(nowMs, LastMarkers, k, sessionFromCamera));
        }

        private void OnDestroy()
        {
            if (Texture != null) { Texture.Stop(); Destroy(Texture); }
            if (contentRoot != null) contentRoot.Unbind();
            _ = Session?.StopAsync();
        }
    }
}
