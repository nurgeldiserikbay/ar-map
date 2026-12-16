using System;
using System.Collections.Generic;

namespace ArMap.Sdk
{
    /// <summary>
    /// Camera frames → <see cref="ArucoDetector"/> → <see cref="NativeTracker"/> (C++ visual tracker) → the frames
    /// <see cref="MarkerSpatialSession"/> takes in STANDARD mode (worldTracking: true). For phones without ARCore.
    /// The session frame is the tracker's map frame, which the printed marker defines (marker centre at the origin,
    /// lying in the y = 0 plane, as core/src/tracker.cpp), so session_from_room is the identity and the camera moves
    /// in it (<see cref="Last"/>.MapFromCamera). Mapping of states as <see cref="VoSource"/>: Tracking / Limited with a
    /// pose → world tracking with a fix, Initializing → Limited without a fix, Lost → Lost (the next pose opens a new
    /// epoch). One marker cannot verify room identity, so fixes are Unverified. Engine-free; one thread at a time.
    /// </summary>
    public sealed class NativeTrackingSource : IDisposable
    {
        /// <summary>Run the detector on every n-th frame while the map carries the pose; always while it does not.</summary>
        public int DetectEvery = 1;
        public NativeTracker Tracker { get; }
        public ArucoDetector Detector { get; }
        /// <summary>The tracker's answer to the last frame (default before the first one).</summary>
        public NativeTrackerResult Last { get; private set; }
        /// <summary>Markers found in the last frame the detector ran on, corners refined (pixels, rows top → bottom).</summary>
        public IReadOnlyList<ArucoMarker> LastMarkers { get; private set; } = Array.Empty<ArucoMarker>();
        /// <summary>Whether the detector ran on the last frame.</summary>
        public bool DetectedLast { get; private set; }

        /// <summary>
        /// Optional: records every following frame (image, markers, IMU, answer) for replay on a computer
        /// (<see cref="ArfrRecorder"/>). The source does not dispose it; dispose it to finish the file.
        /// </summary>
        public ArfrRecorder Recorder;

        /// <summary>
        /// Optional: compares the tracker with an outside reference passed to <see cref="Step(double, byte[], int, int, CameraIntrinsics, RigidPose?)"/>
        /// (e.g. ARCore's camera on the same frames), refitted every <see cref="ReferenceRefitEvery"/> pairs.
        /// </summary>
        public ReferenceComparison Comparison;
        public int ReferenceRefitEvery = 15;

        private long _lastUs = long.MinValue;
        private int _frame;
        private readonly int _markerId;
        private readonly double _markerSizeM;
        private double[] _imuCfd;
        private long _imuOffUs;

        /// <param name="markerId">ARUCO_MIP_36h12 id (0..249) of the printed marker that defines the map.</param>
        /// <param name="markerSizeM">Printed side of its black square, metres.</param>
        /// <param name="maxWidth">Largest frame width that will be pushed (the tracker allocates for it once).</param>
        /// <param name="maxHeight">Largest frame height that will be pushed.</param>
        public NativeTrackingSource(int markerId, double markerSizeM, int maxWidth, int maxHeight)
        {
            Tracker = new NativeTracker(markerId, markerSizeM, maxWidth, maxHeight);
            Detector = new ArucoDetector();
            _markerId = markerId;
            _markerSizeM = markerSizeM;
        }

        /// <summary>
        /// One grey frame (row 0 at the top, stride = width). Returns the session sample for it; the full tracker answer
        /// is in <see cref="Last"/>. Capture times must not go backwards; equal ones are nudged forward by 1 µs.
        /// </summary>
        public FrameSample Step(double captureMonotonicMs, byte[] grey, int width, int height, CameraIntrinsics k)
            => Step(captureMonotonicMs, grey, width, height, k, null);

        /// <summary>
        /// As <see cref="Step(double, byte[], int, int, CameraIntrinsics)"/>, with an outside reference's camera on the
        /// same frame (world_from_camera in its own world, right-handed Y-up, camera looking along −Z; null: none on
        /// this frame). It goes to <see cref="Comparison"/> and into the recording; the tracker never sees it.
        /// </summary>
        public FrameSample Step(double captureMonotonicMs, byte[] grey, int width, int height, CameraIntrinsics k, RigidPose? referenceWorldFromCamera)
        {
            if (grey == null) throw new ArgumentNullException(nameof(grey));
            if (width <= 0 || height <= 0 || grey.Length < width * height) throw new ArgumentException("grey must hold width*height bytes");
            long us = (long)Math.Round(captureMonotonicMs * 1000);
            if (us <= _lastUs) us = _lastUs + 1;

            bool mapCarries = Last.HasPose && Last.Source == NativePoseSource.Map;
            bool detect = !mapCarries || DetectEvery <= 1 || _frame % DetectEvery == 0;
            _frame++;
            IReadOnlyList<ArucoMarker> markers = null;
            if (detect)
            {
                // The tracker takes sub-pixel corners (as tracker.ts): integer detector corners would put a small
                // marker centimetres off. Markers whose edges are not found are dropped, as tracker.ts does.
                var found = Detector.DetectGray(width, height, grey);
                var refined = new List<ArucoMarker>(found.Count);
                foreach (var m in found)
                {
                    var c = MarkerCornerRefiner.Refine(grey, width, height, m.Corners);
                    if (c != null) refined.Add(new ArucoMarker(m.Id, c, m.HammingDistance));
                }
                markers = refined;
                LastMarkers = refined;
            }
            DetectedLast = detect;
            Last = Tracker.Push(us, grey, width, height, width, k, markers);
            _lastUs = us;
            if (Recorder != null)
            {
                if (!Recorder.Started) Recorder.Begin(width, height, k, _markerId, _markerSizeM, _imuCfd, _imuOffUs);
                Recorder.Frame(us, grey, width, height, markers, Last, referenceWorldFromCamera);
            }
            if (Comparison != null && Last.HasPose && referenceWorldFromCamera.HasValue && referenceWorldFromCamera.Value.IsRigid)
            {
                Comparison.Add(Last.MapFromCamera.T, referenceWorldFromCamera.Value.T);
                if (Comparison.Pairs % Math.Max(1, ReferenceRefitEvery) == 0) Comparison.Refit();
            }
            return ToSample(captureMonotonicMs, Last);
        }

        /// <summary>Turn on the gyroscope input (see <see cref="NativeTracker.EnableImu"/>).</summary>
        public void EnableImu(double[] cameraFromDevice, long imuMinusCameraUs = 0)
        {
            Tracker.EnableImu(cameraFromDevice, imuMinusCameraUs);
            _imuCfd = (double[])cameraFromDevice.Clone();
            _imuOffUs = imuMinusCameraUs;
        }

        /// <summary>
        /// Write IMU readings into the <see cref="Recorder"/> file without giving them to the tracker (e.g. while the
        /// phone's axes and clock are still to be calibrated offline). Call before the recording's first frame: the
        /// file header then carries <paramref name="cameraFromDevice"/> and <paramref name="imuMinusCameraUs"/>.
        /// </summary>
        public void RecordImuOnly(double[] cameraFromDevice, long imuMinusCameraUs = 0)
        {
            if (cameraFromDevice == null || cameraFromDevice.Length != 9) throw new ArgumentException("cameraFromDevice must hold 9 values", nameof(cameraFromDevice));
            _imuCfd = (double[])cameraFromDevice.Clone();
            _imuOffUs = imuMinusCameraUs;
        }

        /// <summary>Readings for the recording only (see <see cref="RecordImuOnly"/>); nothing without a recorder.</summary>
        public void RecordImu(IReadOnlyList<ImuReading> samples) => Recorder?.AddImu(samples);

        /// <summary>IMU readings stamped up to the next frame's capture time (see <see cref="NativeTracker.PushImu"/>).</summary>
        public void PushImu(IReadOnlyList<ImuReading> samples)
        {
            Tracker.PushImu(samples);
            Recorder?.AddImu(samples);
        }

        /// <summary>Snapshot of the sparse map (map frame) for <see cref="RoomBuilder.Build"/>; see <see cref="NativeTracker.MapPoints"/>.</summary>
        public int MapPoints(List<RoomBuilder.MapPoint> into) => Tracker.MapPoints(into);

        /// <summary>The session sample for one tracker answer (as sdk/web vo-source.ts).</summary>
        public static FrameSample ToSample(double captureMonotonicMs, NativeTrackerResult r)
        {
            var state = r.State == NativeTrackState.Tracking ? VoState.Tracking
                : r.State == NativeTrackState.Limited ? VoState.Limited
                : r.State == NativeTrackState.Lost ? VoState.Lost
                : VoState.Initializing;
            return VoSource.Sample(captureMonotonicMs, state, r.HasPose, Consistency.Unverified);
        }

        /// <summary>Forget the map; the next pose opens a new epoch.</summary>
        public void Reset()
        {
            Tracker.Reset();
            Last = default;
            LastMarkers = Array.Empty<ArucoMarker>();
            _lastUs = long.MinValue;
            _frame = 0;
            Comparison?.Clear();  // a new map: the old fit does not hold
        }

        public void Dispose() => Tracker.Dispose();
    }
}
