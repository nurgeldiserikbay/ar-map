using System;
using System.Collections.Generic;
using ArMap.Sdk;
using ArMap.Sdk.Unity;
using NUnit.Framework;
using UnityEngine;

namespace ArMap.Sdk.Tests.Editor
{
    /// <summary>ArMapMarkerCamera in the editor: a rendered camera frame (no phone) puts the content where the marker says.</summary>
    public class MarkerCameraTests
    {
        private readonly List<UnityEngine.Object> _made = new List<UnityEngine.Object>();

        [TearDown]
        public void Clean()
        {
            foreach (var o in _made) UnityEngine.Object.DestroyImmediate(o);
            _made.Clear();
        }

        /// <summary>Marker <paramref name="id"/> 15 cm, frontal at distance z, centred; Unity texture order (bottom-up).</summary>
        private static Color32[] Render(int id, int w, int h, double hfovDeg, double z)
        {
            var k = CameraIntrinsics.FromHfov(w, h, hfovDeg * Math.PI / 180);
            var grid = ArucoDetector.Grid(id);
            double size = 0.15, half = size / 2, module = size / 8;
            var px = new Color32[w * h];
            for (int v = 0; v < h; v++)
                for (int u = 0; u < w; u++)
                {
                    double x = (u + 0.5 - k.Cx) / k.Fx * z, y = -(v + 0.5 - k.Cy) / k.Fy * z;
                    byte g = 150;
                    if (Math.Abs(x) <= half && Math.Abs(y) <= half)
                        g = grid[Math.Min(7, (int)Math.Floor((half - y) / module)), Math.Min(7, (int)Math.Floor((x + half) / module))] == 1 ? (byte)230 : (byte)25;
                    else if (Math.Abs(x) <= half + 3 * module && Math.Abs(y) <= half + 3 * module) g = 230;
                    px[(h - 1 - v) * w + u] = new Color32(g, g, g, 255);
                }
            return px;
        }

        [Test]
        public void RenderedFramePlacesTheRoom()
        {
            var rootGo = new GameObject("content");
            _made.Add(rootGo);
            var root = rootGo.AddComponent<ArMapContentRoot>();
            root.smoothingSeconds = 0;
            var go = new GameObject("cam");
            _made.Add(go);
            var mc = go.AddComponent<ArMapMarkerCamera>();
            mc.markers = new List<ArMapMarkerCamera.MarkerPlacement> { new ArMapMarkerCamera.MarkerPlacement { id = 23, roomPosition = new Vector3(0, 1.5f, 0) } };
            mc.horizontalFovDeg = 60;
            mc.Build();
            root.Bind(mc.Session);
            mc.PushFrame(Render(23, 320, 240, 60, 0.6), 320, 240, 10, Quaternion.identity);
            mc.Session.Pump(); // Update pumps in play mode
            root.Step(0.016f);
            Assert.That(mc.LastMarkers.Count, Is.EqualTo(1));
            Assert.That(mc.LastMarkers[0].Id, Is.EqualTo(23));
            Assert.That(root.HasPose, Is.True);
            // Room origin: 1.5 m below the marker, 0.6 m in front of the camera (Unity +Z forward).
            Assert.That(Vector3.Distance(rootGo.transform.localPosition, new Vector3(0, -1.5f, 0.6f)), Is.LessThan(0.02f));
        }

        [Test]
        public void GyroAttitudeFlatOnTheTableLooksDown()
        {
            // Device lying screen up: attitude identity → the back camera looks down (-Y).
            var fwd = ArMapMarkerCamera.GyroToUnity(Quaternion.identity) * Vector3.forward;
            Assert.That(Vector3.Distance(fwd, Vector3.down), Is.LessThan(1e-5f));
        }
    }
}
