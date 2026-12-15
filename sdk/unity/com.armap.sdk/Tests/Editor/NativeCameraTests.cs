using System.Collections.Generic;
using ArMap.Sdk;
using ArMap.Sdk.Unity;
using NUnit.Framework;
using UnityEngine;

namespace ArMap.Sdk.Tests.Editor
{
    /// <summary>
    /// ArMapNativeCamera in the editor. The editor has no native tracker library (it ships for Android only), so these
    /// check the fallback and the pose conversion; the tracker itself is tested against the real library in
    /// sdk/unity/CoreTests (NativeTrackingSourceTests).
    /// </summary>
    public class NativeCameraTests
    {
        private readonly List<Object> _made = new List<Object>();

        [TearDown]
        public void Clean()
        {
            foreach (var o in _made) Object.DestroyImmediate(o);
            _made.Clear();
        }

        [Test]
        public void WithoutTheLibraryItSaysWhyAndIgnoresFrames()
        {
            if (NativeTracker.IsAvailable(out _)) Assert.Ignore("native tracker present in this editor");
            var go = new GameObject("cam");
            _made.Add(go);
            var nc = go.AddComponent<ArMapNativeCamera>();
            nc.Build();
            Assert.That(nc.Session, Is.Not.Null);
            Assert.That(nc.Available, Is.False);
            Assert.That(nc.UnavailableReason, Is.Not.Null.And.Not.Empty);
            Assert.That(nc.PushFrame(new Color32[320 * 240], 320, 240, 10), Is.False);
            nc.Session.Pump();
            Assert.That(nc.Session.State, Is.Not.EqualTo(TrackingState.Tracking));
        }

        [Test]
        public void MapPoseBecomesAUnityCameraTransform()
        {
            // Camera 1.2 m up, 0.8 m back along map +Z, turned 30° to its left (about +Y), looking along map −Z.
            double a = 30 * System.Math.PI / 180;
            var pose = new RigidPose(new V3(0.3, 1.2, 0.8), new Q4(0, System.Math.Sin(a / 2), 0, System.Math.Cos(a / 2)));
            ArMapNativeCamera.CameraPoseInUnity(pose, out var pos, out var rot);
            Assert.That(Vector3.Distance(pos, new Vector3(0.3f, 1.2f, -0.8f)), Is.LessThan(1e-5f));
            // Map forward −Z turned left by 30° → (−sin, 0, −cos); in Unity (z flipped) (−sin, 0, +cos).
            var fwd = rot * Vector3.forward;
            Assert.That(Vector3.Distance(fwd, new Vector3(-(float)System.Math.Sin(a), 0, (float)System.Math.Cos(a))), Is.LessThan(1e-5f));
            Assert.That(Vector3.Distance(rot * Vector3.up, Vector3.up), Is.LessThan(1e-5f));
        }
    }
}
