using System.Collections.Generic;
using ArMap.Sdk;
using ArMap.Sdk.Unity;
using NUnit.Framework;
using UnityEngine;

namespace ArMap.Sdk.Tests.Editor
{
    /// <summary>ArMapContentRoot inside the Unity editor, driven by a real MarkerSpatialSession.</summary>
    public class ContentRootTests
    {
        private readonly List<Object> _made = new List<Object>();
        private MarkerSpatialSession _s;
        private ArMapContentRoot _root;
        private GameObject _child;
        private double _t;

        [SetUp]
        public void Make()
        {
            _s = new MarkerSpatialSession("room", "1", true, 300, "s");
            var go = new GameObject("root");
            _made.Add(go);
            _root = go.AddComponent<ArMapContentRoot>();
            _child = new GameObject("tree");
            _child.transform.SetParent(go.transform, false);
            _root.smoothingSeconds = 0f;
            _root.Bind(_s);
            _t = 0;
        }

        [TearDown]
        public void Clean()
        {
            foreach (var o in _made) Object.DestroyImmediate(o);
            _made.Clear();
        }

        private static RigidPose At(double x, double y, double z) => new RigidPose(new V3(x, y, z), Q4.Identity);

        private void Frame(WorldTracking w, RoomFix fix, float dt = 1f / 30f)
        {
            _t += 33;
            _s.Push(new FrameSample(_t, w, fix));
            _s.Pump();
            _root.Step(dt);
        }

        private void See(RigidPose p, float dt = 1f / 30f) => Frame(WorldTracking.Tracking, RoomFix.Ok(p, Consistency.Consistent), dt);

        [Test]
        public void HiddenUntilTheFirstPoseThenPlacedInUnityAxes()
        {
            Assert.That(_child.activeSelf, Is.False, "no pose yet");
            See(At(1, 2, 3));
            Assert.That(_child.activeSelf, Is.True);
            Assert.That(_root.Tracking, Is.EqualTo(TrackingState.Tracking));
            // ar-map is right-handed, Unity left-handed: z flips.
            Assert.That(Vector3.Distance(_root.transform.localPosition, new Vector3(1, 2, -3)), Is.LessThan(1e-5f));
        }

        [Test]
        public void HidesOnLossAndJumpsToTheNewEpoch()
        {
            var shown = new List<bool>();
            _root.visibilityChanged.AddListener(shown.Add);
            _root.smoothingSeconds = 1f;
            See(At(0, 0, 0));
            Frame(WorldTracking.Lost, RoomFix.NoFix);
            Assert.That(_child.activeSelf, Is.False);
            Assert.That(_root.Tracking, Is.EqualTo(TrackingState.Lost));
            See(At(0.2, 0, 0));
            Assert.That(_child.activeSelf, Is.True);
            // A new epoch is not blended from the old pose: it is applied at once.
            Assert.That(_root.transform.localPosition.x, Is.EqualTo(0.2f).Within(1e-5f));
            Assert.That(shown, Is.EqualTo(new[] { true, false, true }));
        }

        [Test]
        public void SmallCorrectionsAreBlendedLargeOnesSnap()
        {
            _root.smoothingSeconds = 0.15f;
            See(At(0, 0, 0));
            See(At(0.1, 0, 0), 1f / 60f);
            float x1 = _root.transform.localPosition.x;
            Assert.That(x1, Is.GreaterThan(0f).And.LessThan(0.05f), "blended, not jumped");
            for (int i = 0; i < 60; i++) _root.Step(1f / 60f);
            Assert.That(_root.transform.localPosition.x, Is.EqualTo(0.1f).Within(1e-3f), "converged");
            See(At(2, 0, 0), 1f / 60f);
            Assert.That(_root.transform.localPosition.x, Is.EqualTo(2f).Within(1e-5f), "jump above snapDistanceM");
        }

        [Test]
        public void LimitedIsShownOnlyWhenAllowed()
        {
            See(At(0, 0, 0));
            Frame(WorldTracking.Limited, RoomFix.Ok(At(0, 0, 0), Consistency.Consistent));
            Assert.That(_root.Tracking, Is.EqualTo(TrackingState.Limited));
            Assert.That(_child.activeSelf, Is.True);
            _root.showWhileLimited = false;
            _root.Step(0.03f);
            Assert.That(_child.activeSelf, Is.False);
        }

        [Test]
        public void UnbindHidesAndStopsFollowing()
        {
            See(At(1, 0, 0));
            _root.Unbind();
            Assert.That(_child.activeSelf, Is.False);
            See(At(3, 0, 0));
            Assert.That(_root.transform.localPosition.x, Is.EqualTo(1f).Within(1e-5f));
            Assert.That(_child.activeSelf, Is.False);
        }
    }
}
