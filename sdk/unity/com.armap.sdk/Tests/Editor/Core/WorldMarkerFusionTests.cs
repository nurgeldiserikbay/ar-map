using System;
using System.Collections.Generic;
using ArMap.Sdk;
using NUnit.Framework;

namespace ArMap.Sdk.Tests
{
    /// <summary>Platform world tracking + printed markers → MarkerSpatialSession (STANDARD).</summary>
    public class WorldMarkerFusionTests
    {
        private static readonly double S = Math.Sqrt(0.5);
        /// <summary>An image on a wall facing the user: image +y (normal) → Unity −z, +z (top) → +y, +x stays right.</summary>
        private static readonly Q4 WallFacing = new Q4(-S, 0, 0, S);

        private static ImageObservation Img(string name, double x, double y, double z, bool tracked = true, Q4? rot = null) =>
            new ImageObservation(name, new V3(x, y, z), rot ?? WallFacing, tracked);

        private static void Near(V3 a, V3 b, double tol = 1e-9) => Assert.That((a - b).Length, Is.LessThanOrEqualTo(tol), $"{a} vs {b}");

        [Test]
        public void OneMarkerPutsTheRoomWhereItIsBound()
        {
            var b = new MarkerBindings().Bind("aruco-0", new V3(0, 1.5, 0));
            var f = new WorldMarkerFusion(b).Fix(new[] { Img("aruco-0", 1, 1.5, 3) });
            Assert.That(f.Kind, Is.EqualTo(FixKind.Ok));
            Assert.That(f.Consistency, Is.EqualTo(Consistency.Unverified));
            // Marker at Unity (1, 1.5, 3) = ar-map session (1, 1.5, −3); it sits 1.5 m up in the room → room origin at (1, 0, −3).
            Near(f.SessionFromRoom.T, new V3(1, 0, -3));
            Assert.That(Q4.AngleBetween(f.SessionFromRoom.Q, Q4.Identity), Is.LessThan(1e-9));
        }

        [Test]
        public void IgnoresUnboundAndStaleImages()
        {
            var fusion = new WorldMarkerFusion(new MarkerBindings().Bind("aruco-0", new V3(0, 0, 0)));
            Assert.That(fusion.Fix(new[] { Img("poster", 0, 1, 2) }).Kind, Is.EqualTo(FixKind.None));
            Assert.That(fusion.Fix(new[] { Img("aruco-0", 0, 1, 2, tracked: false) }).Kind, Is.EqualTo(FixKind.None));
            Assert.That(fusion.Fix(null).Kind, Is.EqualTo(FixKind.None));
        }

        [Test]
        public void TwoMarkersAgreeOrConflict()
        {
            // Two markers 2 m apart on the same wall.
            var b = new MarkerBindings().Bind("a", new V3(0, 1.5, 0)).Bind("b", new V3(2, 1.5, 0));
            var fusion = new WorldMarkerFusion(b);
            var ok = fusion.Fix(new[] { Img("b", 3.01, 1.5, 3), Img("a", 1, 1.5, 3) });
            Assert.That(ok.Kind, Is.EqualTo(FixKind.Ok));
            Assert.That(ok.Consistency, Is.EqualTo(Consistency.Consistent));
            Near(ok.SessionFromRoom.T, new V3(1, 0, -3)); // first by name: "a"
            var moved = fusion.Fix(new[] { Img("a", 1, 1.5, 3), Img("b", 3.4, 1.5, 3) });
            Assert.That(moved.Kind, Is.EqualTo(FixKind.Conflict));
        }

        [Test]
        public void YawOfTheBindingTurnsTheRoom()
        {
            // The marker is on the room's +X wall, facing −X (its right edge points along room −Z): yaw +90°.
            var b = new MarkerBindings().Bind("m", new V3(3, 1.5, 0), 90);
            var f = new WorldMarkerFusion(b).Fix(new[] { Img("m", 0, 1.5, 2) });
            // Session_from_room rotation = session_from_marker (yaw 0) · room_from_marker⁻¹ (yaw −90°): room +X → session +Z.
            var roomX = f.SessionFromRoom.Q.Rotate(new V3(1, 0, 0));
            Near(roomX, new V3(0, 0, 1), 1e-9);
            // The marker's room position maps back onto the observed marker.
            Near(f.SessionFromRoom.Apply(new V3(3, 1.5, 0)), new V3(0, 1.5, -2), 1e-9);
        }

        [Test]
        public void DrivesTheStandardSession()
        {
            var fusion = new WorldMarkerFusion(new MarkerBindings().Bind("m", new V3(0, 1.5, 0)));
            var s = new MarkerSpatialSession("room", "1", true, 300, "s");
            var poses = new List<PoseEstimate>();
            s.SubscribePose(poses.Add);
            void Step(double t, WorldTracking w, params ImageObservation[] imgs) { s.Push(fusion.Sample(t, w, imgs)); s.Pump(); }

            Step(1, WorldTracking.Tracking);
            Assert.That(poses, Is.Empty, "no marker yet");
            Step(2, WorldTracking.Tracking, Img("m", 1, 1.5, 3));
            Assert.That(poses.Count, Is.EqualTo(1));
            Assert.That(poses[0].Tracking, Is.EqualTo(TrackingState.Tracking));
            Near(poses[0].Pose.Transform.T, new V3(1, 0, -3));
            Step(3, WorldTracking.Tracking); // marker out of view: the world keeps the room
            Assert.That(poses.Count, Is.EqualTo(2));
            Assert.That(poses[1].Tracking, Is.EqualTo(TrackingState.Tracking));
            Step(4, WorldTracking.Limited);
            Assert.That(poses[2].Tracking, Is.EqualTo(TrackingState.Limited));
            var epoch = poses[2].SessionEpoch;
            Step(5, WorldTracking.Lost);
            Assert.That(s.State, Is.EqualTo(TrackingState.Lost));
            Step(6, WorldTracking.Tracking, Img("m", 0, 1.5, 2));
            Assert.That(poses[poses.Count - 1].SessionEpoch, Is.Not.EqualTo(epoch), "a new epoch after loss");
        }
    }
}
