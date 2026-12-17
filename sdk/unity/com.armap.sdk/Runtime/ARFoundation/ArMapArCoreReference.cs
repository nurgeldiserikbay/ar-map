using System;
using Unity.XR.CoreUtils;
using UnityEngine;
using UnityEngine.XR.ARFoundation;
using UnityEngine.XR.ARSubsystems;
using ArMap.Sdk.Unity;

namespace ArMap.Sdk.ARFoundation
{
    /// <summary>
    /// Measures the no-ARCore tracker on a phone that does have ARCore: every camera image ARCore gets (its CPU image,
    /// grey plane) also goes through the ArUco detector and the native C++ tracker (<see cref="NativeTrackingSource"/>),
    /// exactly as on a phone without ARCore, and ARCore's own camera pose on that image is the reference. The two live
    /// in different worlds (ARCore's starts where the session started, the tracker's at the printed marker), so they
    /// are compared after the best rigid fit (<see cref="ReferenceComparison"/>: error in centimetres and the tracker's
    /// scale against ARCore's metres). <see cref="StartRecording"/> writes the same frames with ARCore's poses for
    /// core/tools/tracker_replay ("gtFrame":"world"): real-phone recordings with a reference, to tune the tracker on a
    /// computer. ARCore's pose is a reference, not truth (it drifts too, typically 1–2 % of the distance walked).
    ///
    /// The image is ARCore's sensor image (landscape, usually 640×480) with ARCore's intrinsics for it; the pose is the
    /// XR Origin camera's in origin space, read in LateUpdate for the latest image (both are ARCore's latest frame).
    /// Positions compare camera centres, so the camera axes (sensor vs display orientation) do not matter; the replay
    /// also removes one constant camera-side rotation before measuring rotation. Compiled only with AR Foundation.
    /// The detector and the tracker run on their own thread (<see cref="TrackingWorker{TFrame}"/>) unless
    /// <see cref="trackInBackground"/> is off, so ARCore's frame does not wait for them; read results through
    /// <see cref="Last"/> and the fit properties below (refreshed on the main thread), not through Source.
    /// Not yet run on a phone.
    /// </summary>
    [DisallowMultipleComponent]
    public sealed class ArMapArCoreReference : MonoBehaviour
    {
        [Tooltip("AR camera of the XR Origin (images and intrinsics).")]
        public ARCameraManager cameraManager;
        [Tooltip("The XR Origin: the reference pose is its camera in origin space.")]
        public XROrigin origin;
        [Tooltip("Id in ARUCO_MIP_36h12 (0–249) of the printed marker that defines the tracker's map.")]
        public int markerId;
        [Min(0.01f)] public float markerSizeM = 0.15f;
        [Tooltip("While the map carries the pose, run the marker detector only on every n-th frame.")]
        [Min(1)] public int detectEvery = 3;
        [Tooltip("Write the phone's gyroscope and accelerometer into recordings (not given to the tracker): with ARCore's poses in the same file, their axes, clock offset and noise can be measured on a computer.")]
        public bool recordImu = true;
        [Tooltip("Outdoor mode of our tracker (streets; the marker lies on the ground). Set before the first image.")]
        public bool outdoor;
        [Tooltip("With outdoor: recordings also get the phone's GPS and compass in a .geo.jsonl file beside them.")]
        public bool recordGeo = true;
        [Tooltip("Run the detector and the tracker on their own thread (results come a frame later). Off: in LateUpdate.")]
        public bool trackInBackground = true;

        public NativeTrackingSource Source { get; private set; }
        /// <summary>The comparison itself; the tracking thread writes it, so hold <see cref="SourceGate"/> to read it (or use the fit properties).</summary>
        public ReferenceComparison Comparison { get; } = new ReferenceComparison();
        /// <summary>Hold this to use <see cref="Source"/> or <see cref="Comparison"/> directly.</summary>
        public object SourceGate => _worker != null ? _worker.Gate : _gate;
        /// <summary>The tracker's last answer (main thread).</summary>
        public NativeTrackerResult Last { get; private set; }
        /// <summary>Snapshot of <see cref="Comparison"/> after the last answer (main thread).</summary>
        public bool FitKnown { get; private set; }
        public RigidPose MapFromWorld { get; private set; } = new RigidPose(new V3(0, 0, 0), Q4.Identity);
        public double FitScale { get; private set; } = double.NaN;
        public double FitRmsM { get; private set; } = double.NaN;
        public double FitLastErrorM { get; private set; } = double.NaN;
        public int FitPairs { get; private set; }
        /// <summary>Images skipped because the tracker was still busy (background mode).</summary>
        public int DroppedFrames => _worker?.Dropped ?? 0;
        public string UnavailableReason { get; private set; }
        /// <summary>Images given to the tracker.</summary>
        public int Frames { get; private set; }
        /// <summary>Size of the last image.</summary>
        public int ImageWidth { get; private set; }
        public int ImageHeight { get; private set; }
        /// <summary>Time the last image took on the tracking side (grey, detector, tracker, recording), milliseconds.</summary>
        public double LastStepMs { get; private set; }
        /// <summary>Images in a row with exactly the same camera pose while ARCore tracks before that pose stops counting
        /// as a reference (a real tracked camera always moves a little).</summary>
        public const int FrozenAfterFrames = 30;

        /// <summary>ARCore tracks but the XR Origin camera has not moved for <see cref="FrozenAfterFrames"/> images: nothing
        /// drives the camera from the device pose, so no reference is given to the tracker or written to recordings.</summary>
        public bool ReferenceFrozen { get; private set; }

        /// <summary>Whether the last image went to the tracker with ARCore's pose as a reference.</summary>
        public bool ReferenceKnown { get; private set; }

        private int _samePose;
        private Vector3 _lastPose;
        private Quaternion _lastRot;

        /// <summary>Whether ARCore tracked on the last image (only then is its pose a reference).</summary>
        public bool ReferenceTracking { get; private set; }
        public string RecordingPath { get; private set; }
        public bool Recording => Source?.Recorder != null;
        /// <summary>GPS and compass of the recording in progress (outdoor with <see cref="recordGeo"/>), else null.</summary>
        public DeviceGeoLog GeoLog { get; private set; }

        private byte[] _grey;
        private int _maxW, _maxH;
        private double _lastImageS = double.NegativeInfinity;
        private double _cameraMinusRealtimeS = double.NaN;  // image clock − Time.realtimeSinceStartup, from the first image
        private long _lastImuUs = long.MinValue;
        private readonly ImuReading[] _imu = new ImuReading[1];
        private TrackingWorker<byte[]> _worker;
        private readonly object _gate = new object();

        private void Start()
        {
            if (!NativeTracker.IsAvailable(out string why))
            {
                UnavailableReason = why;
                Debug.LogWarning("AR Map native tracker unavailable: " + why);
            }
            if (cameraManager == null && origin != null && origin.Camera != null) cameraManager = origin.Camera.GetComponent<ARCameraManager>();
        }

        private void Update()
        {
            // GPS and compass on the image clock (as the frames).
            if (GeoLog != null && !double.IsNaN(_cameraMinusRealtimeS)) GeoLog.Poll((Time.realtimeSinceStartupAsDouble + _cameraMinusRealtimeS) * 1000.0);
            // One reading per rendered frame, stamped in the camera image's clock (offset taken at the first image, so
            // it includes the image latency: measured offline against ARCore's rotation).
            if (!recordImu || Source?.Recorder == null || !Input.gyro.enabled || double.IsNaN(_cameraMinusRealtimeS)) return;
            long us = (long)Math.Round((Time.realtimeSinceStartupAsDouble + _cameraMinusRealtimeS) * 1e6);
            if (us <= _lastImuUs) return;
            _lastImuUs = us;
            var w = Input.gyro.rotationRateUnbiased;
            var a = Input.acceleration * 9.80665f;  // Unity's Input axes and sign, as delivered
            _imu[0] = new ImuReading(us, new V3(w.x, w.y, w.z), new V3(a.x, a.y, a.z));
            if (!_imu[0].Gyro.IsFinite || !_imu[0].Accel.IsFinite) return;
            if (_worker != null) _worker.AddImu(_imu[0]);  // goes into the file before the next image
            else Source.RecordImu(_imu);
        }

        private void LateUpdate()
        {
            if (_worker != null)
                while (_worker.TryTake(out var done)) Took(done.Result, done.WorkMs);
            if (UnavailableReason != null || cameraManager == null || origin == null || origin.Camera == null) return;
            if (!cameraManager.TryAcquireLatestCpuImage(out XRCpuImage image)) return;
            using (image)
            {
                if (image.timestamp <= _lastImageS) return;  // the same image as last time
                _lastImageS = image.timestamp;
                if (double.IsNaN(_cameraMinusRealtimeS)) _cameraMinusRealtimeS = image.timestamp - Time.realtimeSinceStartupAsDouble;
                Push(image);
            }
        }

        private void Push(XRCpuImage image)
        {
            int w = image.width, h = image.height;
            if (w <= 16 || h <= 16 || image.planeCount < 1) return;
            if (Source == null)
            {
                try
                {
                    Source = new NativeTrackingSource(markerId, markerSizeM, w, h, outdoor && NativeTracker.SupportsOutdoor) { DetectEvery = detectEvery, Comparison = Comparison };
                    _maxW = w;
                    _maxH = h;
                    if (trackInBackground)
                        _worker = new TrackingWorker<byte[]>(Source, (f, fw, fh, reuse) =>
                        {
                            var g = reuse != null && reuse.Length == fw * fh ? reuse : new byte[fw * fh];
                            Buffer.BlockCopy(f, 0, g, 0, fw * fh);
                            return g;
                        });
                }
                catch (Exception e) when (e is InvalidOperationException || e is ArgumentException || e is DllNotFoundException)
                {
                    UnavailableReason = e.Message;
                    return;
                }
            }
            if (w > _maxW || h > _maxH) return;  // allocated for the first image's size
            var t0 = Time.realtimeSinceStartupAsDouble;

            // Luma plane → tight grey rows (row 0 at the top, as the CPU image); in background mode into a buffer the
            // tracking thread owns until it gives it back.
            var plane = image.GetPlane(0);
            var data = plane.data;
            byte[] grey = _worker != null ? _worker.Rent() : _grey;
            if (grey == null || grey.Length != w * h) grey = new byte[w * h];
            if (_worker == null) _grey = grey;
            if (plane.pixelStride == 1)
            {
                for (int y = 0; y < h; y++) NativeArraySlice(data, y * plane.rowStride, grey, y * w, w);
            }
            else
            {
                for (int y = 0; y < h; y++)
                    for (int x = 0; x < w; x++) grey[y * w + x] = data[y * plane.rowStride + x * plane.pixelStride];
            }

            // ARCore's intrinsics are for its image resolution; scale them to this image if it differs.
            CameraIntrinsics k;
            if (cameraManager.TryGetIntrinsics(out XRCameraIntrinsics ki) && ki.resolution.x > 0 && ki.resolution.y > 0)
            {
                double sx = (double)w / ki.resolution.x, sy = (double)h / ki.resolution.y;
                k = new CameraIntrinsics(ki.focalLength.x * sx, ki.focalLength.y * sy, ki.principalPoint.x * sx, ki.principalPoint.y * sy, w, h);
            }
            else k = CameraIntrinsics.FromHfov(w, h, 65 * Math.PI / 180);

            ReferenceTracking = ARSession.state == ARSessionState.SessionTracking;
            RigidPose? reference = null;
            if (ReferenceTracking)
            {
                var ot = origin.transform;
                var ct = origin.Camera.transform;
                var p = ot.InverseTransformPoint(ct.position);
                var q = Quaternion.Inverse(ot.rotation) * ct.rotation;
                // A pose that stays bit-identical while ARCore says it tracks means nothing moves the camera (no pose
                // driver on it): never record or compare against that.
                _samePose = p.Equals(_lastPose) && q.Equals(_lastRot) ? _samePose + 1 : 0;
                _lastPose = p;
                _lastRot = q;
                ReferenceFrozen = _samePose >= FrozenAfterFrames;
                if (!ReferenceFrozen) reference = EngineFrames.FromUnity(new RigidPose(UnityConvert.ToV3(p), UnityConvert.ToQ4(q)));
            }
            ReferenceKnown = reference != null;
            ImageWidth = w;
            ImageHeight = h;
            if (_worker != null)
            {
                _worker.Submit(grey, w, h, image.timestamp * 1000.0, k, reference);
                return;
            }
            NativeTrackerResult r;
            lock (_gate)
            {
                try { Source.Step(image.timestamp * 1000.0, grey, w, h, k, reference); }
                catch (ArgumentException) { return; }
                r = Source.Last;
            }
            Took(r, (Time.realtimeSinceStartupAsDouble - t0) * 1000.0);
        }

        private void Took(NativeTrackerResult r, double ms)
        {
            Last = r;
            Frames++;
            LastStepMs = ms;
            lock (SourceGate)
            {
                FitKnown = Comparison.HasFit;
                MapFromWorld = Comparison.MapFromWorld;
                FitScale = Comparison.Scale;
                FitRmsM = Comparison.RmsM;
                FitLastErrorM = Comparison.LastErrorM;
                FitPairs = Comparison.Pairs;
            }
        }

        private static void NativeArraySlice(global::Unity.Collections.NativeArray<byte> src, int start, byte[] dst, int dstStart, int count)
            => global::Unity.Collections.NativeArray<byte>.Copy(src, start, dst, dstStart, count);

        /// <summary>Forget the tracker's map and the comparison (e.g. after moving the marker).</summary>
        public void ResetTracking()
        {
            if (Source == null) { Comparison.Clear(); return; }
            lock (SourceGate)
            {
                Source.Reset();
                Comparison.Clear();
            }
            Last = default;
            FitKnown = false;
            FitPairs = 0;
        }

        /// <summary>
        /// Start writing the images, markers, tracker answers and ARCore's poses to a frame file under
        /// Application.persistentDataPath (about 0.3 MB per 640×480 frame; stops at <paramref name="maxMegabytes"/>), and with
        /// <see cref="recordImu"/> the gyroscope and accelerometer (recorded only; replay such files with --no-imu until
        /// the axes are calibrated).
        /// The file shows the user's room: it stays on the phone unless the user sends it. Null when not tracking yet.
        /// </summary>
        public string StartRecording(int maxMegabytes = 512)
        {
            if (Source == null) return null;
            StopRecording();
            lock (SourceGate) return StartRecordingLocked(maxMegabytes);
        }

        private string StartRecordingLocked(int maxMegabytes)
        {
            string kind = Source.Tracker.Outdoor ? "armap-arcore-street-" : "armap-arcore-";
            string path = System.IO.Path.Combine(Application.persistentDataPath, kind + DateTime.Now.ToString("yyyyMMdd-HHmmss") + ".arfr");
            if (recordImu && SystemInfo.supportsGyroscope)
            {
                Input.gyro.enabled = true;
                // Header only: the true camera ← device rotation is measured from the file (see docs/native-tracker.md).
                Source.RecordImuOnly(NativeTracker.CameraFromDevice(0), 0);
            }
            Source.Recorder = new ArfrRecorder(System.IO.File.Create(path), Source.Tracker.Outdoor ? "device-arcore-street" : "device-arcore", (long)maxMegabytes << 20) { GroundTruthSource = "arcore" };
            RecordingPath = path;
            if (Source.Tracker.Outdoor && recordGeo)
            {
                DeviceGeoLog.StartDeviceSensors();
                try { GeoLog = new DeviceGeoLog(path); }
                catch (System.IO.IOException e) { Debug.LogWarning("AR Map: no GPS log: " + e.Message); }
            }
            return path;
        }

        /// <summary>Finish the recording. Returns frames written.</summary>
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
            _worker?.Dispose();
            _worker = null;
            StopRecording();
            Source?.Dispose();
            Source = null;
        }
    }
}
