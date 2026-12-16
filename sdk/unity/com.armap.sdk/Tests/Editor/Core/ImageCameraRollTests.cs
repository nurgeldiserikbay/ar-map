using System;
using System.Linq;
using ArMap.Sdk;
using NUnit.Framework;

namespace ArMap.Sdk.Tests
{
    /// <summary>ARCore CPU image vs screen camera roll, found from a marker on the floor (exact synthetic projections).</summary>
    public class ImageCameraRollTests
    {
        private static readonly CameraIntrinsics K = new CameraIntrinsics(480, 480, 320, 240, 640, 480);
        private const double Size = 0.15;
        private static readonly Q4 XrFromCv = new Q4(1, 0, 0, 0);

        private static Q4 Axis(double ax, double ay, double az, double deg)
        {
            double h = deg * Math.PI / 360, s = Math.Sin(h);
            return new Q4(ax * s, ay * s, az * s, Math.Cos(h));
        }

        private static Q4 Mul(Q4 a, Q4 b) => Poses.Compose(new RigidPose(new V3(0, 0, 0), a), new RigidPose(new V3(0, 0, 0), b)).Q;

        /// <summary>Floor marker at the room origin: +X = room +X, normal up, +Y up the page = room −Z (the map frame of AR Map).</summary>
        private static readonly RigidPose Floor = new RigidPose(new V3(0, 0, 0), Axis(1, 0, 0, -90));

        /// <summary>Screen camera at pos, turned by yaw then pitched down.</summary>
        private static RigidPose Screen(V3 pos, double yawDeg, double pitchDownDeg) => new RigidPose(pos, Mul(Axis(0, 1, 0, yawDeg), Axis(1, 0, 0, -pitchDownDeg)));

        private static RigidPose CvFromMarker(RigidPose imageCam)
        {
            var camFromMarker = Poses.Compose(Poses.Invert(imageCam), Floor);
            return Poses.Compose(new RigidPose(new V3(0, 0, 0), XrFromCv), camFromMarker);
        }

        private static ArucoMarker See(RigidPose imageCam)
        {
            var inv = Poses.Invert(imageCam);
            var c = MarkerPoseSolver.MarkerCorners(Size).Select(p =>
            {
                var cam = inv.Apply(Floor.Apply(p));
                return MarkerPoseSolver.ProjectCv(K, new V3(cam.X, -cam.Y, -cam.Z));
            }).ToArray();
            return new ArucoMarker(0, c, 0);
        }

        [Test]
        public void PortraitBackCameraExpectsMinus90()
        {
            Assert.That(ImageCameraRoll.ExpectedRollDeg(0), Is.EqualTo(270));
            Assert.That(ImageCameraRoll.ExpectedRollDeg(90), Is.EqualTo(0));
            Assert.That(ImageCameraRoll.ExpectedRollDeg(180), Is.EqualTo(90));
            Assert.That(ImageCameraRoll.ExpectedRollDeg(270), Is.EqualTo(180));
            Assert.That(ImageCameraRoll.Normalize(-450), Is.EqualTo(270));
        }

        [Test]
        public void FloorMarkerConfirmsTheExpectedRoll()
        {
            var roll = new ImageCameraRoll(270);
            for (int i = 0; i < 5; i++)
            {
                var s = Screen(new V3(0.2 + 0.05 * i, 1.2, 0.9), 10 + 3 * i, 50);
                Assert.That(roll.Observe(s, CvFromMarker(ImageCameraRoll.ImageCamera(s, 270))), Is.True);
            }
            Assert.That(roll.Locked, Is.True);
            Assert.That(roll.Corrected, Is.False);
            Assert.That(roll.RollDeg, Is.EqualTo(270));
        }

        [TestCase(0)]
        [TestCase(90)]
        [TestCase(180)]
        public void FloorMarkerReplacesAWrongExpectation(int truth)
        {
            var roll = new ImageCameraRoll(270);
            for (int i = 0; i < 5; i++)
            {
                var s = Screen(new V3(-0.3, 1.4, 1.0 + 0.1 * i), -20, 40 + 4 * i);
                roll.Observe(s, CvFromMarker(ImageCameraRoll.ImageCamera(s, truth)));
            }
            Assert.That(roll.Locked, Is.True);
            Assert.That(roll.Corrected, Is.True);
            Assert.That(roll.RollDeg, Is.EqualTo(truth));
            roll.Expect(0);
            Assert.That(roll.RollDeg, Is.EqualTo(truth), "a locked roll ignores the screen");
        }

        [Test]
        public void CameraLookingStraightDownCannotTellAndIsSkipped()
        {
            var roll = new ImageCameraRoll(270);
            var s = Screen(new V3(0, 1.0, 0.05), 0, 88);
            for (int i = 0; i < 10; i++) Assert.That(roll.Observe(s, CvFromMarker(ImageCameraRoll.ImageCamera(s, 90))), Is.False);
            Assert.That(roll.Locked, Is.False);
            Assert.That(roll.RollDeg, Is.EqualTo(270));
        }

        [Test]
        public void ImageCameraPoseGivesTheMapFrameAtTheMarker()
        {
            var b = new MarkerBindings().Bind("0", new V3(0, 0, 0));
            var f = new CameraMarkerFusion(b, Size);
            var s = Screen(new V3(0.4, 1.3, 1.1), 15, 45);
            var image = ImageCameraRoll.ImageCamera(s, 270);
            var seen = new[] { See(image) };
            var fix = f.Fix(seen, K, image);
            Assert.That(fix.Kind, Is.EqualTo(FixKind.Ok));
            Assert.That(fix.SessionFromRoom.T.Length, Is.LessThan(1e-6));
            Assert.That(Q4.AngleBetween(fix.SessionFromRoom.Q, Q4.Identity), Is.LessThan(1e-6));
            // The screen camera's pose (roll not applied) puts the room 90° off: the bug this class prevents.
            var wrong = f.Fix(seen, K, s);
            Assert.That(wrong.Kind == FixKind.None || Q4.AngleBetween(wrong.SessionFromRoom.Q, Q4.Identity) > 0.5, Is.True);
        }
    }
}
