using System;
using UnityEngine;

namespace ArMap.Sdk.Unity
{
    /// <summary>
    /// AR Map on phones without ARCore with full camera tracking: the plain camera (WebCamTexture) → ArUco detector →
    /// the native C++ visual tracker (libar_map_core, <see cref="NativeTrackingSource"/>). The printed marker defines
    /// the map; after that the tracker holds the pose from the room's own texture when the marker leaves the view, and
    /// finds itself again after a loss. The result is an <see cref="ISpatialSession"/> in STANDARD mode: the scene
    /// camera is moved to the tracked pose (scene = map frame, marker centre at the origin lying flat, Unity axes),
    /// and content under an <see cref="ArMapContentRoot"/> bound to <see cref="Session"/> stays put in the room.
    /// Needs the native library in the build (Android arm64-v8a: the com.armap.sdk UPM package from CI carries it);
    /// without it <see cref="Available"/> is false and <see cref="UnavailableReason"/> says why — fall back to
    /// <see cref="ArMapMarkerCamera"/> then. Tested on synthetic frames only, not yet on a phone.
    /// </summary>
    [DisallowMultipleComponent]
    public sealed class ArMapNativeCamera : MonoBehaviour
    {
        [Tooltip("Id in ARUCO_MIP_36h12 (0–249) of the printed marker that defines the map.")]
        public int markerId;
        [Tooltip("Printed side of the black square, metres.")]
        [Min(0.01f)] public float markerSizeM = 0.15f;
        [Tooltip("Horizontal field of view of the phone camera image, degrees.")]
        [Range(20, 120)] public float horizontalFovDeg = 65;
        [Tooltip("Open the device camera on Start (off: feed frames with PushFrame).")]
        public bool startCamera = true;
        [Tooltip("Camera image size to ask for; the tracker allocates for the larger of this and the first frame once.")]
        public int requestedWidth = 640, requestedHeight = 480;
        [Tooltip("While the map carries the pose, run the marker detector only on every n-th frame.")]
        [Min(1)] public int detectEvery = 3;
        [Tooltip("Run the detector and the tracker on their own thread (the game's frame does not wait for them; the pose comes a frame later). Off: in Update.")]
        public bool trackInBackground = true;
        [Tooltip("Feed the phone gyroscope to the tracker (better through fast turns). Experimental: the axes and the image angle below are not yet checked on a phone.")]
        public bool useGyro;
        [Tooltip("Angle of the tracked image from the phone's natural portrait, degrees (0, 90, 180, 270), as screen.orientation.angle in the web SDK.")]
        public int gyroImageAngleDeg;
        [Tooltip("Without useGyro: still write the gyroscope and accelerometer into recordings (not given to the tracker), so their axes can be checked on a computer against the tracker's own turns.")]
        public bool recordImu = true;
        [Tooltip("Outdoor mode (streets, squares; the marker lies on the ground): the ground holds the scale on long walks and carries the pose through a turn on the spot. Off indoors. Set before the first frame.")]
        public bool outdoor;
        [Tooltip("With outdoor: recordings also get the phone's GPS and compass in a .geo.jsonl file beside them (the app starts the location service and asks for the permission).")]
        public bool recordGeo = true;
        [Tooltip("The scene camera: moved to the tracked pose.")]
        public Camera targetCamera;
        [Tooltip("Content root to bind automatically on Start (optional).")]
        public ArMapContentRoot contentRoot;
        public string mapId = "room";
        public string mapRevision = "1";

        public MarkerSpatialSession Session { get; private set; }
        public NativeTrackingSource Source { get; private set; }
        public WebCamTexture Texture { get; private set; }
        /// <summary>Whether the native tracker loaded; when false, frames are ignored and the session never tracks.</summary>
        public bool Available => Source != null;
        public string UnavailableReason { get; private set; }
        /// <summary>The tracker's last answer, read on the main thread (use this, not Source.Last, which the tracking thread writes).</summary>
        public NativeTrackerResult Last { get; private set; }
        /// <summary>Time the last frame took on the tracking side (grey, detector, tracker, recording), ms.</summary>
        public double LastWorkMs { get; private set; }
        /// <summary>Camera frames skipped because the tracker was still busy with an earlier one (background mode).</summary>
        public int DroppedFrames => _worker?.Dropped ?? 0;
        /// <summary>Hold this to use <see cref="Source"/> directly (recording, reset, map points) while tracking runs in the background.</summary>
        public object SourceGate => _worker != null ? _worker.Gate : _gate;

        private Color32[] _pixels;
        private byte[] _grey;
        private double _lastMs;
        private int _maxW, _maxH;
        private TrackingWorker<Color32[]> _worker;
        private readonly object _gate = new object();

        private void Awake() => Build();

        /// <summary>Creates the session and, when the native library is there, the tracker (Awake calls it; call it yourself when adding the component from code in the editor). No-op once built.</summary>
        public void Build()
        {
            if (Session != null) return;
            Session = new MarkerSpatialSession(mapId, mapRevision, worldTracking: true, source: "native-tracker");
            if (!NativeTracker.IsAvailable(out string why))
            {
                UnavailableReason = why;
                Debug.LogWarning("AR Map native tracker unavailable: " + why);
            }
        }

        private void EnsureSource(int width, int height)
        {
            // Created once, for the larger of the requested size and the first frame; a larger frame later is refused.
            if (Source != null || UnavailableReason != null) return;
            _maxW = Math.Max(width, requestedWidth);
            _maxH = Math.Max(height, requestedHeight);
            try
            {
                Source = new NativeTrackingSource(markerId, markerSizeM, _maxW, _maxH, outdoor && NativeTracker.SupportsOutdoor) { DetectEvery = detectEvery };
                if (useGyro && SystemInfo.supportsGyroscope && NativeTracker.SupportsGyro)
                {
                    Input.gyro.enabled = true;
                    // Both clocks are this script's (samples and frames are stamped in Update): offset 0.
                    Source.EnableImu(NativeTracker.CameraFromDevice(gyroImageAngleDeg));
                }
                if (trackInBackground)
                    _worker = new TrackingWorker<Color32[]>(Source, (f, w, h, reuse) => UnityConvert.ToGrey(f, w, h, true, reuse));
            }
            catch (Exception e) when (e is InvalidOperationException || e is ArgumentException || e is DllNotFoundException)
            {
                UnavailableReason = e.Message;
                Debug.LogWarning("AR Map native tracker unavailable: " + e.Message);
            }
        }

        private void Start()
        {
            if (contentRoot != null) contentRoot.Bind(Session);
            if (startCamera && UnavailableReason == null && WebCamTexture.devices.Length > 0)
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
            double now = NowMs();
            PushGyro(now);
            GeoLog?.Poll(now);  // the same clock as the frames
            bool pushed = false;
            if (Texture != null && Texture.isPlaying && Texture.didUpdateThisFrame && Texture.width > 16)
            {
                int w = Texture.width, h = Texture.height, n = w * h;
                if (trackInBackground)
                {
                    EnsureSource(w, h);
                    if (_worker != null && w <= _maxW && h <= _maxH)
                    {
                        var buf = _worker.Rent();
                        if (buf == null || buf.Length != n) buf = new Color32[n];
                        Texture.GetPixels32(buf);
                        _worker.Submit(buf, w, h, now, Intrinsics(w, h));
                    }
                }
                else
                {
                    if (_pixels == null || _pixels.Length != n) _pixels = new Color32[n];
                    Texture.GetPixels32(_pixels);
                    pushed = PushFrame(_pixels, w, h, now, bottomUp: true);
                }
            }
            if (_worker != null)
                while (_worker.TryTake(out var done)) { Apply(done.Sample, done.Result, done.WorkMs); pushed = true; }
            if (!pushed) Session.Tick(now);
            if (contentRoot == null || !contentRoot.pumpSession) Session.Pump();
        }

        private readonly ImuReading[] _gyro = new ImuReading[1];

        /// <summary>
        /// One gyroscope reading per Update, in the device frame. Assumes Input.gyro.rotationRateUnbiased comes in the
        /// sensor's own right-handed axes (x right, y up, z out of the screen in portrait), as the tracker expects; not
        /// yet checked on a phone, hence <see cref="useGyro"/> is off by default.
        /// </summary>
        private void PushGyro(double nowMs)
        {
            if (Source == null || !Input.gyro.enabled) return;
            bool toTracker = Source.Tracker.ImuEnabled;
            if (!toTracker && !(recordImu && Recording)) return;
            var w = Input.gyro.rotationRateUnbiased;
            var a = Input.acceleration * 9.80665f;
            _gyro[0] = new ImuReading((long)Math.Round(nowMs * 1000), new V3(w.x, w.y, w.z), new V3(a.x, a.y, a.z));
            if (_worker != null)
            {
                // To the tracking thread: the tracker or the recording gets it before the next frame.
                if (_gyro[0].Gyro.IsFinite && _gyro[0].Accel.IsFinite) _worker.AddImu(_gyro[0]);
                return;
            }
            if (!toTracker)
            {
                if (_gyro[0].Gyro.IsFinite && _gyro[0].Accel.IsFinite) Source.RecordImu(_gyro);
                return;
            }
            try { Source.PushImu(_gyro); }
            catch (ArgumentException) { }  // a non-finite or out-of-range reading: skipped
        }

        /// <summary>
        /// One camera image: track it and move <see cref="targetCamera"/> to the pose. Unity textures are bottom-up
        /// (<paramref name="bottomUp"/>). Returns false when the native tracker is unavailable or refused the frame.
        /// </summary>
        public bool PushFrame(Color32[] pixels, int width, int height, double nowMs, bool bottomUp = true)
        {
            Build();
            EnsureSource(width, height);
            if (Source == null || width > _maxW || height > _maxH) return false;
            var t0 = System.Diagnostics.Stopwatch.StartNew();
            _grey = UnityConvert.ToGrey(pixels, width, height, bottomUp, _grey);
            FrameSample sample;
            NativeTrackerResult r;
            lock (SourceGate)
            {
                try { sample = Source.Step(nowMs, _grey, width, height, Intrinsics(width, height)); }
                catch (ArgumentException) { return false; }
                r = Source.Last;
            }
            Apply(sample, r, t0.Elapsed.TotalMilliseconds);
            return true;
        }

        private CameraIntrinsics Intrinsics(int width, int height) =>
            CameraIntrinsics.FromHfov(width, height, horizontalFovDeg * Math.PI / 180);

        private void Apply(FrameSample sample, NativeTrackerResult r, double workMs)
        {
            Session.Push(sample);
            Last = r;
            LastWorkMs = workMs;
            if (r.HasPose && targetCamera != null)
            {
                CameraPoseInUnity(r.MapFromCamera, out var pos, out var rot);
                targetCamera.transform.SetPositionAndRotation(pos, rot);
            }
        }

        /// <summary>
        /// The tracker's camera pose (map frame, right-handed; camera +Y up, looking along −Z) as a Unity camera
        /// transform (left-handed, looking along +Z).
        /// </summary>
        public static void CameraPoseInUnity(RigidPose mapFromCamera, out Vector3 position, out Quaternion rotation)
        {
            var u = EngineFrames.ToUnity(mapFromCamera);
            position = UnityConvert.ToVector3(u.T);
            rotation = UnityConvert.ToQuaternion(u.Q);
        }

        /// <summary>Forget the map (e.g. a new room); the next pose opens a new epoch.</summary>
        public void ResetTracking()
        {
            if (Source == null) return;
            lock (SourceGate) Source.Reset();
            Last = default;
        }

        /// <summary>Path of the recording in progress or the last one finished (null: none).</summary>
        public string RecordingPath { get; private set; }
        public bool Recording => Source?.Recorder != null;
        /// <summary>GPS and compass of the recording in progress (outdoor with <see cref="recordGeo"/>), else null.</summary>
        public DeviceGeoLog GeoLog { get; private set; }

        /// <summary>
        /// Start writing what the tracker gets (camera image, markers, gyroscope) and answers to a frame file under
        /// Application.persistentDataPath, for replay on a computer (core/tools/tracker_replay). Large: about
        /// 0.3 MB per 640×480 frame; stops by itself at <paramref name="maxMegabytes"/>. The file shows the user's
        /// room: it stays on the phone unless the user sends it. Returns the path, or null when the tracker is not available.
        /// With <see cref="useGyro"/> the gyroscope the tracker gets is in the file; without it, <see cref="recordImu"/>
        /// writes the gyroscope and accelerometer for offline checks only (replay such files with --no-imu).
        /// </summary>
        public string StartRecording(int maxMegabytes = 512)
        {
            if (Source == null) return null;
            StopRecording();
            lock (SourceGate) return StartRecordingLocked(maxMegabytes);
        }

        private string StartRecordingLocked(int maxMegabytes)
        {
            string kind = Source.Tracker.Outdoor ? "armap-street-" : "armap-";
            string path = System.IO.Path.Combine(Application.persistentDataPath, kind + DateTime.Now.ToString("yyyyMMdd-HHmmss") + ".arfr");
            if (!Source.Tracker.ImuEnabled && recordImu && SystemInfo.supportsGyroscope)
            {
                // Recorded only (the tracker does not get them): same clock as the frames, so offset 0.
                Input.gyro.enabled = true;
                Source.RecordImuOnly(NativeTracker.CameraFromDevice(gyroImageAngleDeg), 0);
            }
            Source.Recorder = new ArfrRecorder(System.IO.File.Create(path), Source.Tracker.Outdoor ? "device-street" : "device", (long)maxMegabytes << 20);
            RecordingPath = path;
            if (Source.Tracker.Outdoor && recordGeo)
            {
                DeviceGeoLog.StartDeviceSensors();
                try { GeoLog = new DeviceGeoLog(path); }
                catch (System.IO.IOException e) { Debug.LogWarning("AR Map: no GPS log: " + e.Message); }
            }
            return path;
        }

        /// <summary>Finish the recording file (frame count written). Returns frames written.</summary>
        public int StopRecording()
        {
            GeoLog?.Dispose();
            GeoLog = null;
            if (Source == null) return 0;
            ArfrRecorder r;
            lock (SourceGate)
            {
                r = Source.Recorder;
                if (r == null) return 0;
                Source.Recorder = null;
            }
            int n = r.Frames;
            r.Dispose();
            return n;
        }

        private void OnDestroy()
        {
            if (Texture != null) { Texture.Stop(); Destroy(Texture); }
            if (contentRoot != null) contentRoot.Unbind();
            _ = Session?.StopAsync();
            _worker?.Dispose();
            _worker = null;
            StopRecording();
            Source?.Dispose();
            Source = null;
        }
    }
}
