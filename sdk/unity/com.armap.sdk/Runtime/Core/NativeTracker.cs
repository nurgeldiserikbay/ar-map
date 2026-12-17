using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

namespace ArMap.Sdk
{
    /// <summary>State of the native tracker (core/include/ar_map/tracker.h, ar_track_state).</summary>
    public enum NativeTrackState { Initializing = 0, Tracking = 1, Limited = 2, Lost = 3 }

    /// <summary>Where the pose came from (ar_pose_source).</summary>
    public enum NativePoseSource { None = 0, Marker = 1, MarkerMap = 2, Map = 3, Reloc = 4 }

    /// <summary>One frame's answer of <see cref="NativeTracker"/>.</summary>
    public readonly struct NativeTrackerResult
    {
        public readonly long TimestampUs;
        public readonly NativeTrackState State;
        public readonly NativePoseSource Source;
        /// <summary>True only for Tracking / Limited. Without it <see cref="MapFromCamera"/> must not be used.</summary>
        public readonly bool HasPose;
        /// <summary>The defining marker produced this frame's pose.</summary>
        public readonly bool MarkerUsed;
        /// <summary>Camera pose in the map (right-handed, Y up, metres); camera +Y up, looking along −Z.</summary>
        public readonly RigidPose MapFromCamera;
        /// <summary>Null = unknown (never reported as 0).</summary>
        public readonly double? ReprojRmsPx, PositionStdM, RotationStdRad;
        public readonly int Inliers;

        public NativeTrackerResult(long ts, NativeTrackState state, NativePoseSource source, bool hasPose, bool markerUsed,
            RigidPose mapFromCamera, double? rms, double? posStd, double? rotStd, int inliers)
        {
            TimestampUs = ts; State = state; Source = source; HasPose = hasPose; MarkerUsed = markerUsed;
            MapFromCamera = mapFromCamera; ReprojRmsPx = rms; PositionStdM = posStd; RotationStdRad = rotStd; Inliers = inliers;
        }
    }

    /// <summary>
    /// The C ABI of core/include/ar_map/tracker.h (tracker ABI 1), declared field by field so every struct is
    /// blittable. <see cref="LayoutProblem"/> checks sizes and offsets against the numbers pinned by static_assert
    /// in core/src/tracker.cpp.
    /// </summary>
    public static class NativeTrackerAbi
    {
#if UNITY_IOS && !UNITY_EDITOR
        public const string Library = "__Internal";
#else
        public const string Library = "ar_map_core";
#endif
        public const uint AbiVersion = 1;
        public const uint CapMarkerPose = 0x1;
        public const uint CapVisualOdometry = 0x2;
        public const uint CapGyro = 0x4;
        public const uint CapMapPoints = 0x8;
        public const uint CapMapExport = 0x10;
        public const uint CapPriorMap = 0x20;
        public const uint CapOutdoor = 0x40;
        /// <summary>ar_tracker_config_v1.flags: outdoor mode (AR_TRACKER_CONFIG_OUTDOOR).</summary>
        public const uint ConfigOutdoor = 0x1;
        public const int MaxPriorPoints = 3000;
        public const uint PointAnchored = 0x1;
        public const uint PixelGray8 = 1;
        public const int StatusOk = 0, StatusInvalid = 1, StatusRange = 2;

        [StructLayout(LayoutKind.Sequential)]
        public struct Config
        {
            public uint StructSize, Version;
            public int MarkerId;
            public uint MaxWidth, MaxHeight, MaxMarkers;
            public double MarkerSizeM;
            public uint Flags, Reserved;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct Marker
        {
            public int Id;
            public uint Reserved;
            public double X0, Y0, X1, Y1, X2, Y2, X3, Y3;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct Frame
        {
            public uint StructSize, Version;
            public long TimestampUs;
            public uint Format, Width, Height, StrideBytes;
            public ulong DataLen;
            public IntPtr Data;
            public double Fx, Fy, Cx, Cy;
            public uint MarkersDetected, MarkerCount;
            public IntPtr Markers;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct Pose
        {
            public double Tx, Ty, Tz, Qx, Qy, Qz, Qw;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct Result
        {
            public uint StructSize, Version;
            public long TimestampUs;
            public uint State, Source, PoseValid, MarkerUsed;
            public Pose MapFromCamera;
            public double ReprojRmsPx, PositionStdM, RotationStdRad;
            public uint Inliers, Reserved;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct ImuConfig
        {
            public uint StructSize, Version;
            public double R00, R01, R02, R10, R11, R12, R20, R21, R22; // camera_from_device, row-major
            public long ImuMinusCameraUs;
            public uint Flags, Reserved;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct ImuSample
        {
            public long TimestampUs;
            public double Gx, Gy, Gz;
            public double Ax, Ay, Az;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct ImuBatch
        {
            public uint StructSize, Version, Count, Reserved;
            public IntPtr Samples;
        }

        public const int MaxImuBatch = 256;

        [StructLayout(LayoutKind.Sequential)]
        public struct MapPoint
        {
            public double X, Y, Z;
            public uint Seen, Flags;
        }

        /// <summary>ar_tracker_map_landmark_v1 (64 B): a map point with its brief256-v1 descriptor.</summary>
        [StructLayout(LayoutKind.Sequential)]
        public struct MapLandmark
        {
            public double X, Y, Z;
            public uint Seen, Flags;
            public uint D0, D1, D2, D3, D4, D5, D6, D7;
        }

        [DllImport(Library, EntryPoint = "ar_tracker_abi_version")] public static extern uint ar_tracker_abi_version();
        [DllImport(Library, EntryPoint = "ar_tracker_capabilities")] public static extern uint ar_tracker_capabilities();
        [DllImport(Library, EntryPoint = "ar_tracker_create")] public static extern int ar_tracker_create(ref Config config, out IntPtr tracker);
        [DllImport(Library, EntryPoint = "ar_tracker_push_frame")] public static extern int ar_tracker_push_frame(TrackerHandle tracker, ref Frame frame, ref Result result);
        [DllImport(Library, EntryPoint = "ar_tracker_reset")] public static extern int ar_tracker_reset(TrackerHandle tracker);
        [DllImport(Library, EntryPoint = "ar_tracker_destroy")] public static extern void ar_tracker_destroy(IntPtr tracker);
        [DllImport(Library, EntryPoint = "ar_tracker_set_imu")] public static extern int ar_tracker_set_imu(TrackerHandle tracker, ref ImuConfig config);
        [DllImport(Library, EntryPoint = "ar_tracker_push_imu")] public static extern int ar_tracker_push_imu(TrackerHandle tracker, ref ImuBatch batch);
        [DllImport(Library, EntryPoint = "ar_tracker_map_export")] public static extern int ar_tracker_map_export(TrackerHandle tracker, IntPtr landmarks, uint capacity, out uint count);
        [DllImport(Library, EntryPoint = "ar_tracker_load_prior_map")] public static extern int ar_tracker_load_prior_map(TrackerHandle tracker, MapLandmark[] points, uint count);
        [DllImport(Library, EntryPoint = "ar_tracker_map_points")] public static extern int ar_tracker_map_points(TrackerHandle tracker, IntPtr points, uint capacity, out uint count);

        private static readonly (Type type, int size, (string field, int offset)[] fields)[] Expected =
        {
            (typeof(Config), 40, new[] { ("StructSize", 0), ("Version", 4), ("MarkerId", 8), ("MaxWidth", 12), ("MaxHeight", 16),
                ("MaxMarkers", 20), ("MarkerSizeM", 24), ("Flags", 32), ("Reserved", 36) }),
            (typeof(Marker), 72, new[] { ("Id", 0), ("Reserved", 4), ("X0", 8), ("Y3", 64) }),
            (typeof(Frame), 96, new[] { ("StructSize", 0), ("Version", 4), ("TimestampUs", 8), ("Format", 16), ("Width", 20),
                ("Height", 24), ("StrideBytes", 28), ("DataLen", 32), ("Data", 40), ("Fx", 48), ("Fy", 56), ("Cx", 64), ("Cy", 72),
                ("MarkersDetected", 80), ("MarkerCount", 84), ("Markers", 88) }),
            (typeof(Pose), 56, new[] { ("Tx", 0), ("Qx", 24), ("Qw", 48) }),
            (typeof(Result), 120, new[] { ("StructSize", 0), ("Version", 4), ("TimestampUs", 8), ("State", 16), ("Source", 20),
                ("PoseValid", 24), ("MarkerUsed", 28), ("MapFromCamera", 32), ("ReprojRmsPx", 88), ("PositionStdM", 96),
                ("RotationStdRad", 104), ("Inliers", 112), ("Reserved", 116) }),
            (typeof(ImuConfig), 96, new[] { ("StructSize", 0), ("Version", 4), ("R00", 8), ("R22", 72), ("ImuMinusCameraUs", 80),
                ("Flags", 88), ("Reserved", 92) }),
            (typeof(ImuSample), 56, new[] { ("TimestampUs", 0), ("Gx", 8), ("Gz", 24), ("Ax", 32), ("Az", 48) }),
            (typeof(ImuBatch), 24, new[] { ("StructSize", 0), ("Version", 4), ("Count", 8), ("Reserved", 12), ("Samples", 16) }),
            (typeof(MapPoint), 32, new[] { ("X", 0), ("Y", 8), ("Z", 16), ("Seen", 24), ("Flags", 28) }),
            (typeof(MapLandmark), 64, new[] { ("X", 0), ("Y", 8), ("Z", 16), ("Seen", 24), ("Flags", 28), ("D0", 32), ("D7", 60) }),
        };

        /// <summary>
        /// Null when the managed structs match the native layout of tracker ABI 1 (64-bit processes only), otherwise
        /// what differs. Needs no native library.
        /// </summary>
        public static string LayoutProblem()
        {
            if (IntPtr.Size != 8) return "tracker ABI 1 needs a 64-bit process";
            foreach (var (type, size, fields) in Expected)
            {
                int s = Marshal.SizeOf(type);
                if (s != size) return $"{type.Name}: size {s}, native {size}";
                foreach (var (field, offset) in fields)
                {
                    int o = (int)Marshal.OffsetOf(type, field);
                    if (o != offset) return $"{type.Name}.{field}: offset {o}, native {offset}";
                }
            }
            return null;
        }
    }

    /// <summary>One IMU reading in the device frame (Android sensor axes: x right, y up, z out of the screen).</summary>
    public readonly struct ImuReading
    {
        /// <summary>IMU clock, µs; strictly increasing.</summary>
        public readonly long TimestampUs;
        /// <summary>Angular rate, rad/s.</summary>
        public readonly V3 Gyro;
        /// <summary>Specific force (gravity included), m/s²; not used by the tracker yet.</summary>
        public readonly V3 Accel;
        public ImuReading(long timestampUs, V3 gyro, V3 accel) { TimestampUs = timestampUs; Gyro = gyro; Accel = accel; }
    }

    /// <summary>Owns one native tracker; Dispose is idempotent and frees it exactly once.</summary>
    public sealed class TrackerHandle : SafeHandleZeroOrMinusOneIsInvalid
    {
        public TrackerHandle() : base(true) { }
        internal TrackerHandle(IntPtr h) : base(true) { SetHandle(h); }

        protected override bool ReleaseHandle()
        {
            NativeTrackerAbi.ar_tracker_destroy(handle);
            return true;
        }
    }

    /// <summary>
    /// The native C++ marker tracker (core/src/tracker.cpp) for phones without ARCore. Feed grey camera frames with
    /// the markers <see cref="ArucoDetector"/> found in them; get the camera pose in the map defined by one printed
    /// marker. One thread at a time per instance. Needs the native library (libar_map_core.so on Android).
    /// </summary>
    public sealed class NativeTracker : IDisposable
    {
        private readonly TrackerHandle _handle;
        private readonly int _maxMarkers;
        private NativeTrackerAbi.Marker[] _markers;

        /// <summary>Whether the native library loads and speaks tracker ABI 1 with marker poses; why not otherwise.</summary>
        public static bool IsAvailable(out string why)
        {
            why = NativeTrackerAbi.LayoutProblem();
            if (why != null) return false;
            try
            {
                uint v = NativeTrackerAbi.ar_tracker_abi_version();
                if (v != NativeTrackerAbi.AbiVersion) { why = $"native tracker ABI {v}, expected {NativeTrackerAbi.AbiVersion}"; return false; }
                if ((NativeTrackerAbi.ar_tracker_capabilities() & NativeTrackerAbi.CapMarkerPose) == 0) { why = "native tracker has no marker pose"; return false; }
                return true;
            }
            catch (DllNotFoundException e) { why = "native library not found: " + e.Message; }
            catch (EntryPointNotFoundException e) { why = "native library without the tracker: " + e.Message; }
            return false;
        }

        /// <param name="markerId">ARUCO_MIP_36h12 id (0..249) of the printed marker that defines the map.</param>
        /// <param name="markerSizeM">Printed side of its black square, metres.</param>
        /// <param name="outdoor">
        /// Outdoor mode (streets, squares: the marker lies on the ground): the ground holds the scale over long walks with
        /// far points and carries the pose through a turn on the spot. Off indoors (it makes rooms worse). Needs
        /// <see cref="SupportsOutdoor"/>.
        /// </param>
        public NativeTracker(int markerId, double markerSizeM, int maxWidth, int maxHeight, int maxMarkers = 16, bool outdoor = false)
        {
            if (!IsAvailable(out string why)) throw new InvalidOperationException(why);
            if (outdoor && !SupportsOutdoor) throw new InvalidOperationException("this AR Map library has no outdoor mode");
            var cfg = new NativeTrackerAbi.Config
            {
                StructSize = (uint)Marshal.SizeOf<NativeTrackerAbi.Config>(),
                Version = 1,
                MarkerId = markerId,
                MaxWidth = (uint)Math.Max(0, maxWidth),
                MaxHeight = (uint)Math.Max(0, maxHeight),
                MaxMarkers = (uint)Math.Max(0, maxMarkers),
                MarkerSizeM = markerSizeM,
                Flags = outdoor ? NativeTrackerAbi.ConfigOutdoor : 0,
            };
            int s = NativeTrackerAbi.ar_tracker_create(ref cfg, out IntPtr h);
            if (s != NativeTrackerAbi.StatusOk) throw Failure(s, "ar_tracker_create");
            _handle = new TrackerHandle(h);
            Outdoor = outdoor;
            _maxMarkers = maxMarkers;
            _markers = new NativeTrackerAbi.Marker[Math.Max(1, maxMarkers)];
        }

        /// <summary>
        /// One grey frame (row 0 at the top). <paramref name="markers"/>: what the detector found in this frame
        /// (corners in the marker's own order, as <see cref="ArucoDetector"/> returns them); null when the detector did
        /// not run on it. Timestamps must strictly increase until <see cref="Reset"/>.
        /// Throws ArgumentException when the native side refuses the input (nothing changes then).
        /// </summary>
        public NativeTrackerResult Push(long timestampUs, byte[] grey, int width, int height, int strideBytes,
            CameraIntrinsics k, IReadOnlyList<ArucoMarker> markers)
        {
            if (_handle.IsClosed) throw new ObjectDisposedException(nameof(NativeTracker));
            if (grey == null) throw new ArgumentNullException(nameof(grey));
            if (width <= 0 || height <= 0 || strideBytes <= 0) throw new ArgumentException("bad image size");
            int count = markers?.Count ?? 0;
            if (count > _maxMarkers) throw new ArgumentException($"more than {_maxMarkers} markers");
            for (int i = 0; i < count; i++)
            {
                var c = markers[i].Corners;
                _markers[i] = new NativeTrackerAbi.Marker
                {
                    Id = markers[i].Id,
                    X0 = c[0].X, Y0 = c[0].Y, X1 = c[1].X, Y1 = c[1].Y, X2 = c[2].X, Y2 = c[2].Y, X3 = c[3].X, Y3 = c[3].Y,
                };
            }

            var pix = GCHandle.Alloc(grey, GCHandleType.Pinned);
            var mk = GCHandle.Alloc(_markers, GCHandleType.Pinned);
            try
            {
                var f = new NativeTrackerAbi.Frame
                {
                    StructSize = (uint)Marshal.SizeOf<NativeTrackerAbi.Frame>(),
                    Version = 1,
                    TimestampUs = timestampUs,
                    Format = NativeTrackerAbi.PixelGray8,
                    Width = (uint)width,
                    Height = (uint)height,
                    StrideBytes = (uint)strideBytes,
                    DataLen = (ulong)grey.LongLength,
                    Data = pix.AddrOfPinnedObject(),
                    Fx = k.Fx, Fy = k.Fy, Cx = k.Cx, Cy = k.Cy,
                    MarkersDetected = markers != null ? 1u : 0u,
                    MarkerCount = (uint)count,
                    Markers = count > 0 ? mk.AddrOfPinnedObject() : IntPtr.Zero,
                };
                var r = new NativeTrackerAbi.Result { StructSize = (uint)Marshal.SizeOf<NativeTrackerAbi.Result>(), Version = 1 };
                int s = NativeTrackerAbi.ar_tracker_push_frame(_handle, ref f, ref r);
                if (s != NativeTrackerAbi.StatusOk) throw Failure(s, "ar_tracker_push_frame");
                var p = r.MapFromCamera;
                return new NativeTrackerResult(r.TimestampUs, (NativeTrackState)r.State, (NativePoseSource)r.Source, r.PoseValid == 1,
                    r.MarkerUsed == 1, new RigidPose(new V3(p.Tx, p.Ty, p.Tz), new Q4(p.Qx, p.Qy, p.Qz, p.Qw)),
                    Known(r.ReprojRmsPx), Known(r.PositionStdM), Known(r.RotationStdRad), (int)r.Inliers);
            }
            finally
            {
                mk.Free();
                pix.Free();
            }
        }

        /// <summary>Whether the loaded library takes the gyroscope (<see cref="EnableImu"/>).</summary>
        public static bool SupportsGyro
        {
            get
            {
                try { return (NativeTrackerAbi.ar_tracker_capabilities() & NativeTrackerAbi.CapGyro) != 0; }
                catch (DllNotFoundException) { return false; }
                catch (EntryPointNotFoundException) { return false; }
            }
        }

        /// <summary>
        /// Rotation CV camera ← device (row-major) for the rear camera when the image is turned by
        /// <paramref name="imageAngleDeg"/> from the phone's natural portrait (0: image +X = screen right in portrait;
        /// 90: landscape with the top of the phone to the left; 270: to the right). Port of imu.ts cameraFromDevice.
        /// </summary>
        public static double[] CameraFromDevice(double imageAngleDeg)
        {
            double a = imageAngleDeg * Math.PI / 180;
            double c = Math.Round(Math.Cos(a) * 1e9) / 1e9, s = Math.Round(Math.Sin(a) * 1e9) / 1e9;
            return new[] { c, -s, 0, -s, -c, 0, 0, 0, -1 };
        }

        /// <summary>
        /// Turn on the gyroscope input (or change its calibration); forgets buffered samples and the learnt bias.
        /// <paramref name="imuMinusCameraUs"/>: IMU stamp minus camera stamp of the same instant (0 when both are
        /// stamped on one clock). Throws ArgumentException for an improper rotation or an offset beyond ±1 s.
        /// </summary>
        public void EnableImu(double[] cameraFromDevice, long imuMinusCameraUs = 0)
        {
            if (_handle.IsClosed) throw new ObjectDisposedException(nameof(NativeTracker));
            if (cameraFromDevice == null || cameraFromDevice.Length != 9) throw new ArgumentException("cameraFromDevice needs 9 numbers");
            var r = cameraFromDevice;
            var c = new NativeTrackerAbi.ImuConfig
            {
                StructSize = (uint)Marshal.SizeOf<NativeTrackerAbi.ImuConfig>(),
                Version = 1,
                R00 = r[0], R01 = r[1], R02 = r[2], R10 = r[3], R11 = r[4], R12 = r[5], R20 = r[6], R21 = r[7], R22 = r[8],
                ImuMinusCameraUs = imuMinusCameraUs,
            };
            int s = NativeTrackerAbi.ar_tracker_set_imu(_handle, ref c);
            if (s != NativeTrackerAbi.StatusOk) throw Failure(s, "ar_tracker_set_imu");
            ImuEnabled = true;
        }

        public bool ImuEnabled { get; private set; }

        /// <summary>
        /// Append IMU readings (any number; sent in batches of 256). Throws ArgumentException when the native side
        /// refuses a batch (before <see cref="EnableImu"/>, out of order, non-finite, out of range): that batch and the
        /// ones after it are not stored, the earlier ones are.
        /// </summary>
        public void PushImu(IReadOnlyList<ImuReading> samples)
        {
            if (_handle.IsClosed) throw new ObjectDisposedException(nameof(NativeTracker));
            if (samples == null || samples.Count == 0) return;
            if (_imu == null) _imu = new NativeTrackerAbi.ImuSample[NativeTrackerAbi.MaxImuBatch];
            for (int start = 0; start < samples.Count; start += NativeTrackerAbi.MaxImuBatch)
            {
                int n = Math.Min(NativeTrackerAbi.MaxImuBatch, samples.Count - start);
                for (int i = 0; i < n; i++)
                {
                    var x = samples[start + i];
                    _imu[i] = new NativeTrackerAbi.ImuSample
                    {
                        TimestampUs = x.TimestampUs,
                        Gx = x.Gyro.X, Gy = x.Gyro.Y, Gz = x.Gyro.Z,
                        Ax = x.Accel.X, Ay = x.Accel.Y, Az = x.Accel.Z,
                    };
                }
                var pin = GCHandle.Alloc(_imu, GCHandleType.Pinned);
                try
                {
                    var b = new NativeTrackerAbi.ImuBatch
                    {
                        StructSize = (uint)Marshal.SizeOf<NativeTrackerAbi.ImuBatch>(),
                        Version = 1,
                        Count = (uint)n,
                        Samples = pin.AddrOfPinnedObject(),
                    };
                    int s = NativeTrackerAbi.ar_tracker_push_imu(_handle, ref b);
                    if (s != NativeTrackerAbi.StatusOk) throw Failure(s, "ar_tracker_push_imu");
                }
                finally { pin.Free(); }
            }
        }

        private NativeTrackerAbi.ImuSample[] _imu;

        /// <summary>Whether the loaded library can copy its sparse map out (<see cref="MapPoints"/>).</summary>
        public static bool SupportsMapPoints
        {
            get
            {
                try { return (NativeTrackerAbi.ar_tracker_capabilities() & NativeTrackerAbi.CapMapPoints) != 0; }
                catch (DllNotFoundException) { return false; }
                catch (EntryPointNotFoundException) { return false; }
            }
        }

        /// <summary>
        /// Snapshot of the tracker's sparse map (map frame: right-handed, +Y up, metres) into <paramref name="into"/>
        /// (cleared first), e.g. for <see cref="RoomBuilder.Build"/>. Returns how many points the map has. The map
        /// changes every frame; call between pushes on the same thread. Allocates only when the buffer has to grow.
        /// </summary>
        public int MapPoints(List<RoomBuilder.MapPoint> into)
        {
            if (_handle.IsClosed) throw new ObjectDisposedException(nameof(NativeTracker));
            if (into == null) throw new ArgumentNullException(nameof(into));
            into.Clear();
            int s = NativeTrackerAbi.ar_tracker_map_points(_handle, IntPtr.Zero, 0, out uint total);
            if (s != NativeTrackerAbi.StatusOk) throw Failure(s, "ar_tracker_map_points");
            if (_points == null || _points.Length < total) _points = new NativeTrackerAbi.MapPoint[Math.Max(256, (int)total * 5 / 4)];
            var pin = GCHandle.Alloc(_points, GCHandleType.Pinned);
            uint n;
            try
            {
                s = NativeTrackerAbi.ar_tracker_map_points(_handle, pin.AddrOfPinnedObject(), (uint)_points.Length, out n);
                if (s != NativeTrackerAbi.StatusOk) throw Failure(s, "ar_tracker_map_points");
            }
            finally { pin.Free(); }
            int copy = (int)Math.Min(n, (uint)_points.Length);
            for (int i = 0; i < copy; i++)
            {
                var p = _points[i];
                into.Add(new RoomBuilder.MapPoint(new V3(p.X, p.Y, p.Z), (int)Math.Min(p.Seen, int.MaxValue)));
            }
            return copy;
        }

        private NativeTrackerAbi.MapPoint[] _points;

        /// <summary>Whether the loaded library can export its map with descriptors (<see cref="MapExport"/>).</summary>
        public static bool SupportsMapExport
        {
            get
            {
                try { return (NativeTrackerAbi.ar_tracker_capabilities() & NativeTrackerAbi.CapMapExport) != 0; }
                catch (DllNotFoundException) { return false; }
                catch (EntryPointNotFoundException) { return false; }
            }
        }

        /// <summary>
        /// Snapshot of the map with each point's brief256-v1 descriptor, for a map draft (<see cref="MapDraft"/>), into
        /// <paramref name="into"/> (cleared first). Same order and rules as <see cref="MapPoints"/>.
        /// </summary>
        public int MapExport(List<MapLandmark> into)
        {
            if (_handle.IsClosed) throw new ObjectDisposedException(nameof(NativeTracker));
            if (into == null) throw new ArgumentNullException(nameof(into));
            into.Clear();
            int s = NativeTrackerAbi.ar_tracker_map_export(_handle, IntPtr.Zero, 0, out uint total);
            if (s != NativeTrackerAbi.StatusOk) throw Failure(s, "ar_tracker_map_export");
            if (_landmarks == null || _landmarks.Length < total) _landmarks = new NativeTrackerAbi.MapLandmark[Math.Max(256, (int)total * 5 / 4)];
            var pin = GCHandle.Alloc(_landmarks, GCHandleType.Pinned);
            uint n;
            try
            {
                s = NativeTrackerAbi.ar_tracker_map_export(_handle, pin.AddrOfPinnedObject(), (uint)_landmarks.Length, out n);
                if (s != NativeTrackerAbi.StatusOk) throw Failure(s, "ar_tracker_map_export");
            }
            finally { pin.Free(); }
            int copy = (int)Math.Min(n, (uint)_landmarks.Length);
            for (int i = 0; i < copy; i++)
            {
                var p = _landmarks[i];
                into.Add(new MapLandmark(new V3(p.X, p.Y, p.Z), (int)Math.Min(p.Seen, int.MaxValue), (p.Flags & 1) != 0,
                    new[] { p.D0, p.D1, p.D2, p.D3, p.D4, p.D5, p.D6, p.D7 }));
            }
            return copy;
        }

        private NativeTrackerAbi.MapLandmark[] _landmarks;

        /// <summary>Whether the loaded library can start a session from a saved map (<see cref="LoadPriorMap"/>).</summary>
        /// <summary>Whether this tracker runs in outdoor mode (set at creation).</summary>
        public bool Outdoor { get; }

        /// <summary>Whether the loaded library has the outdoor mode (AR_TRACKER_CAP_OUTDOOR).</summary>
        public static bool SupportsOutdoor
        {
            get
            {
                try { return (NativeTrackerAbi.ar_tracker_capabilities() & NativeTrackerAbi.CapOutdoor) != 0; }
                catch (DllNotFoundException) { return false; }
                catch (EntryPointNotFoundException) { return false; }
            }
        }

        public static bool SupportsPriorMap
        {
            get
            {
                try { return (NativeTrackerAbi.ar_tracker_capabilities() & NativeTrackerAbi.CapPriorMap) != 0; }
                catch (DllNotFoundException) { return false; }
                catch (EntryPointNotFoundException) { return false; }
            }
        }

        /// <summary>
        /// A new session in a saved map (a published map or another device's <see cref="MapExport"/>): as
        /// <see cref="Reset"/>, then the points are frozen in the tracker, which searches for them from the next frame
        /// (Initializing until found, then poses in the saved map's frame; no marker needed). At most
        /// <see cref="NativeTrackerAbi.MaxPriorPoints"/> points: pass the most-seen first (<see cref="MapDraft.Select"/>
        /// order) and the rest is cut here. The first load allocates the search buffers once.
        /// </summary>
        public int LoadPriorMap(IReadOnlyList<MapLandmark> points)
        {
            if (_handle.IsClosed) throw new ObjectDisposedException(nameof(NativeTracker));
            if (points == null) throw new ArgumentNullException(nameof(points));
            int n = Math.Min(points.Count, NativeTrackerAbi.MaxPriorPoints);
            if (n == 0) throw new ArgumentException("the map has no points", nameof(points));
            var a = new NativeTrackerAbi.MapLandmark[n];
            for (int i = 0; i < n; i++)
            {
                var p = points[i];
                var d = p.Descriptor;
                a[i] = new NativeTrackerAbi.MapLandmark
                {
                    X = p.X.X, Y = p.X.Y, Z = p.X.Z, Seen = (uint)Math.Max(0, p.Seen), Flags = p.Anchored ? NativeTrackerAbi.PointAnchored : 0,
                    D0 = d[0], D1 = d[1], D2 = d[2], D3 = d[3], D4 = d[4], D5 = d[5], D6 = d[6], D7 = d[7],
                };
            }
            int s = NativeTrackerAbi.ar_tracker_load_prior_map(_handle, a, (uint)n);
            if (s != NativeTrackerAbi.StatusOk) throw Failure(s, "ar_tracker_load_prior_map");
            return n;
        }

        /// <summary>Back to Initializing; a new pose epoch: poses from before are not comparable with later ones.</summary>
        public void Reset()
        {
            if (_handle.IsClosed) throw new ObjectDisposedException(nameof(NativeTracker));
            int s = NativeTrackerAbi.ar_tracker_reset(_handle);
            if (s != NativeTrackerAbi.StatusOk) throw Failure(s, "ar_tracker_reset");
        }

        public void Dispose() => _handle?.Dispose();

        private static double? Known(double v) => v >= 0 && !double.IsNaN(v) ? v : (double?)null;

        private static Exception Failure(int status, string call) => status == NativeTrackerAbi.StatusInvalid
            ? new ArgumentException($"{call}: invalid input (AR_INVALID)")
            : new InvalidOperationException($"{call}: status {status}");
    }
}
