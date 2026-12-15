using System.Collections.Generic;
using ArMap.Sdk;
using ArMap.Sdk.ARFoundation;
using ArMap.Sdk.Unity;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.XR.ARFoundation;

namespace ArMap.Sdk.Tests.ARFoundation
{
    /// <summary>ArMapArFoundationSession in the editor (no device): state mapping and a content root following the room.</summary>
    public class ArFoundationSessionTests
    {
        private readonly List<UnityEngine.Object> _made = new List<UnityEngine.Object>();

        [TearDown]
        public void Clean()
        {
            foreach (var o in _made) UnityEngine.Object.DestroyImmediate(o);
            _made.Clear();
        }

        [Test]
        public void SessionStates()
        {
            Assert.That(ArMapArFoundationSession.World(ARSessionState.SessionTracking), Is.EqualTo(WorldTracking.Tracking));
            Assert.That(ArMapArFoundationSession.World(ARSessionState.SessionInitializing), Is.EqualTo(WorldTracking.Limited));
            Assert.That(ArMapArFoundationSession.World(ARSessionState.Unsupported), Is.EqualTo(WorldTracking.None));
            Assert.That(ArMapArFoundationSession.World(ARSessionState.Ready), Is.EqualTo(WorldTracking.None));
        }

        [Test]
        public void ContentRootFollowsTheMarker()
        {
            var rootGo = new GameObject("content");
            _made.Add(rootGo);
            var root = rootGo.AddComponent<ArMapContentRoot>();
            root.smoothingSeconds = 0;
            new GameObject("tree").transform.SetParent(rootGo.transform, false);
            var go = new GameObject("ar");
            _made.Add(go);
            var ar = go.AddComponent<ArMapArFoundationSession>();
            ar.markers = new List<ArMapArFoundationSession.MarkerPlacement> { new ArMapArFoundationSession.MarkerPlacement { imageName = "aruco-0", roomPosition = new Vector3(0, 1.5f, 0) } };
            ar.contentRoot = root;
            ar.Build(); // Awake does not run for components added in edit mode
            root.Bind(ar.Session);
            root.pumpSession = false;
            // Image on a wall facing the camera, 3 m ahead and 1 m right.
            var rot = Quaternion.Euler(-90, 0, 0);
            var img = new ImageObservation("aruco-0", new V3(1, 1.5, 3), new Q4(rot.x, rot.y, rot.z, rot.w), true);
            ar.Step(10, ARSessionState.SessionTracking, new[] { img });
            root.Step(0.016f);
            Assert.That(root.HasPose, Is.True);
            Assert.That(Vector3.Distance(rootGo.transform.localPosition, new Vector3(1, 0, 3)), Is.LessThan(1e-4f));
            Assert.That(root.ContentVisible, Is.True);
        }
    }
}
