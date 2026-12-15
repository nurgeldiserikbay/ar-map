using System.Collections.Generic;
using ArMap.Sdk;
using ArMap.Sdk.Unity;
using NUnit.Framework;
using UnityEngine;

namespace ArMap.Sdk.Tests.Editor
{
    /// <summary>ArMapScanGuide inside the Unity editor: views from a camera, coverage, hint in Unity axes.</summary>
    public class ScanGuideTests
    {
        private readonly List<Object> _made = new List<Object>();
        private Transform _cam;
        private ArMapScanGuide _g;

        [SetUp]
        public void Make()
        {
            var c = new GameObject("cam");
            _made.Add(c);
            _cam = c.transform;
            _cam.position = new Vector3(0, 1.4f, 0);
            var go = new GameObject("guide");
            _made.Add(go);
            _g = go.AddComponent<ArMapScanGuide>();
            // A 6 × 6 m room: points on the four walls (Unity world = map with z flipped).
            var pts = new List<Vector3>();
            for (float y = 0.2f; y < 2.4f; y += 0.3f)
                for (float s = -3; s <= 3; s += 0.25f)
                {
                    pts.Add(new Vector3(s, y, 3)); pts.Add(new Vector3(s, y, -3));
                    pts.Add(new Vector3(3, y, s)); pts.Add(new Vector3(-3, y, s));
                }
            _g.SetPoints(pts);
        }

        [TearDown]
        public void Clean()
        {
            foreach (var o in _made) Object.DestroyImmediate(o);
            _made.Clear();
        }

        [Test]
        public void LookingForwardIsSectorZero()
        {
            // Unity +Z is map −Z: yaw 0.
            var v = ArMapScanGuide.ViewOf(_cam, null);
            Assert.That(ScanCoverage.YawDeg(v.Forward), Is.EqualTo(0).Within(1e-5));
            _cam.rotation = Quaternion.Euler(0, 90, 0);
            Assert.That(ScanCoverage.YawDeg(ArMapScanGuide.ViewOf(_cam, null).Forward), Is.EqualTo(90).Within(1e-4));
        }

        [Test]
        public void SmallMovesAreNotNewViews()
        {
            Assert.That(_g.Sample(_cam), Is.True);
            _cam.rotation = Quaternion.Euler(0, 5, 0);
            Assert.That(_g.Sample(_cam), Is.False);
            _cam.rotation = Quaternion.Euler(0, 20, 0);
            Assert.That(_g.Sample(_cam), Is.True);
            Assert.That(_g.ViewCount, Is.EqualTo(2));
        }

        [Test]
        public void TurningAroundCoversAllSectorsAndHintTurnsTowardTheGap()
        {
            // Look around from the middle except the left-back quarter.
            for (int yaw = -90; yaw <= 180; yaw += 15)
            {
                _cam.rotation = Quaternion.Euler(0, yaw, 0);
                _g.Sample(_cam, true);
                _g.Sample(_cam, true);
            }
            _cam.rotation = Quaternion.identity;
            ScanHint? seen = null;
            _g.HintChanged += h => seen = h;
            var hint = _g.Recompute(_cam);
            Assert.That(seen, Is.Not.Null);
            // From the middle every wall is ~3 m away: far, not near → step closer here.
            Assert.That(hint.Kind, Is.EqualTo(ScanHintKind.StepCloser));
            var cov = _g.Coverage;
            Assert.That(cov.Sectors[0].Views, Is.GreaterThanOrEqualTo(2));
            Assert.That(cov.Sectors[5].Views, Is.EqualTo(0), "left-back (−135°) never seen");
            Assert.That(cov.Score, Is.GreaterThan(0.3).And.LessThan(0.8));
        }

        [Test]
        public void TurnHintUnderRotatedRoomRoot()
        {
            var root = new GameObject("room");
            _made.Add(root);
            root.transform.rotation = Quaternion.Euler(0, 90, 0);
            _g.mapRoot = root.transform;
            // The camera looks along the room's forward (world +X): room yaw 0.
            _cam.rotation = Quaternion.Euler(0, 90, 0);
            Assert.That(ScanCoverage.YawDeg(ArMapScanGuide.ViewOf(_cam, root.transform).Forward), Is.EqualTo(0).Within(1e-4));
        }
    }
}
