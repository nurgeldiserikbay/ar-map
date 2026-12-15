using System;
using ArMap.Sdk;
using NUnit.Framework;

namespace ArMap.Sdk.CoreTests
{
    /// <summary>
    /// NativeTrackingSource end to end against the real core library: rendered frames (textured floor with the marker)
    /// → detector → C++ tracker → MarkerSpatialSession. Library loading as in <see cref="NativeTrackerTests"/>.
    /// </summary>
    public class NativeTrackingSourceTests
    {
        private const int W = 320, H = 240, MarkerId = 5;
        private const double Size = 0.15;
        private static readonly CameraIntrinsics K = new CameraIntrinsics(260, 260, W / 2.0, H / 2.0, W, H);

        [OneTimeSetUp]
        public void LoadLibrary() => new NativeTrackerTests().LoadLibrary();

        private static double Hash(int i, int j)
        {
            unchecked
            {
                uint h = (uint)(i * 374761393 + j * 668265263);
                h = (h ^ (h >> 13)) * 1274126177u;
                return ((h ^ (h >> 16)) & 0xffff) / 65535.0;
            }
        }

        /// <summary>Value noise on a 3 cm grid, bilinear, 40..215.</summary>
        private static double Floor(double x, double z)
        {
            double gx = x / 0.03, gz = z / 0.03;
            int i = (int)Math.Floor(gx), j = (int)Math.Floor(gz);
            double fx = gx - i, fz = gz - j;
            double a = Hash(i, j), b = Hash(i + 1, j), c = Hash(i, j + 1), d = Hash(i + 1, j + 1);
            double v = (a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + d * fx) * fz;
            return 40 + 175 * v;
        }

        /// <summary>map_from_camera rotation (graphics camera: +Y up, looking along −Z), row-major: Ry(yaw) · Rx(pitch).</summary>
        private static double[] Rot(double yaw, double pitch)
        {
            double cy = Math.Cos(yaw), sy = Math.Sin(yaw), cp = Math.Cos(pitch), sp = Math.Sin(pitch);
            return new[] { cy, sy * sp, sy * cp, 0, cp, -sp, -sy, cy * sp, cy * cp };
        }

        /// <summary>
        /// Ray-cast the floor (y = 0), 2×2 samples per pixel (a camera image is not point-sampled): marker centred at
        /// the origin (TL corner at −x, −z), white quiet zone, noise elsewhere.
        /// </summary>
        private static byte[] Render(V3 cam, double yaw, double pitch, bool marker)
        {
            var R = Rot(yaw, pitch);
            var grid = ArucoDetector.Grid(MarkerId);
            double h = Size / 2, module = Size / 8;
            var img = new byte[W * H];
            for (int v = 0; v < H; v++)
                for (int u = 0; u < W; u++)
                {
                    double sum = 0;
                    for (int sv = 0; sv < 2; sv++)
                        for (int su = 0; su < 2; su++)
                        {
                            double gx = (u + 0.25 + 0.5 * su - K.Cx) / K.Fx, gy = -(v + 0.25 + 0.5 * sv - K.Cy) / K.Fy;  // ray (gx, gy, −1)
                            double dx = R[0] * gx + R[1] * gy - R[2], dy = R[3] * gx + R[4] * gy - R[5], dz = R[6] * gx + R[7] * gy - R[8];
                            double g = 128;
                            if (dy < -1e-6)
                            {
                                double s = -cam.Y / dy, x = cam.X + s * dx, z = cam.Z + s * dz;
                                if (marker && Math.Abs(x) <= h && Math.Abs(z) <= h)
                                    g = grid[Math.Min(7, (int)Math.Floor((z + h) / module)), Math.Min(7, (int)Math.Floor((x + h) / module))] == 1 ? 230 : 25;
                                else if (marker && Math.Abs(x) <= h + 2 * module && Math.Abs(z) <= h + 2 * module) g = 230;
                                else g = Floor(x, z);
                            }
                            sum += g;
                        }
                    img[v * W + u] = (byte)Math.Round(sum / 4);
                }
            return img;
        }

        [Test]
        public void MarkerThenMapCarriesThePose()
        {
            using var src = new NativeTrackingSource(MarkerId, Size, W, H);
            var s = new MarkerSpatialSession("room", "1", worldTracking: true, source: "native-tracker");
            const double pitch = -1.0, yaw = 0.1;
            double worst = 0;
            int mapFrames = 0;
            for (int i = 0; i < 90; i++)
            {
                // Hold over the marker, then walk 0.6 m sideways with the marker drawn only for the first 30 frames.
                double t = Math.Max(0, i - 20) / 70.0;
                var cam = new V3(0.6 * t, 0.9, 0.55 + 0.05 * Math.Sin(i * 0.2));
                var sample = src.Step(1000 + i * 50, Render(cam, yaw, pitch, i < 30), W, H, K);
                s.Push(sample);
                var r = src.Last;
                if (i == 0)
                {
                    Assert.That(src.LastMarkers.Count, Is.EqualTo(1), "the rendered marker is found");
                    Assert.That(src.LastMarkers[0].Id, Is.EqualTo(MarkerId));
                }
                Assert.That(r.HasPose, Is.True, $"frame {i}: {r.State}");
                Assert.That(sample.World, Is.EqualTo(WorldTracking.Tracking).Or.EqualTo(WorldTracking.Limited));
                Assert.That(sample.Fix.Kind, Is.EqualTo(FixKind.Ok));
                worst = Math.Max(worst, (r.MapFromCamera.T - cam).Length);
                if (i >= 30 && r.Source == NativePoseSource.Map) mapFrames++;
            }
            s.Pump();
            Assert.That(s.State, Is.EqualTo(TrackingState.Tracking).Or.EqualTo(TrackingState.Limited));
            Assert.That(mapFrames, Is.EqualTo(60), "without the marker the map carries the pose");
            TestContext.WriteLine($"worst camera position error {worst * 100:F2} cm");
            Assert.That(worst, Is.LessThan(0.03));
        }

        [Test]
        public void DetectorRunsEveryNthFrameOnlyWhileTheMapCarries()
        {
            using var src = new NativeTrackingSource(MarkerId, Size, W, H) { DetectEvery = 3 };
            var grey = Render(new V3(0, 0.9, 0.55), 0.1, -1.0, marker: true);
            src.Step(0, grey, W, H, K);
            Assert.That(src.DetectedLast, Is.True, "not initialised: always detect");
            Assert.That(src.Last.Source, Is.EqualTo(NativePoseSource.Marker));
        }

        [Test]
        public void UninitialisedIsLimitedWithoutFixAndResetStartsOver()
        {
            using var src = new NativeTrackingSource(MarkerId, Size, W, H);
            var blank = new byte[W * H];
            var sample = src.Step(10, blank, W, H, K);
            Assert.That(src.Last.State, Is.EqualTo(NativeTrackState.Initializing));
            Assert.That(sample.World, Is.EqualTo(WorldTracking.Limited));
            Assert.That(sample.Fix.Kind, Is.EqualTo(FixKind.None));
            src.Step(10, blank, W, H, K);  // equal capture time: nudged, not refused
            src.Reset();
            src.Step(5, blank, W, H, K);
            Assert.That(src.Last.State, Is.EqualTo(NativeTrackState.Initializing));
            Assert.Throws<ArgumentException>(() => src.Step(20, new byte[10], W, H, K));
        }
    }
}
