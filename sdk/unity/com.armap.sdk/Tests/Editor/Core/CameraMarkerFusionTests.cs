using System;
using System.Collections.Generic;
using System.Linq;
using ArMap.Sdk;
using NUnit.Framework;

namespace ArMap.Sdk.Tests
{
    /// <summary>Plain camera + ArUco → room pose (LIGHT), on exact synthetic projections.</summary>
    public class CameraMarkerFusionTests
    {
        private static readonly CameraIntrinsics K = new CameraIntrinsics(500, 500, 320, 240, 640, 480);
        private const double Size = 0.15;

        private static Q4 Axis(double ax, double ay, double az, double deg)
        {
            double h = deg * Math.PI / 360, s = Math.Sin(h);
            return new Q4(ax * s, ay * s, az * s, Math.Cos(h));
        }

        /// <summary>Detector-order corners of a marker placed at roomFromMarker, seen by a camera at camPos (room) with orientation camQ (room ← camera).</summary>
        private static ArucoMarker See(int id, RigidPose roomFromMarker, V3 camPos, Q4 camQ)
        {
            var inv = new Q4(-camQ.X, -camQ.Y, -camQ.Z, camQ.W);
            var c = MarkerPoseSolver.MarkerCorners(Size).Select(p =>
            {
                var cam = inv.Rotate(roomFromMarker.Apply(p) - camPos);
                return MarkerPoseSolver.ProjectCv(K, new V3(cam.X, -cam.Y, -cam.Z));
            }).ToArray();
            return new ArucoMarker(id, c, 0);
        }

        private static Q4 Mul(Q4 a, Q4 b) => new Q4(
            a.W * b.X + a.X * b.W + a.Y * b.Z - a.Z * b.Y,
            a.W * b.Y - a.X * b.Z + a.Y * b.W + a.Z * b.X,
            a.W * b.Z + a.X * b.Y - a.Y * b.X + a.Z * b.W,
            a.W * b.W - a.X * b.X - a.Y * b.Y - a.Z * b.Z);

        private static RigidPose Wall(double x, double y, double z, double yawDeg = 0) => new RigidPose(new V3(x, y, z), Axis(0, 1, 0, yawDeg));

        [Test]
        public void CameraFacingTheWallFindsWhereItStands()
        {
            var b = new MarkerBindings().Bind("7", new V3(0, 1.5, 0));
            var f = new CameraMarkerFusion(b, Size);
            var cam = new V3(0.3, 1.4, 1.2);
            var fix = f.Fix(new[] { See(7, Wall(0, 1.5, 0), cam, Q4.Identity) }, K, new RigidPose(new V3(0, 0, 0), Q4.Identity));
            Assert.That(fix.Kind, Is.EqualTo(FixKind.Ok));
            Assert.That(fix.Consistency, Is.EqualTo(Consistency.Unverified));
            Assert.That((fix.SessionFromRoom.T - new V3(-0.3, -1.4, -1.2)).Length, Is.LessThan(1e-9));
            Assert.That(Q4.AngleBetween(fix.SessionFromRoom.Q, Q4.Identity), Is.LessThan(1e-6));
        }

        [Test]
        public void TurnedAndTiltedCameraWithGyroGivesTheSameRoom()
        {
            var b = new MarkerBindings().Bind("7", new V3(0, 1.5, 0)).Bind("9", new V3(0.8, 1.2, 0.5), -90);
            var f = new CameraMarkerFusion(b, Size);
            var cam = new V3(0.4, 1.3, 1.1);
            var q = Mul(Axis(0, 1, 0, -25), Axis(1, 0, 0, 12)); // yaw then pitch up
            var seen = new[] { See(9, Wall(0.8, 1.2, 0.5, -90), cam, q), See(7, Wall(0, 1.5, 0), cam, q) };
            var fix = f.Fix(seen, K, new RigidPose(new V3(0, 0, 0), q));
            Assert.That(fix.Kind, Is.EqualTo(FixKind.Ok));
            Assert.That(fix.Consistency, Is.EqualTo(Consistency.Consistent));
            Assert.That((fix.SessionFromRoom.T - new V3(-0.4, -1.3, -1.1)).Length, Is.LessThan(1e-9));
        }

        [Test]
        public void MovedMarkerConflictsAndUnboundOrBadOnesAreSkipped()
        {
            var b = new MarkerBindings().Bind("7", new V3(0, 1.5, 0)).Bind("9", new V3(0.5, 1.5, 0));
            var f = new CameraMarkerFusion(b, Size);
            var cam = new V3(0.2, 1.4, 1.0);
            // Marker 9 actually hangs 20 cm further right than bound.
            var moved = new[] { See(7, Wall(0, 1.5, 0), cam, Q4.Identity), See(9, Wall(0.7, 1.5, 0), cam, Q4.Identity) };
            Assert.That(f.Fix(moved, K, new RigidPose(new V3(0, 0, 0), Q4.Identity)).Kind, Is.EqualTo(FixKind.Conflict));
            // Unbound id → nothing.
            Assert.That(f.Fix(new[] { See(3, Wall(0, 1.5, 0), cam, Q4.Identity) }, K, new RigidPose(new V3(0, 0, 0), Q4.Identity)).Kind, Is.EqualTo(FixKind.None));
            // Corners that no square fits (one dragged 30 px) → skipped.
            var bad = See(7, Wall(0, 1.5, 0), cam, Q4.Identity);
            bad.Corners[2] = new Px(bad.Corners[2].X + 30, bad.Corners[2].Y + 25);
            Assert.That(f.Fix(new[] { bad }, K, new RigidPose(new V3(0, 0, 0), Q4.Identity)).Kind, Is.EqualTo(FixKind.None));
        }

        [Test]
        public void DetectorToSessionOnARenderedFrame()
        {
            // Render marker 11 frontal into a grey image, detect it, and drive a LIGHT session.
            const int W = 320, H = 240;
            var k = new CameraIntrinsics(300, 300, 160, 120, W, H);
            var grey = new byte[W * H];
            var grid = ArucoDetector.Grid(11);
            double z = 0.6, h = Size / 2, module = Size / 8;
            for (int v = 0; v < H; v++)
                for (int u = 0; u < W; u++)
                {
                    double x = (u + 0.5 - k.Cx) / k.Fx * z, y = -(v + 0.5 - k.Cy) / k.Fy * z; // marker plane at distance z, facing the camera
                    byte g = 150;
                    if (Math.Abs(x) <= h && Math.Abs(y) <= h)
                        g = grid[Math.Min(7, (int)Math.Floor((h - y) / module)), Math.Min(7, (int)Math.Floor((x + h) / module))] == 1 ? (byte)230 : (byte)25;
                    else if (Math.Abs(x) <= h + 3 * module && Math.Abs(y) <= h + 3 * module) g = 230;
                    grey[v * W + u] = g;
                }
            var found = new ArucoDetector().DetectGray(W, H, grey);
            Assert.That(found.Select(m => m.Id), Is.EqualTo(new[] { 11 }));
            var fusion = new CameraMarkerFusion(new MarkerBindings().Bind("11", new V3(0, 1.5, 0)), Size);
            var s = new MarkerSpatialSession("room", "1", worldTracking: false);
            s.Push(fusion.Sample(10, found, k, new RigidPose(new V3(0, 0, 0), Q4.Identity)));
            s.Pump();
            Assert.That(s.State, Is.EqualTo(TrackingState.Tracking));
            var p = fusion.Fix(found, k, new RigidPose(new V3(0, 0, 0), Q4.Identity)).SessionFromRoom;
            // The camera stands 0.6 m in front of the marker, at its height (pixel corners: within ~1 cm).
            Assert.That((p.T - new V3(0, -1.5, -0.6)).Length, Is.LessThan(0.015));
        }
    }
}
