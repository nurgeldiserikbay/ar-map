using System;
using System.Linq;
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
        private static byte[] Render(V3 cam, double yaw, double pitch, bool marker) => Render(cam, yaw, pitch, marker, W, H, K);

        private static byte[] Render(V3 cam, double yaw, double pitch, bool marker, int W, int H, CameraIntrinsics K)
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

            // The sparse map comes out on the floor (y = 0) and RoomBuilder finds that floor.
            Assert.That(NativeTracker.SupportsMapPoints, Is.True);
            var pts = new System.Collections.Generic.List<RoomBuilder.MapPoint>();
            int n = src.MapPoints(pts);
            Assert.That(n, Is.EqualTo(pts.Count).And.GreaterThan(50));
            int onFloor = 0;
            foreach (var p in pts) if (Math.Abs(p.X.Y) < 0.02) onFloor++;
            TestContext.WriteLine($"map points {n}, on the floor {onFloor}");
            Assert.That(onFloor, Is.GreaterThanOrEqualTo(n * 9 / 10));
            var room = RoomBuilder.Build(pts, new RoomBuilder.Options { FloorY = 0, MinSeen = 1 });
            Assert.That(room.FloorY, Is.Not.Null);
            Assert.That(Math.Abs(room.FloorY.Value), Is.LessThan(0.01));
            Assert.That(room.Walls, Is.Empty);
            Assert.That(room.Grid.Cells, Has.Some.EqualTo(RoomGeometry.Free));

            // The same map with descriptors becomes a map draft (map-draft-v1) a reviewer and another device can use.
            Assert.That(NativeTracker.SupportsMapExport, Is.True);
            var lms = new System.Collections.Generic.List<MapLandmark>();
            Assert.That(src.Tracker.MapExport(lms), Is.EqualTo(n));
            for (int i = 0; i < n; i++)
            {
                Assert.That(lms[i].X.X, Is.EqualTo(pts[i].X.X));
                Assert.That(lms[i].Seen, Is.EqualTo(pts[i].Seen));
            }
            var json = MapDraft.ToJson(lms, new MapDraft.Options { SpaceId = "space-1", MapId = "room-1", FrameId = "frame-1", Producer = "synthetic", MinSeen = 1 });
            using (var doc = System.Text.Json.JsonDocument.Parse(json))
            {
                var root = doc.RootElement;
                Assert.That(root.GetProperty("descriptorAlgorithm").GetString(), Is.EqualTo("brief256-v1"));
                Assert.That(root.GetProperty("landmarks").GetArrayLength(), Is.EqualTo(n));
                var first = root.GetProperty("landmarks")[0];
                Assert.That(first.GetProperty("descriptor").GetString(), Does.Match("^[0-9a-f]{64}$"));
            }
            TestContext.WriteLine($"map draft {json.Length} bytes for {n} points");

            // A second device loads that draft and finds itself in it without the marker: from another heading and
            // 1.3× higher, its poses are in the first device's map frame.
            Assert.That(NativeTracker.SupportsPriorMap, Is.True);
            var prior = MapDraft.PriorFromJson(json);
            Assert.That(prior.Count, Is.EqualTo(n));
            for (int i = 0; i < n; i++)
                Assert.That(prior[i].Descriptor, Is.EqualTo(MapDraft.Select(lms, new MapDraft.Options { MinSeen = 1 })[i].Descriptor));
            using var b = new NativeTrackingSource(MarkerId, Size, W, H);
            Assert.That(b.LoadPriorMap(prior), Is.EqualTo(n));
            int firstPose = -1, posed = 0;
            double worstB = 0;
            for (int i = 0; i < 40; i++)
            {
                var cam = new V3(0.15 + 0.008 * i, 1.2, 0.75);
                b.Step(9000 + i * 50, Render(cam, -0.2 + 0.005 * i, -1.0, marker: false), W, H, K);
                var r = b.Last;
                if (!r.HasPose)
                {
                    Assert.That(firstPose, Is.EqualTo(-1), $"frame {i}: lost after finding the map");
                    Assert.That(r.State, Is.EqualTo(NativeTrackState.Initializing));
                    continue;
                }
                if (firstPose < 0)
                {
                    firstPose = i;
                    Assert.That(r.Source, Is.EqualTo(NativePoseSource.Reloc));
                }
                posed++;
                worstB = Math.Max(worstB, (r.MapFromCamera.T - cam).Length);
            }
            TestContext.WriteLine($"second device: map found at frame {firstPose}, {posed}/40 posed, worst {worstB * 100:F2} cm");
            Assert.That(firstPose, Is.InRange(0, 4));
            Assert.That(worstB, Is.LessThan(0.03));
        }

        [Test]
        public void PriorMapInputIsChecked()
        {
            const string ok = "{\"schema\":1,\"convention\":\"RH_Y_UP\",\"descriptorAlgorithm\":\"brief256-v1\",\"landmarks\":[" +
                "{\"id\":\"a\",\"position\":[1,0,-2],\"descriptor\":\"67452301efcdab89efbeadde00000000ffffffff0100000000000080ff00ff00\",\"observations\":7}," +
                "{\"id\":\"b\",\"position\":[0,0,0],\"descriptor\":null,\"observations\":1}]}";
            var l = MapDraft.PriorFromJson(ok);
            Assert.That(l.Count, Is.EqualTo(1), "landmarks without a descriptor are skipped");
            Assert.That(l[0].X.X, Is.EqualTo(1));
            Assert.That(l[0].X.Z, Is.EqualTo(-2));
            Assert.That(l[0].Seen, Is.EqualTo(7));
            Assert.That(l[0].Descriptor[0], Is.EqualTo(0x01234567u));
            foreach (var bad in new[]
            {
                "not json",
                ok.Replace("RH_Y_UP", "LH_Y_UP"),
                ok.Replace("\"brief256-v1\"", "null"),
                ok.Replace("[1,0,-2]", "[1,0]"),
                ok.Replace("[1,0,-2]", "[1,0,-2000]"),
                ok.Replace("[1,0,-2]", "[1,\"0\",-2]"),
                ok.Replace("67452301ef", "67452301EF"),
                ok.Replace("\"descriptor\":\"67452301efcdab89efbeadde00000000ffffffff0100000000000080ff00ff00\"", "\"descriptor\":null"),
            })
                Assert.Throws<SdkException>(() => MapDraft.PriorFromJson(bad), bad);
            using var src = new NativeTrackingSource(MarkerId, Size, W, H);
            Assert.Throws<ArgumentNullException>(() => src.LoadPriorMap(null));
            Assert.Throws<ArgumentException>(() => src.LoadPriorMap(new System.Collections.Generic.List<MapLandmark>()));
            var nan = new System.Collections.Generic.List<MapLandmark> { new MapLandmark(new V3(double.NaN, 0, 0), 1, true, new uint[8]) };
            Assert.Throws<ArgumentException>(() => src.LoadPriorMap(nan), "the tracker refuses a point that is not finite");
        }

        /// <summary>
        /// A 640×480 camera: the marker is found on the full frame, the tracker follows the halved one (auto) with
        /// halved intrinsics and corners, and gives the same camera as tracking the full frame does.
        /// </summary>
        [Test]
        public void FullFrameIsHalvedForTracking()
        {
            const int FW = 640, FH = 480;
            var fk = new CameraIntrinsics(520, 520, FW / 2.0 - 0.5, FH / 2.0 - 0.5, FW, FH);
            var hk = NativeTrackingSource.HalfIntrinsics(fk, FW / 2, FH / 2);
            Assert.That(hk.Fx, Is.EqualTo(260));
            Assert.That(hk.Cx, Is.EqualTo(159.5));
            Assert.That(hk.Cy, Is.EqualTo(119.5));
            Assert.That(hk.Width, Is.EqualTo(320));

            double worstHalf = 0, worstFull = 0;
            using var half = new NativeTrackingSource(MarkerId, Size, FW, FH);
            using var full = new NativeTrackingSource(MarkerId, Size, FW, FH) { TrackDownscale = 1 };
            for (int i = 0; i < 50; i++)
            {
                double t = Math.Max(0, i - 15) / 35.0;
                var cam = new V3(0.4 * t, 0.9, 0.55 + 0.05 * Math.Sin(i * 0.2));
                var img = Render(cam, 0.1, -1.0, i < 25, FW, FH, fk);
                half.Step(1000 + i * 50, img, FW, FH, fk);
                full.Step(1000 + i * 50, img, FW, FH, fk);
                Assert.That(half.TrackWidth, Is.EqualTo(320));
                Assert.That(full.TrackWidth, Is.EqualTo(640));
                if (i == 0)
                {
                    Assert.That(half.LastMarkers.Count, Is.EqualTo(1), "marker found on the full frame");
                    // Detection ran on the full frame in both, and LastMarkers stay in full-frame pixels.
                    for (int c = 0; c < 4; c++)
                    {
                        Assert.That(half.LastMarkers[0].Corners[c].X, Is.EqualTo(full.LastMarkers[0].Corners[c].X));
                        Assert.That(half.LastMarkers[0].Corners[c].Y, Is.EqualTo(full.LastMarkers[0].Corners[c].Y));
                    }
                }
                Assert.That(half.Last.HasPose, Is.True, $"half, frame {i}: {half.Last.State}");
                Assert.That(full.Last.HasPose, Is.True, $"full, frame {i}: {full.Last.State}");
                worstHalf = Math.Max(worstHalf, (half.Last.MapFromCamera.T - cam).Length);
                worstFull = Math.Max(worstFull, (full.Last.MapFromCamera.T - cam).Length);
            }
            TestContext.WriteLine($"worst camera position error: half {worstHalf * 100:F2} cm, full {worstFull * 100:F2} cm");
            Assert.That(worstHalf, Is.LessThan(0.03));
            Assert.That(worstFull, Is.LessThan(0.03));
            Assert.Throws<InvalidOperationException>(() =>
            {
                using var bad = new NativeTrackingSource(MarkerId, Size, FW, FH) { TrackDownscale = 3 };
                bad.Step(0, new byte[FW * FH], FW, FH, fk);
            });
        }

        /// <summary>
        /// The tracker on its own thread gives the same answers as stepping it in place, frame by frame, while recording
        /// (with IMU readings for the file) and comparing with an outside reference; a frame waiting while the worker is busy is replaced by a newer one.
        /// </summary>
        [Test]
        public void WorkerThreadGivesTheSameAnswers()
        {
            var frames = new byte[40][];
            var refs = new RigidPose[frames.Length];
            for (int i = 0; i < frames.Length; i++)
            {
                double t = Math.Max(0, i - 10) / 30.0;
                var cam = new V3(0.4 * t, 0.9, 0.55 + 0.05 * Math.Sin(i * 0.2));
                frames[i] = Render(cam, 0.1, -1.0, i < 20);
                refs[i] = ReferenceCamera(cam, 0.1, -1.0, 1);
            }
            using var direct = new NativeTrackingSource(MarkerId, Size, W, H) { Comparison = new ReferenceComparison() };
            using var src = new NativeTrackingSource(MarkerId, Size, W, H) { Comparison = new ReferenceComparison() };
            int converted = 0;
            using (var worker = new TrackingWorker<byte[]>(src, (f, w, h, reuse) =>
            {
                converted++;
                var g = reuse != null && reuse.Length == w * h ? reuse : new byte[w * h];
                Buffer.BlockCopy(f, 0, g, 0, w * h);
                return g;
            }))
            {
                var stream = new System.IO.MemoryStream();
                lock (worker.Gate)
                {
                    src.RecordImuOnly(NativeTracker.CameraFromDevice(0));
                    src.Recorder = new ArfrRecorder(stream, "test");
                }
                for (int i = 0; i < frames.Length; i++)
                {
                    double ms = 1000 + i * 50;
                    var want = direct.Step(ms, frames[i], W, H, K, refs[i]);
                    worker.AddImu(new ImuReading((long)(ms * 1000) - 10000, new V3(0, 0.01, 0), new V3(0, 9.81, 0)));
                    var buf = worker.Rent() ?? new byte[W * H];
                    Buffer.BlockCopy(frames[i], 0, buf, 0, W * H);
                    worker.Submit(buf, W, H, ms, K, refs[i]);
                    Assert.That(worker.WaitIdle(30000), Is.True);
                    Assert.That(worker.TryTake(out var got), Is.True, $"frame {i}");
                    Assert.That(worker.TryTake(out _), Is.False);
                    Assert.That(got.CaptureMonotonicMs, Is.EqualTo(ms));
                    Assert.That(got.Sample.World, Is.EqualTo(want.World));
                    Assert.That(got.Result.State, Is.EqualTo(direct.Last.State));
                    Assert.That(got.Result.HasPose, Is.EqualTo(direct.Last.HasPose));
                    Assert.That((got.Result.MapFromCamera.T - direct.Last.MapFromCamera.T).Length, Is.EqualTo(0), $"frame {i}: same pose");
                    Assert.That(got.WorkMs, Is.GreaterThan(0));
                }
                Assert.That(worker.Processed, Is.EqualTo(frames.Length));
                Assert.That(worker.Dropped, Is.EqualTo(0));
                Assert.That(converted, Is.EqualTo(frames.Length));
                Assert.That(worker.LastError, Is.Null);
                lock (worker.Gate)
                {
                    Assert.That(src.Comparison.Pairs, Is.EqualTo(direct.Comparison.Pairs).And.GreaterThan(30), "the reference reached the comparison");
                    Assert.That(src.Comparison.RmsM, Is.EqualTo(direct.Comparison.RmsM));
                }
                lock (worker.Gate)
                {
                    Assert.That(src.Recorder.Frames, Is.EqualTo(frames.Length));
                    src.Recorder.Dispose();
                    src.Recorder = null;
                }

                // Busy worker (the caller holds the gate): of three frames submitted meanwhile only the newest is
                // stepped, the other two are dropped and their buffers come back for reuse.
                int before = worker.Processed;
                double last = 0;
                lock (worker.Gate)
                {
                    for (int j = 0; j < 4; j++)
                    {
                        last = 1000 + (frames.Length + j) * 50;
                        worker.Submit(new byte[W * H], W, H, last, K);
                        if (j == 0) System.Threading.Thread.Sleep(200);  // the worker takes this one and waits on the gate
                    }
                }
                Assert.That(worker.WaitIdle(30000), Is.True);
                Assert.That(worker.Processed - before, Is.EqualTo(2));
                Assert.That(worker.Dropped, Is.EqualTo(2));
                Assert.That(worker.TryTake(out _), Is.True);
                Assert.That(worker.TryTake(out var b), Is.True);
                Assert.That(b.CaptureMonotonicMs, Is.EqualTo(last));
                int recycled = 0;
                while (worker.Rent() != null) recycled++;
                Assert.That(recycled, Is.GreaterThanOrEqualTo(4));
            }
            Assert.Throws<ArgumentNullException>(() => new TrackingWorker<byte[]>(src, null));
        }

        /// <summary>Body rate of the graphics camera (= the device frame for CameraFromDevice(0)), rad/s.</summary>
        private static V3 BodyRate(Func<double, double> yawAt, double pitch, double t)
        {
            const double h = 1e-4;
            var A = Rot(yawAt(t - h), pitch);
            var B = Rot(yawAt(t + h), pitch);
            var D = new double[9];  // Aᵀ B
            for (int r = 0; r < 3; r++)
                for (int c = 0; c < 3; c++)
                    D[r * 3 + c] = A[r] * B[c] + A[3 + r] * B[3 + c] + A[6 + r] * B[6 + c];
            return new V3((D[7] - D[5]) / (4 * h), (D[2] - D[6]) / (4 * h), (D[3] - D[1]) / (4 * h));
        }

        /// <summary>The gyroscope path end to end (plumbing, bias learning); the accuracy gain is measured on the replays.</summary>
        [Test]
        public void GyroscopeAidedTurn() => Turn(null);

        private static Q4 QMul(Q4 a, Q4 b) => new Q4(
            a.W * b.X + a.X * b.W + a.Y * b.Z - a.Z * b.Y,
            a.W * b.Y - a.X * b.Z + a.Y * b.W + a.Z * b.X,
            a.W * b.Z + a.X * b.Y - a.Y * b.X + a.Z * b.W,
            a.W * b.W - a.X * b.X - a.Y * b.Y - a.Z * b.Z);

        /// <summary>An outside reference (as ARCore) in its own world: the map turned 50° about y and moved, then scaled.</summary>
        private static RigidPose ReferenceCamera(V3 cam, double yaw, double pitch, double scale)
        {
            var qw = new Q4(0, Math.Sin(0.5 * 50 * Math.PI / 180), 0, Math.Cos(0.5 * 50 * Math.PI / 180));
            var qc = MarkerPoseSolver.QuatFromMatrix(Rot(yaw, pitch));
            var p = qw.Rotate(cam) + new V3(2.0, -1.3, 0.7);
            return new RigidPose(new V3(p.X * scale, p.Y * scale, p.Z * scale), QMul(qw, qc));
        }

        private static void Turn(ArfrRecorder recorder, ReferenceComparison comparison = null, double referenceScale = 1)
        {
            Assert.That(NativeTracker.SupportsGyro, Is.True);
            using var src = new NativeTrackingSource(MarkerId, Size, W, H) { Recorder = recorder, Comparison = comparison };
            src.EnableImu(NativeTracker.CameraFromDevice(0));
            const double pitch = -1.0;
            Func<double, double> yawAt = t => 0.1 + (t < 2 ? 0 : 0.35 * Math.Sin((t - 2) * 2.5));
            double worst = 0;
            long nextImuUs = 0;
            var batch = new System.Collections.Generic.List<ImuReading>();
            for (int i = 0; i < 90; i++)
            {
                double ts = i * 0.05;
                // 200 Hz gyroscope with a constant bias the tracker learns on its own; stamped on the frame clock.
                batch.Clear();
                for (; nextImuUs <= (long)Math.Round(ts * 1e6); nextImuUs += 5000)
                {
                    var w = BodyRate(yawAt, pitch, nextImuUs * 1e-6);
                    batch.Add(new ImuReading(nextImuUs, new V3(w.X + 0.01, w.Y - 0.01, w.Z + 0.01), new V3(0, 9.81, 0)));
                }
                src.PushImu(batch);
                double tw = Math.Max(0, i - 20) / 70.0;
                var cam = new V3(0.6 * tw, 0.9, 0.55 + 0.05 * Math.Sin(i * 0.2));
                RigidPose? reference = i % 10 == 9 ? (RigidPose?)null : ReferenceCamera(cam, yawAt(ts), pitch, referenceScale);
                src.Step(ts * 1000, Render(cam, yawAt(ts), pitch, i < 30), W, H, K, reference);
                var r = src.Last;
                Assert.That(r.HasPose, Is.True, $"frame {i}: {r.State}");
                worst = Math.Max(worst, (r.MapFromCamera.T - cam).Length);
            }
            TestContext.WriteLine($"gyro turn: worst camera position error {worst * 100:F2} cm");
            Assert.That(worst, Is.LessThan(0.03));
        }

        /// <summary>
        /// Outdoor mode (streets: the marker on the ground) is set when the source is made: it tracks the marker as
        /// indoors, and its recordings say "outdoor":true so tracker_replay replays them in the same mode.
        /// </summary>
        [Test]
        public void OutdoorModeTracksTheMarkerAndMarksItsRecordings()
        {
            Assert.That(NativeTracker.SupportsOutdoor, Is.True);
            foreach (bool outdoor in new[] { false, true })
            {
                var stream = new System.IO.MemoryStream();
                using var src = new NativeTrackingSource(MarkerId, Size, W, H, outdoor) { Recorder = new ArfrRecorder(stream, "street") };
                Assert.That(src.Tracker.Outdoor, Is.EqualTo(outdoor));
                for (int i = 0; i < 10; i++)
                {
                    var cam = new V3(0.02 * i, 0.9, 0.55);
                    src.Step(1000 + i * 50, Render(cam, 0.1, -1.0, true), W, H, K);
                    Assert.That(src.Last.HasPose, Is.True, $"outdoor {outdoor}, frame {i}");
                    Assert.That((src.Last.MapFromCamera.T - cam).Length, Is.LessThan(0.03), $"outdoor {outdoor}, frame {i}");
                }
                var b = stream.ToArray();
                string head = System.Text.Encoding.UTF8.GetString(b, 10, BitConverter.ToInt32(b, 6));
                using var doc = System.Text.Json.JsonDocument.Parse(head);
                bool has = doc.RootElement.TryGetProperty("outdoor", out var o);
                Assert.That(has, Is.EqualTo(outdoor), head);
                if (has) Assert.That(o.GetBoolean(), Is.True);
            }
        }

        /// <summary>
        /// A device recording (frames, markers, IMU, answers) read back and pushed through a fresh tracker gives the very
        /// same poses: the file holds everything the tracker got. The file is kept for core/tools/tracker_replay
        /// (printed path) and removed otherwise.
        /// </summary>
        [Test]
        public void RecordingReplaysToTheSamePoses()
        {
            string path = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "armap-test-turn.arfr");
            using (var rec = new ArfrRecorder(System.IO.File.Create(path), "unit turn"))
            {
                Turn(rec);
                Assert.That(rec.Frames, Is.EqualTo(90));
                Assert.That(rec.Full, Is.False);
            }
            TestContext.WriteLine("recording: " + path);
            var b = System.IO.File.ReadAllBytes(path);
            Assert.That(System.Text.Encoding.ASCII.GetString(b, 0, 6), Is.EqualTo("ARFR2\n"));
            int jl = BitConverter.ToInt32(b, 6);
            string head = System.Text.Encoding.UTF8.GetString(b, 10, jl);
            using var doc = System.Text.Json.JsonDocument.Parse(head);
            var h = doc.RootElement;
            Assert.That(h.GetProperty("scenario").GetString(), Is.EqualTo("unitturn"));
            Assert.That(h.GetProperty("groundTruth").GetBoolean(), Is.False);
            Assert.That(h.GetProperty("frames").GetInt32(), Is.EqualTo(90));
            Assert.That(h.GetProperty("width").GetInt32(), Is.EqualTo(W));
            var cfd = h.GetProperty("imu").GetProperty("cameraFromDevice").EnumerateArray().Select(x => x.GetDouble()).ToArray();
            var k = h.GetProperty("K");
            var kk = new CameraIntrinsics(k.GetProperty("fx").GetDouble(), k.GetProperty("fy").GetDouble(), k.GetProperty("cx").GetDouble(), k.GetProperty("cy").GetDouble(), W, H);

            using var t = new NativeTracker(h.GetProperty("markerId").GetInt32(), h.GetProperty("markerSizeM").GetDouble(), W, H);
            t.EnableImu(cfd, (long)Math.Round(h.GetProperty("imu").GetProperty("offsetMs").GetDouble() * 1000));
            int pos = 10 + jl, imuTotal = 0;
            double D() { double v = BitConverter.ToDouble(b, pos); pos += 8; return v; }
            for (int f = 0; f < 90; f++)
            {
                long us = (long)Math.Round(D() * 1000);
                for (int i = 0; i < 12; i++) Assert.That(D(), Is.EqualTo(0.0), "no ground truth");
                bool ran = b[pos++] == 1;
                int nm = BitConverter.ToInt32(b, pos); pos += 4;
                var markers = new System.Collections.Generic.List<ArucoMarker>();
                for (int m = 0; m < nm; m++)
                {
                    int id = BitConverter.ToInt32(b, pos); pos += 4;
                    var c = new Px[4];
                    for (int q = 0; q < 4; q++) { double x = D(); c[q] = new Px(x, D()); }
                    markers.Add(new ArucoMarker(id, c, 0));
                }
                int ni = BitConverter.ToInt32(b, pos); pos += 4;
                var imu = new System.Collections.Generic.List<ImuReading>();
                for (int i = 0; i < ni; i++)
                {
                    long ius = (long)Math.Round(D() * 1000);
                    var g = new V3(D(), D(), D());
                    imu.Add(new ImuReading(ius, g, new V3(D(), D(), D())));
                }
                imuTotal += ni;
                t.PushImu(imu);
                var grey = new byte[W * H];
                Array.Copy(b, pos, grey, 0, grey.Length);
                pos += grey.Length;
                bool posed = b[pos++] == 1;
                int state = b[pos++];
                var rec = new double[12];
                for (int i = 0; i < 12; i++) rec[i] = D();
                var r = t.Push(us, grey, W, H, W, kk, ran ? markers : null);
                Assert.That(r.HasPose, Is.EqualTo(posed), $"frame {f}");
                Assert.That((int)r.State, Is.EqualTo(state), $"frame {f}");
                Assert.That(ArfrRecorder.CamFromMapCv(r.MapFromCamera), Is.EqualTo(rec), $"frame {f}: same pose");
            }
            Assert.That(pos, Is.EqualTo(b.Length), "nothing after the last frame");
            Assert.That(imuTotal, Is.GreaterThan(800), "the IMU stream is in the file");
            if (Environment.GetEnvironmentVariable("AR_MAP_KEEP_RECORDING") == null) System.IO.File.Delete(path);
        }

        /// <summary>
        /// With an outside reference (ARCore's camera in ARCore's own world) the recording says so in its header and
        /// carries the reference camera in the ground-truth slot (zero rotation where there is none), and the live
        /// comparison finds the tracker within its error of the reference and its scale right; a reference whose
        /// metres are 10 % short shows as scale 1/0.9.
        /// </summary>
        [Test]
        public void ComparesWithAnOutsideReferenceAndRecordsIt()
        {
            string path = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "armap-test-turn-arcore.arfr");
            var cmp = new ReferenceComparison();
            using (var rec = new ArfrRecorder(System.IO.File.Create(path), "unit turn") { GroundTruthSource = "synthetic arcore" })
            {
                Turn(rec, cmp);
                Assert.Throws<InvalidOperationException>(() => rec.GroundTruthSource = "late");
            }
            Assert.That(cmp.HasFit, Is.True);
            TestContext.WriteLine($"vs reference: rms {cmp.RmsM * 100:F2} cm, last {cmp.LastErrorM * 100:F2} cm, scale {cmp.Scale:F4}, pairs {cmp.Pairs}");
            Assert.That(cmp.Pairs, Is.EqualTo(81));
            Assert.That(cmp.RmsM, Is.LessThan(0.02));
            Assert.That(cmp.Scale, Is.EqualTo(1).Within(0.03));
            // The fitted world → map turn is the inverse of the one the reference was put in.
            var back = cmp.MapFromWorld.Q.Rotate(new V3(Math.Sin(50 * Math.PI / 180), 0, Math.Cos(50 * Math.PI / 180)));
            Assert.That(back.Z, Is.EqualTo(1).Within(0.01));

            var b = System.IO.File.ReadAllBytes(path);
            int jl = BitConverter.ToInt32(b, 6);
            using var doc = System.Text.Json.JsonDocument.Parse(System.Text.Encoding.UTF8.GetString(b, 10, jl));
            var h = doc.RootElement;
            Assert.That(h.GetProperty("groundTruth").GetBoolean(), Is.True);
            Assert.That(h.GetProperty("gtFrame").GetString(), Is.EqualTo("world"));
            Assert.That(h.GetProperty("groundTruthSource").GetString(), Is.EqualTo("syntheticarcore"));
            // Frame 0: the reference camera (CV cam_from_world) in the ground-truth slot.
            var gt = new double[12];
            for (int i = 0; i < 12; i++) gt[i] = BitConverter.ToDouble(b, 10 + jl + 8 + 8 * i);
            var expected = ArfrRecorder.CamFromMapCv(ReferenceCamera(new V3(0, 0.9, 0.55), 0.1, -1.0, 1));
            for (int i = 0; i < 12; i++) Assert.That(gt[i], Is.EqualTo(expected[i]).Within(1e-12));
            if (Environment.GetEnvironmentVariable("AR_MAP_KEEP_RECORDING") == null) System.IO.File.Delete(path);

            var shortMetres = new ReferenceComparison();
            Turn(null, shortMetres, 0.9);
            Assert.That(shortMetres.Scale, Is.EqualTo(1 / 0.9).Within(0.03));
        }

        [Test]
        public void ReferenceFitRecoversAKnownTransform()
        {
            var rnd = new Random(7);
            var q = new Q4(0.2, -0.5, 0.3, 0.75);
            double qn = q.Norm;
            q = new Q4(q.X / qn, q.Y / qn, q.Z / qn, q.W / qn);
            var T = new RigidPose(new V3(0.4, -2, 1.1), q);
            var cmp = new ReferenceComparison();
            Assert.That(cmp.Refit(), Is.False, "nothing yet");
            for (int i = 0; i < 3; i++) cmp.Add(new V3(0, 0, 0), new V3(0.001 * i, 0, 0));
            Assert.That(cmp.Refit(), Is.False, "the reference has not moved");
            cmp.Clear();
            cmp.MaxPairs = 100;
            for (int i = 0; i < 250; i++)
            {
                var w = new V3(rnd.NextDouble() * 4 - 2, rnd.NextDouble(), rnd.NextDouble() * 4 - 2);
                var m = T.Apply(w);
                cmp.Add(new V3(m.X * 1.05, m.Y * 1.05, m.Z * 1.05), w);  // tracker 5 % large about the map origin
            }
            Assert.That(cmp.Pairs, Is.LessThanOrEqualTo(100));
            Assert.That(cmp.Refit(), Is.True);
            Assert.That(cmp.Scale, Is.EqualTo(1.05).Within(1e-9));
            var exact = new ReferenceComparison();
            for (int i = 0; i < 20; i++)
            {
                var w = new V3(Math.Sin(i), 0.1 * i, Math.Cos(2 * i));
                exact.Add(T.Apply(w), w);
            }
            Assert.That(exact.Refit(), Is.True);
            Assert.That(exact.RmsM, Is.LessThan(1e-9));
            Assert.That(exact.Scale, Is.EqualTo(1).Within(1e-9));
            Assert.That((exact.MapFromWorld.T - T.T).Length, Is.LessThan(1e-9));
            Assert.That(Math.Abs(exact.MapFromWorld.Q.X * q.X + exact.MapFromWorld.Q.Y * q.Y + exact.MapFromWorld.Q.Z * q.Z + exact.MapFromWorld.Q.W * q.W), Is.EqualTo(1).Within(1e-9));
        }

        [Test]
        public void RecorderNeedsASeekableStreamAndStopsAtTheLimit()
        {
            Assert.Throws<ArgumentException>(() => new ArfrRecorder(new NonSeekable()));
            using var ms = new System.IO.MemoryStream();
            using (var rec = new ArfrRecorder(ms, "small", maxBytes: 200_000))
            {
                using var src = new NativeTrackingSource(MarkerId, Size, W, H) { Recorder = rec };
                for (int i = 0; i < 5; i++) src.Step(i * 50, Render(new V3(0, 0.9, 0.55), 0.1, -1.0, true), W, H, K);
                Assert.That(rec.Frames, Is.EqualTo(2), "two 77 KB frames fit under 200 KB");
                Assert.That(rec.Full, Is.True);
            }
        }

        private sealed class NonSeekable : System.IO.MemoryStream { public override bool CanSeek => false; }

        [Test]
        public void ImuInputIsChecked()
        {
            using var src = new NativeTrackingSource(MarkerId, Size, W, H);
            var one = new[] { new ImuReading(100, new V3(0, 0, 0), new V3(0, 9.81, 0)) };
            Assert.Throws<ArgumentException>(() => src.PushImu(one), "before EnableImu");
            var reflection = NativeTracker.CameraFromDevice(0);
            reflection[8] = 1;
            Assert.Throws<ArgumentException>(() => src.EnableImu(reflection), "improper rotation");
            Assert.Throws<ArgumentException>(() => src.EnableImu(NativeTracker.CameraFromDevice(0), 2_000_000), "offset beyond 1 s");
            src.EnableImu(NativeTracker.CameraFromDevice(90));
            Assert.That(src.Tracker.ImuEnabled, Is.True);
            src.PushImu(one);
            Assert.Throws<ArgumentException>(() => src.PushImu(one), "repeated timestamp");
            Assert.Throws<ArgumentException>(() => src.PushImu(new[] { new ImuReading(200, new V3(double.NaN, 0, 0), new V3(0, 0, 0)) }), "NaN");
            // More than one native batch.
            var many = new ImuReading[600];
            for (int i = 0; i < many.Length; i++) many[i] = new ImuReading(1000 + i * 1000, new V3(0, 0, 0.1), new V3(0, 9.81, 0));
            src.PushImu(many);
            var r90 = NativeTracker.CameraFromDevice(90);
            Assert.That(r90, Is.EqualTo(new double[] { 0, -1, 0, -1, 0, 0, 0, 0, -1 }));
        }

        /// <summary>
        /// IMU readings for the recording only (e.g. a phone with ARCore whose sensor axes are still unknown): the file
        /// carries them and the header's IMU block, the tracker never gets them.
        /// </summary>
        [Test]
        public void RecordsImuWithoutGivingItToTheTracker()
        {
            using var ms = new System.IO.MemoryStream();
            int[] imuPerFrame = new int[2];
            using (var rec = new ArfrRecorder(ms, "imu only"))
            {
                using var src = new NativeTrackingSource(MarkerId, Size, W, H) { Recorder = rec };
                Assert.Throws<ArgumentException>(() => src.RecordImuOnly(new double[4]));
                src.RecordImuOnly(NativeTracker.CameraFromDevice(0), 1500);
                src.RecordImu(new[] { new ImuReading(10_000, new V3(0.1, 0, 0), new V3(0, 9.81, 0)), new ImuReading(30_000, new V3(0.2, 0, 0), new V3(0, 9.8, 0.1)) });
                src.Step(40, Render(new V3(0, 0.9, 0.55), 0.1, -1.0, true), W, H, K);
                src.Step(90, Render(new V3(0, 0.9, 0.55), 0.1, -1.0, true), W, H, K);
                Assert.That(src.Tracker.ImuEnabled, Is.False, "recorded only");
                Assert.That(rec.Frames, Is.EqualTo(2));
            }
            var b = ms.ToArray();
            int jl = BitConverter.ToInt32(b, 6);
            using var doc = System.Text.Json.JsonDocument.Parse(System.Text.Encoding.UTF8.GetString(b, 10, jl));
            var imu = doc.RootElement.GetProperty("imu");
            Assert.That(imu.GetProperty("offsetMs").GetDouble(), Is.EqualTo(1.5));
            Assert.That(imu.GetProperty("cameraFromDevice").GetArrayLength(), Is.EqualTo(9));
            int pos = 10 + jl;
            for (int f = 0; f < 2; f++)
            {
                pos += 8 + 96 + 1;
                int nm = BitConverter.ToInt32(b, pos);
                pos += 4 + nm * 68;
                imuPerFrame[f] = BitConverter.ToInt32(b, pos);
                pos += 4;
                if (f == 0)
                {
                    Assert.That(BitConverter.ToDouble(b, pos), Is.EqualTo(10.0), "IMU time, ms");
                    Assert.That(BitConverter.ToDouble(b, pos + 8), Is.EqualTo(0.1), "gyro x");
                    Assert.That(BitConverter.ToDouble(b, pos + 8 * 5), Is.EqualTo(9.81), "accel y");
                }
                pos += imuPerFrame[f] * 56 + W * H + 2 + 96;
            }
            Assert.That(imuPerFrame, Is.EqualTo(new[] { 2, 0 }));
            Assert.That(pos, Is.EqualTo(b.Length));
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
