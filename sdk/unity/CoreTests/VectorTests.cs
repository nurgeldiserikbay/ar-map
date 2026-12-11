using System;
using System.IO;
using System.Linq;
using System.Text.Json;
using ArMap.Sdk;
using NUnit.Framework;

namespace ArMap.Sdk.Tests
{
    public class VectorTests
    {
        private static readonly string Root = FindRoot();
        private static string FindRoot()
        {
            var d = new DirectoryInfo(TestContext.CurrentContext.TestDirectory);
            while (d != null && !File.Exists(Path.Combine(d.FullName, "tests", "contracts", "frame-vectors.json"))) d = d.Parent;
            return d?.FullName ?? throw new FileNotFoundException("repository root with tests/contracts/frame-vectors.json");
        }
        private static JsonElement Load(params string[] rel) => JsonDocument.Parse(File.ReadAllText(Path.Combine(new[] { Root }.Concat(rel).ToArray()))).RootElement;
        private static JsonElement Interop => Load("sdk", "vectors", "engine-frames-v1.json");

        private static double[] Arr(JsonElement e) => e.EnumerateArray().Select(x => x.GetDouble()).ToArray();
        private static V3 Vec(JsonElement e) { var a = Arr(e); return new V3(a[0], a[1], a[2]); }
        private static Q4 Quat(JsonElement e) { var a = Arr(e); return new Q4(a[0], a[1], a[2], a[3]); }
        private static RigidPose Pose(JsonElement e) => new RigidPose(Vec(e.GetProperty("t")), Quat(e.GetProperty("q")));
        private static void Near(V3 a, V3 b, double tol = 1e-9)
        {
            Assert.That(Math.Abs(a.X - b.X), Is.LessThanOrEqualTo(tol), $"{a} vs {b}");
            Assert.That(Math.Abs(a.Y - b.Y), Is.LessThanOrEqualTo(tol), $"{a} vs {b}");
            Assert.That(Math.Abs(a.Z - b.Z), Is.LessThanOrEqualTo(tol), $"{a} vs {b}");
        }
        private static void YawNear(double rad, double deg) => Assert.That(Math.Abs(Angles.Normalize(rad - deg * Math.PI / 180)), Is.LessThan(1e-9));

        [Test]
        public void FrameVectors_UnityRows()
        {
            foreach (var v in Load("tests", "contracts", "frame-vectors.json").GetProperty("vectors").EnumerateArray())
            {
                var id = v.GetProperty("id").GetString();
                if (id == "local-to-unity") Near(EngineFrames.ToUnity(Vec(v.GetProperty("input"))), Vec(v.GetProperty("expected")));
                if (id == "yaw90-to-unity") Assert.That(Q4.AngleBetween(EngineFrames.ToUnity(Quat(v.GetProperty("q"))), Quat(v.GetProperty("expected"))), Is.LessThan(1e-7));
            }
        }

        [Test]
        public void PointThroughPose()
        {
            foreach (var v in Interop.GetProperty("pointThroughPose").EnumerateArray())
            {
                var rh = Pose(v.GetProperty("rh"));
                var p = Vec(v.GetProperty("pointRh"));
                Near(EngineFrames.ToUnity(rh.Apply(p)), Vec(v.GetProperty("sessionEngine")));
                Near(EngineFrames.ToUnity(rh).Apply(EngineFrames.ToUnity(p)), Vec(v.GetProperty("sessionEngine")));
            }
        }

        [Test]
        public void PoseToEngine()
        {
            foreach (var v in Interop.GetProperty("poseToEngine").EnumerateArray())
            {
                var e = EngineFrames.ToUnity(Pose(v.GetProperty("rh")));
                var want = Pose(v.GetProperty("engine"));
                Near(e.T, want.T);
                Assert.That(Q4.AngleBetween(e.Q, want.Q), Is.LessThan(1e-7));
            }
        }

        [Test]
        public void UnityImage_ToMarkerCoreGravityFrame()
        {
            // floor image at Unity (1,0,2), identity: marker right = +X, so the RH gravity frame has yaw 0 at (1,0,-2)
            var floor = UnityMarkerObservation.GravityMarkerFromUnityImage(new V3(1, 0, 2), Q4.Identity);
            Near(floor.T, new V3(1, 0, -2));
            Assert.That(Q4.AngleBetween(floor.Q, Q4.Identity), Is.LessThan(1e-9));
            // wall image: normal (+y) = (1,0,0), top (+z) = up, right = (0,0,1) in Unity = (0,0,-1) RH -> RH yaw +90
            var wallRot = new Q4(-0.5, -0.5, -0.5, 0.5);
            Near(wallRot.Rotate(new V3(0, 1, 0)), new V3(1, 0, 0));
            Near(wallRot.Rotate(new V3(0, 0, 1)), new V3(0, 1, 0));
            var wall = UnityMarkerObservation.GravityMarkerFromUnityImage(new V3(2, 1.5, 0), wallRot);
            Near(wall.T, new V3(2, 1.5, 0));
            Assert.That(Q4.AngleBetween(wall.Q, new Q4(0, Math.Sqrt(0.5), 0, Math.Sqrt(0.5))), Is.LessThan(1e-9));
            // and its +Z (= X x Y) is the wall normal in RH coordinates
            Near(wall.Q.Rotate(new V3(0, 0, 1)), new V3(1, 0, 0));
        }

        [Test]
        public void Guards()
        {
            Assert.Throws<ArgumentException>(() => EngineFrames.ToUnity(new RigidPose(new V3(0, 0, 0), new Q4(0, 0, 0, 2))));
            Assert.Throws<ArgumentException>(() => UnityMarkerObservation.GravityMarkerFromUnityImage(new V3(0, 0, 0), new Q4(0, 0, 0, 0)));
        }

        [Test]
        public void SingleMarkerFix_RecoversRoom()
        {
            var truth = new RigidPose(new V3(0.7, 0, -1.9), new Q4(0, Math.Sin(0.2), 0, Math.Cos(0.2)));
            var roomFromMarker = new RigidPose(new V3(2, 1.2, -1), new Q4(0, Math.Sin(Math.PI / 4), 0, Math.Cos(Math.PI / 4)));
            var sessionFromMarker = new RigidPose(truth.Apply(roomFromMarker.T), RoomFix.Mul(truth.Q, roomFromMarker.Q));
            var fix = RoomFix.FromSingleMarker(sessionFromMarker, roomFromMarker);
            Assert.That(fix.Kind, Is.EqualTo(FixKind.Ok));
            Assert.That(fix.Consistency, Is.EqualTo(Consistency.Unverified));
            Near(fix.SessionFromRoom.T, truth.T, 1e-12);
            Assert.That(Q4.AngleBetween(fix.SessionFromRoom.Q, truth.Q), Is.LessThan(1e-7));
        }
    }
}
