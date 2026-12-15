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

        [DllImport(Library, EntryPoint = "ar_tracker_abi_version")] public static extern uint ar_tracker_abi_version();
        [DllImport(Library, EntryPoint = "ar_tracker_capabilities")] public static extern uint ar_tracker_capabilities();
        [DllImport(Library, EntryPoint = "ar_tracker_create")] public static extern int ar_tracker_create(ref Config config, out IntPtr tracker);
        [DllImport(Library, EntryPoint = "ar_tracker_push_frame")] public static extern int ar_tracker_push_frame(TrackerHandle tracker, ref Frame frame, ref Result result);
        [DllImport(Library, EntryPoint = "ar_tracker_reset")] public static extern int ar_tracker_reset(TrackerHandle tracker);
        [DllImport(Library, EntryPoint = "ar_tracker_destroy")] public static extern void ar_tracker_destroy(IntPtr tracker);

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
        public NativeTracker(int markerId, double markerSizeM, int maxWidth, int maxHeight, int maxMarkers = 16)
        {
            if (!IsAvailable(out string why)) throw new InvalidOperationException(why);
            var cfg = new NativeTrackerAbi.Config
            {
                StructSize = (uint)Marshal.SizeOf<NativeTrackerAbi.Config>(),
                Version = 1,
                MarkerId = markerId,
                MaxWidth = (uint)Math.Max(0, maxWidth),
                MaxHeight = (uint)Math.Max(0, maxHeight),
                MaxMarkers = (uint)Math.Max(0, maxMarkers),
                MarkerSizeM = markerSizeM,
            };
            int s = NativeTrackerAbi.ar_tracker_create(ref cfg, out IntPtr h);
            if (s != NativeTrackerAbi.StatusOk) throw Failure(s, "ar_tracker_create");
            _handle = new TrackerHandle(h);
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
