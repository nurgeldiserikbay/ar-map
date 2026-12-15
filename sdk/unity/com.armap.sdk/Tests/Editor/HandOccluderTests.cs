using System.Collections.Generic;
using ArMap.Sdk.Unity;
using NUnit.Framework;
using UnityEngine;

namespace ArMap.Sdk.Tests.Editor
{
    /// <summary>ArMapHandOccluder inside the Unity editor: card placement, mask texture, lifetime.</summary>
    public class HandOccluderTests
    {
        private readonly List<Object> _made = new List<Object>();
        private Camera _cam;
        private ArMapHandOccluder _h;
        private double _now;
        private const int W = 32, H = 24;

        [SetUp]
        public void Make()
        {
            var c = new GameObject("cam");
            _made.Add(c);
            _cam = c.AddComponent<Camera>();
            _cam.fieldOfView = 60;
            _cam.aspect = 4f / 3f;
            _cam.nearClipPlane = 0.05f;
            var go = new GameObject("hand");
            _made.Add(go);
            _h = go.AddComponent<ArMapHandOccluder>();
            _h.targetCamera = _cam;
            _now = 1000;
            _h.clockMs = () => _now;
        }

        [TearDown]
        public void Clean()
        {
            foreach (var o in _made) Object.DestroyImmediate(o);
            _made.Clear();
        }

        /// <summary>A hand coming in from the bottom edge (right half, lower third).</summary>
        private static byte[] HandMaskBytes()
        {
            var m = new byte[W * H];
            for (int y = 16; y < H; y++) for (int x = 18; x < 26; x++) m[y * W + x] = 1;
            return m;
        }

        [Test]
        public void ShaderShipsWithThePackage()
        {
            var sh = Shader.Find("ArMap/HandOccluder");
            Assert.That(sh, Is.Not.Null);
        }

        [Test]
        public void HiddenWithoutMask()
        {
            _h.Refresh();
            Assert.That(_h.Shown, Is.Null);
            Assert.That(_h.Card, Is.Null);
        }

        [Test]
        public void HandMaskPutsTheCardAtArmsLength()
        {
            _h.PushMask(HandMaskBytes(), W, H);
            _h.Refresh();
            Assert.That(_h.Shown, Is.Not.Null);
            var t = _h.Card.transform;
            Assert.That(t.parent, Is.EqualTo(_cam.transform));
            Assert.That(t.localPosition.z, Is.EqualTo(0.45f).Within(1e-5f));
            float tanY = Mathf.Tan(30 * Mathf.Deg2Rad);
            Assert.That(t.localScale.y, Is.EqualTo(2 * 0.45f * tanY * 1.4f).Within(1e-4f));
            Assert.That(t.localScale.x, Is.EqualTo(2 * 0.45f * tanY * (4f / 3f) * 1.4f).Within(1e-4f));
            var r = _h.Card.GetComponent<MeshRenderer>();
            Assert.That(r.enabled, Is.True);
            Assert.That(r.sharedMaterial.renderQueue, Is.EqualTo(1990));
            // Texture rows bottom-up: the hand (bottom of the mask) is at the texture's low rows.
            var tex = _h.MaskTexture;
            Assert.That(tex.width, Is.EqualTo(W));
            Assert.That(tex.GetPixel(21, 2).r, Is.GreaterThan(0.9f));
            Assert.That(tex.GetPixel(21, H - 3).r, Is.LessThan(0.1f));
            Assert.That(tex.GetPixel(2, 2).r, Is.LessThan(0.1f));
        }

        [Test]
        public void DepthPutsTheCardAtTheHand()
        {
            _h.PushDepth((u, v) => 0.3);
            _now += 10;
            _h.PushMask(HandMaskBytes(), W, H);
            _h.Refresh();
            Assert.That(_h.Shown, Is.Null, "with depth, waits for the next reading");
            _h.PushDepth((u, v) => v > 0.5 ? 0.3 : 3);
            _h.Refresh();
            Assert.That(_h.Shown, Is.Not.Null);
            Assert.That(_h.Card.transform.localPosition.z, Is.EqualTo(0.3f).Within(1e-5f));
        }

        [Test]
        public void FarPersonWithDepthDoesNotHide()
        {
            _h.PushDepth((u, v) => 3);
            _now += 10;
            _h.PushMask(HandMaskBytes(), W, H);
            _h.PushDepth((u, v) => 3);
            _h.Refresh();
            Assert.That(_h.Shown, Is.Null);
        }

        [Test]
        public void OldMaskExpires()
        {
            _h.PushMask(HandMaskBytes(), W, H);
            _h.Refresh();
            Assert.That(_h.Card.GetComponent<MeshRenderer>().enabled, Is.True);
            _now += 500;
            _h.Refresh();
            Assert.That(_h.Shown, Is.Null);
            Assert.That(_h.Card.GetComponent<MeshRenderer>().enabled, Is.False);
        }
    }
}
