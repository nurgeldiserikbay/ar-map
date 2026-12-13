using ArMap.Sdk;
using ArMap.Sdk.Unity;
using NUnit.Framework;
using UnityEngine;

namespace ArMap.Sdk.Tests.Editor
{
    /// <summary>
    /// Runs inside the Unity editor: the SDK's frame conversion must agree with
    /// Unity's own Quaternion and Vector3 maths (left-handed, +Y up, +Z forward).
    /// The engine-free core is also tested with dotnet (sdk/unity/CoreTests).
    /// </summary>
    public class UnityFrameTests
    {
        private static void Near(Vector3 a, Vector3 b, float tol = 1e-5f) =>
            Assert.That(Vector3.Distance(a, b), Is.LessThanOrEqualTo(tol), $"{a} vs {b}");

        private static PoseEstimate Estimate(RigidPose mapFromAnchor) => new PoseEstimate
        {
            Pose = new SdkPose(
                new FrameRef(FrameKind.Map, "map", "r1", MarkerSpatialSession.LocalConvention),
                new FrameRef(FrameKind.Anchor, "a", "r1", MarkerSpatialSession.LocalConvention),
                mapFromAnchor),
            Source = "test",
        };

        [Test]
        public void ValueTypesRoundTrip()
        {
            var v = new Vector3(1.5f, -2f, 0.25f);
            Near(UnityConvert.ToVector3(UnityConvert.ToV3(v)), v);
            var q = Quaternion.Euler(10f, 20f, 30f);
            Assert.That(Quaternion.Angle(UnityConvert.ToQuaternion(UnityConvert.ToQ4(q)), q), Is.LessThan(1e-3f));
        }

        [Test]
        public void MapPositionFlipsZ()
        {
            UnityConvert.MapPoseInUnity(Estimate(new RigidPose(new V3(0.3, 1.2, -2.0), new Q4(0, 0, 0, 1))), out var p, out var r);
            Near(p, new Vector3(0.3f, 1.2f, 2.0f));
            Assert.That(Quaternion.Angle(r, Quaternion.identity), Is.LessThan(1e-3f));
        }

        [Test]
        public void MapTurnAboutUpIsTheSameTurnSeenInUnity()
        {
            // ar-map (right-handed): +90° about +Y takes map +X to map −Z.
            var s = Mathf.Sqrt(0.5f);
            UnityConvert.MapPoseInUnity(Estimate(new RigidPose(new V3(0, 0, 0), new Q4(0, s, 0, s))), out _, out var r);
            // Map −Z is Unity +Z (forward), map +X is Unity +X (right): Unity's own maths must agree.
            Near(r * Vector3.right, Vector3.forward);
            Near(r * Vector3.up, Vector3.up);
        }

        [Test]
        public void ArbitraryPoseMapsPointsLikeUnityTransform()
        {
            var q = new Q4(0.1, 0.3, -0.2, 0.927);
            var n = System.Math.Sqrt(q.X * q.X + q.Y * q.Y + q.Z * q.Z + q.W * q.W);
            q = new Q4(q.X / n, q.Y / n, q.Z / n, q.W / n);
            var t = new V3(0.4, 0.9, -1.7);
            UnityConvert.MapPoseInUnity(Estimate(new RigidPose(t, q)), out var p, out var r);
            // A point given in the anchor frame (ar-map axes) lands at the same place either way.
            var local = new V3(0.2, -0.1, 0.5);
            var mapPoint = Add(Rotate(q, local), t);
            var unityPoint = p + r * UnityConvert.ToVector3(EngineFrames.ToUnity(local));
            Near(unityPoint, UnityConvert.ToVector3(EngineFrames.ToUnity(mapPoint)));
        }

        private static V3 Add(V3 a, V3 b) => new V3(a.X + b.X, a.Y + b.Y, a.Z + b.Z);

        private static V3 Rotate(Q4 q, V3 v)
        {
            double tx = 2 * (q.Y * v.Z - q.Z * v.Y), ty = 2 * (q.Z * v.X - q.X * v.Z), tz = 2 * (q.X * v.Y - q.Y * v.X);
            return new V3(v.X + q.W * tx + (q.Y * tz - q.Z * ty), v.Y + q.W * ty + (q.Z * tx - q.X * tz), v.Z + q.W * tz + (q.X * ty - q.Y * tx));
        }
    }
}
