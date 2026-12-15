using System.Collections.Generic;
using System.Linq;
using ArMap.Sdk;
using ArMap.Sdk.Unity;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.Rendering;

namespace ArMap.Sdk.Tests.Editor
{
    /// <summary>ArMapLight inside the Unity editor: ambient probe, light direction in Unity axes, frames from a camera.</summary>
    public class LightTests
    {
        private readonly List<Object> _made = new List<Object>();

        [TearDown]
        public void Clean()
        {
            foreach (var o in _made) Object.DestroyImmediate(o);
            _made.Clear();
        }

        private T Make<T>(string name) where T : Component
        {
            var go = new GameObject(name);
            _made.Add(go);
            return go.AddComponent<T>();
        }

        private static LightEstimate Uniform(double r, double g, double b)
        {
            var e = new LightEstimate { Intensity = 0.5 };
            e.SampleRadiance = e.SampleDirs.Select(_ => new[] { r, g, b }).ToArray();
            return e;
        }

        private static Color Eval(SphericalHarmonicsL2 sh, Vector3 d)
        {
            var res = new Color[1];
            sh.Evaluate(new[] { d }, res);
            return res[0];
        }

        [Test]
        public void UniformRoomGivesFlatAmbientOfItsRadiance()
        {
            var sh = ArMapLight.AmbientProbe(Uniform(0.5, 0.4, 0.3));
            foreach (var d in new[] { Vector3.up, Vector3.down, Vector3.left, Vector3.forward, new Vector3(1, 1, 1).normalized })
            {
                var c = Eval(sh, d);
                Assert.That(c.r, Is.EqualTo(0.5f).Within(0.06f), "r " + d);
                Assert.That(c.g, Is.EqualTo(0.4f).Within(0.05f), "g " + d);
                Assert.That(c.b, Is.EqualTo(0.3f).Within(0.04f), "b " + d);
            }
        }

        [Test]
        public void BrightCeilingLightsUpwardFacingSurfaces()
        {
            var e = Uniform(0.1, 0.1, 0.1);
            for (int i = 0; i < e.SampleDirs.Length; i++) if (e.SampleDirs[i].Y > 0.5) e.SampleRadiance[i] = new[] { 1.0, 1.0, 1.0 };
            var sh = ArMapLight.AmbientProbe(e);
            Assert.That(Eval(sh, Vector3.up).g, Is.GreaterThan(2 * Eval(sh, Vector3.down).g));
        }

        [Test]
        public void WindowOnRoomRightFrontInUnityAxes()
        {
            // A window up, right and in front (map −Z = Unity +Z) under a room root turned 90° about Y.
            var rootGo = new GameObject("room");
            _made.Add(rootGo);
            var root = rootGo.transform;
            root.rotation = Quaternion.Euler(0, 90, 0);
            var light = Make<Light>("sun");
            light.type = LightType.Directional;
            var al = Make<ArMapLight>("light");
            al.mainLight = light;
            al.mapRoot = root;
            al.applyAmbient = false;
            var dir = new V3(0.6, 0.6, -0.53);
            double n = dir.Length;
            var e = Uniform(0.3, 0.3, 0.3);
            e.Main = new MainLight { Dir = new V3(dir.X / n, dir.Y / n, dir.Z / n), Contrast = 5, Confidence = 1 };
            al.ApplyEstimate(e);
            Assert.That(al.LastShadow.Directional, Is.True);
            // Towards the light in the room's Unity axes: (0.6, 0.6, +0.53); shining the other way; then turned by the root.
            var expect = root.TransformDirection(-new Vector3(0.6f, 0.6f, 0.53f).normalized);
            Assert.That(Vector3.Angle(light.transform.forward, expect), Is.LessThan(1f));
            Assert.That(light.intensity, Is.EqualTo(1f).Within(1e-4f));
            Assert.That(light.shadowStrength, Is.EqualTo((float)al.LastShadow.Strength).Within(1e-6f));
        }

        [Test]
        public void NoMainLightGivesShadowStraightDown()
        {
            var light = Make<Light>("sun");
            light.type = LightType.Directional;
            var al = Make<ArMapLight>("light");
            al.mainLight = light;
            al.applyAmbient = false;
            al.ApplyEstimate(Uniform(0.3, 0.3, 0.3));
            Assert.That(Vector3.Angle(light.transform.forward, Vector3.down), Is.LessThan(0.5f));
            Assert.That(light.shadows, Is.EqualTo(LightShadows.Soft));
        }

        [Test]
        public void CameraFramesFeedTheEstimator()
        {
            var cam = Make<Camera>("cam");
            cam.fieldOfView = 50;
            var al = Make<ArMapLight>("light");
            al.applyAmbient = false;
            const int w = 32, h = 24;
            var px = Enumerable.Repeat(new Color32(128, 128, 128, 255), w * h).ToArray();
            for (int yaw = 0; yaw < 360; yaw += 30)
            {
                cam.transform.rotation = Quaternion.Euler(0, yaw, 0);
                al.PushFrame(px, w, h, cam, yaw * 10);
            }
            var e = al.Apply();
            Assert.That(e.Frames, Is.EqualTo(12));
            Assert.That(e.Coverage, Is.GreaterThan(0.2));
            Assert.That(e.Intensity, Is.EqualTo(0.5).Within(0.03));
            Assert.That(e.Main, Is.Null);
        }

        [Test]
        public void CameraLookingForwardIsMapMinusZ()
        {
            // Unity +Z (forward) is map −Z: CV forward row (0, 0, −1), down row (0, −1, 0).
            var cam = Make<Camera>("cam");
            var al = Make<ArMapLight>("light");
            var R = al.CamFromMap(cam.transform);
            var want = new double[] { 1, 0, 0, 0, -1, 0, 0, 0, -1 };
            for (int i = 0; i < 9; i++) Assert.That(R[i], Is.EqualTo(want[i]).Within(1e-6), "R" + i);
        }
    }
}
