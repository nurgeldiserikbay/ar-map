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

        public NativeTrackingSource Source { get; private set; }
        public ReferenceComparison Comparison { get; } = new ReferenceComparison();
        public string UnavailableReason { get; private set; }
        /// <summary>Images given to the tracker.</summary>
        public int Frames { get; private set; }
        /// <summary>Size of the last image.</summary>
        public int ImageWidth { get; private set; }
        public int ImageHeight { get; private set; }
        /// <summary>Time the last image took (grey copy, detector, tracker), milliseconds.</summary>
        public double LastStepMs { get; private set; }
        /// <summary>Whether ARCore tracked on the last image (only then is its pose a reference).</summary>
        public bool ReferenceTracking { get; private set; }
        public string RecordingPath { get; private set; }
        public bool Recording => Source?.Recorder != null;

        private byte[] _grey;
        private int _maxW, _maxH;
        private double _lastImageS = double.NegativeInfinity;
        private double _cameraMinusRealtimeS = double.NaN;  // image clock − Time.realtimeSinceStartup, from the first image
        private long _lastImuUs = long.MinValue;
        private readonly ImuReading[] _imu = new ImuReading[1];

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
            // One reading per rendered frame, stamped in the camera image's clock (offset taken at the first image, so
            // it includes the image latency: measured offline against ARCore's rotation).
            if (!recordImu || Source?.Recorder == null || !Input.gyro.enabled || double.IsNaN(_cameraMinusRealtimeS)) return;
            long us = (long)Math.Round((Time.realtimeSinceStartupAsDouble + _cameraMinusRealtimeS) * 1e6);
            if (us <= _lastImuUs) return;
            _lastImuUs = us;
            var w = Input.gyro.rotationRateUnbiased;
            var a = Input.acceleration * 9.80665f;  // Unity's Input axes and sign, as delivered
            _imu[0] = new ImuReading(us, new V3(w.x, w.y, w.z), new V3(a.x, a.y, a.z));
            Source.RecordImu(_imu);
        }

        private void LateUpdate()
        {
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
                    Source = new NativeTrackingSource(markerId, markerSizeM, w, h) { DetectEvery = detectEvery, Comparison = Comparison };
                    _maxW = w;
                    _maxH = h;
                }
                catch (Exception e) when (e is InvalidOperationException || e is ArgumentException || e is DllNotFoundException)
                {
                    UnavailableReason = e.Message;
                    return;
                }
            }
            if (w > _maxW || h > _maxH) return;  // allocated for the first image's size
            var t0 = Time.realtimeSinceStartupAsDouble;

            // Luma plane → tight grey rows (row 0 at the top, as the CPU image).
            var plane = image.GetPlane(0);
            var data = plane.data;
            if (_grey == null || _grey.Length != w * h) _grey = new byte[w * h];
            if (plane.pixelStride == 1)
            {
                for (int y = 0; y < h; y++) NativeArraySlice(data, y * plane.rowStride, _grey, y * w, w);
            }
            else
            {
                for (int y = 0; y < h; y++)
                    for (int x = 0; x < w; x++) _grey[y * w + x] = data[y * plane.rowStride + x * plane.pixelStride];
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
                reference = EngineFrames.FromUnity(new RigidPose(UnityConvert.ToV3(p), UnityConvert.ToQ4(q)));
            }
            try { Source.Step(image.timestamp * 1000.0, _grey, w, h, k, reference); }
            catch (ArgumentException) { return; }
            ImageWidth = w;
            ImageHeight = h;
            Frames++;
            LastStepMs = (Time.realtimeSinceStartupAsDouble - t0) * 1000.0;
        }

        private static void NativeArraySlice(global::Unity.Collections.NativeArray<byte> src, int start, byte[] dst, int dstStart, int count)
            => global::Unity.Collections.NativeArray<byte>.Copy(src, start, dst, dstStart, count);

        /// <summary>Forget the tracker's map and the comparison (e.g. after moving the marker).</summary>
        public void ResetTracking()
        {
            Source?.Reset();
            Comparison.Clear();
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
            string path = System.IO.Path.Combine(Application.persistentDataPath, "armap-arcore-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + ".arfr");
            if (recordImu && SystemInfo.supportsGyroscope)
            {
                Input.gyro.enabled = true;
                // Header only: the true camera ← device rotation is measured from the file (see docs/native-tracker.md).
                Source.RecordImuOnly(NativeTracker.CameraFromDevice(0), 0);
            }
            Source.Recorder = new ArfrRecorder(System.IO.File.Create(path), "device-arcore", (long)maxMegabytes << 20) { GroundTruthSource = "arcore" };
            RecordingPath = path;
            return path;
        }

        /// <summary>Finish the recording. Returns frames written.</summary>
        public int StopRecording()
        {
            var r = Source?.Recorder;
            if (r == null) return 0;
            Source.Recorder = null;
            int n = r.Frames;
            r.Dispose();
            return n;
        }

        private void OnDestroy()
        {
            StopRecording();
            Source?.Dispose();
            Source = null;
        }
    }
}
