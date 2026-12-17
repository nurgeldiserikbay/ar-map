using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using ArMap.Sdk;
using NUnit.Framework;

namespace ArMap.Sdk.CoreTests
{
    /// <summary>
    /// NativeTracker against the real core library. AR_MAP_CORE_LIB = path of libar_map_core (.so / .dylib / .dll),
    /// built from core/ with BUILD_SHARED_LIBS=ON. Without it the tests are ignored, unless AR_MAP_REQUIRE_NATIVE=1
    /// (CI), where a missing library fails.
    /// </summary>
    public class NativeTrackerTests
    {
        private static readonly object Gate = new object();
        private static bool _resolverSet;

        [OneTimeSetUp]
        public void LoadLibrary()
        {
            string path = Environment.GetEnvironmentVariable("AR_MAP_CORE_LIB");
            bool required = Environment.GetEnvironmentVariable("AR_MAP_REQUIRE_NATIVE") == "1";
            if (string.IsNullOrEmpty(path) || !File.Exists(path))
            {
                if (required) Assert.Fail($"AR_MAP_CORE_LIB not found: '{path}'");
                Assert.Ignore("AR_MAP_CORE_LIB not set: native tracker tests skipped");
            }
            lock (Gate)
            {
                if (_resolverSet) return;
                NativeLibrary.SetDllImportResolver(typeof(NativeTracker).Assembly,
                    (name, asm, search) => name == NativeTrackerAbi.Library ? NativeLibrary.Load(path) : IntPtr.Zero);
                _resolverSet = true;
            }
        }

        private const int W = 320, H = 240;
        private static readonly CameraIntrinsics K = new CameraIntrinsics(300, 300, W / 2.0, H / 2.0, W, H);

        /// <summary>map_from_camera rotation (graphics axes), row-major: Ry(yaw) · Rx(pitch).</summary>
        private static double[] Rot(double yaw, double pitch)
        {
            double cy = Math.Cos(yaw), sy = Math.Sin(yaw), cp = Math.Cos(pitch), sp = Math.Sin(pitch);
            return new[] { cy, sy * sp, sy * cp, 0, cp, -sp, -sy, cy * sp, cy * cp };
        }

        /// <summary>Marker id's corners (map TL, TR, BR, BL on the floor, as marker.ts) seen by the camera, pixels.</summary>
        private static ArucoMarker Seen(int id, V3 pos, double yaw, double pitch, double size = 0.15)
        {
            double h = size / 2;
            var X = new[] { new V3(-h, 0, -h), new V3(h, 0, -h), new V3(h, 0, h), new V3(-h, 0, h) };
            var R = Rot(yaw, pitch);
            var px = new Px[4];
            for (int i = 0; i < 4; i++)
            {
                double dx = X[i].X - pos.X, dy = X[i].Y - pos.Y, dz = X[i].Z - pos.Z;
                double gx = R[0] * dx + R[3] * dy + R[6] * dz, gy = R[1] * dx + R[4] * dy + R[7] * dz, gz = R[2] * dx + R[5] * dy + R[8] * dz;
                px[i] = new Px(K.Fx * gx / -gz + K.Cx, K.Fy * -gy / -gz + K.Cy);
            }
            return new ArucoMarker(id, px, 0);
        }

        private static double Angle(Q4 q, double yaw, double pitch)
        {
            var R = Rot(yaw, pitch);
            double x = q.X, y = q.Y, z = q.Z, w = q.W;
            var Q = new[] { 1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z),
                2 * (y * z - x * w), 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y) };
            double tr = 0;
            for (int i = 0; i < 9; i++) tr += Q[i] * R[i];
            return Math.Acos(Math.Min(1, Math.Max(-1, (tr - 1) / 2)));
        }

        private static readonly byte[] Grey = new byte[W * H];

        [Test]
        public void AvailableWithMarkerPose()
        {
            Assert.That(NativeTracker.IsAvailable(out string why), Is.True, why);
        }

        [Test]
        public void PoseFromTheMarkerThenLostThenReset()
        {
            var pos = new V3(0.3, 1.2, 0.9);
            const double yaw = 0.25, pitch = -0.9;
            using var t = new NativeTracker(7, 0.15, 640, 480);

            var r = t.Push(1000, Grey, W, H, W, K, new List<ArucoMarker>());
            Assert.That(r.State, Is.EqualTo(NativeTrackState.Initializing));
            Assert.That(r.HasPose, Is.False);
            Assert.That(r.ReprojRmsPx, Is.Null, "unknown is null, not 0");

            r = t.Push(2000, Grey, W, H, W, K, new[] { Seen(3, pos, yaw, pitch), Seen(7, pos, yaw, pitch) });
            Assert.That(r.State, Is.EqualTo(NativeTrackState.Tracking));
            Assert.That(r.HasPose && r.MarkerUsed && r.Source == NativePoseSource.Marker, Is.True);
            Assert.That(r.Inliers, Is.EqualTo(4));
            var p = r.MapFromCamera.T;
            Assert.That(Math.Sqrt((p.X - pos.X) * (p.X - pos.X) + (p.Y - pos.Y) * (p.Y - pos.Y) + (p.Z - pos.Z) * (p.Z - pos.Z)), Is.LessThan(1e-7));
            Assert.That(Angle(r.MapFromCamera.Q, yaw, pitch), Is.LessThan(1e-7));
            Assert.That(r.ReprojRmsPx, Is.Not.Null.And.LessThan(1e-6));
            Assert.That(r.PositionStdM, Is.Null);

            r = t.Push(3000, Grey, W, H, W, K, null);  // detector did not run
            Assert.That(r.State, Is.EqualTo(NativeTrackState.Lost));
            Assert.That(r.HasPose, Is.False);

            Assert.Throws<ArgumentException>(() => t.Push(3000, Grey, W, H, W, K, null), "repeated timestamp");
            Assert.Throws<ArgumentException>(() => t.Push(4000, Grey, W, H, W - 1, K, null), "stride < width");

            t.Reset();
            r = t.Push(10, Grey, W, H, W, K, null);
            Assert.That(r.State, Is.EqualTo(NativeTrackState.Initializing), "after reset an older timestamp starts a new epoch");
        }

        [Test]
        public void MarkerBackSideGivesNoPose()
        {
            using var t = new NativeTracker(7, 0.15, 640, 480);
            var m = Seen(7, new V3(0.3, 1.2, 0.9), 0.25, -0.9);
            var c = m.Corners;
            var back = new ArucoMarker(7, new[] { c[0], c[3], c[2], c[1] }, 0);
            var r = t.Push(1000, Grey, W, H, W, K, new[] { back });
            Assert.That(r.HasPose, Is.False);
        }

        [Test]
        public void DisposeIsIdempotentAndUseAfterDisposeThrows()
        {
            var t = new NativeTracker(7, 0.15, 640, 480);
            t.Dispose();
            t.Dispose();
            Assert.Throws<ObjectDisposedException>(() => t.Push(1, Grey, W, H, W, K, null));
            Assert.Throws<ObjectDisposedException>(() => t.Reset());
        }

        [Test]
        public void OutdoorModeIsSetAtCreation()
        {
            Assert.That(NativeTracker.SupportsOutdoor, Is.True);
            using var indoor = new NativeTracker(7, 0.15, 640, 480);
            Assert.That(indoor.Outdoor, Is.False);
            using var t = new NativeTracker(7, 0.15, 640, 480, outdoor: true);
            Assert.That(t.Outdoor, Is.True);
            var pos = new V3(0.3, 1.2, 0.9);
            var r = t.Push(2000, Grey, W, H, W, K, new[] { Seen(7, pos, 0.25, -0.9) });
            Assert.That(r.State, Is.EqualTo(NativeTrackState.Tracking));
            Assert.That((r.MapFromCamera.T - pos).Length, Is.LessThan(1e-7));
        }

        [Test]
        public void BadConfigIsRefused()
        {
            Assert.Throws<ArgumentException>(() => new NativeTracker(250, 0.15, 640, 480));
            Assert.Throws<ArgumentException>(() => new NativeTracker(7, 0, 640, 480));
        }
    }
}
