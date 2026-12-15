using System;
using System.IO;
using System.Linq;
using System.Text.Json;
using ArMap.Sdk;
using NUnit.Framework;

namespace ArMap.Sdk.Tests
{
    /// <summary>The C# hand occlusion against the TypeScript reference (sdk/vectors/hand-occlusion-v0.json).</summary>
    public class HandVectorTests
    {
        private static string File_()
        {
            var d = new DirectoryInfo(TestContext.CurrentContext.TestDirectory);
            while (d != null && !File.Exists(Path.Combine(d.FullName, "sdk", "vectors", "hand-occlusion-v0.json"))) d = d.Parent;
            return Path.Combine(d?.FullName ?? throw new FileNotFoundException("sdk/vectors/hand-occlusion-v0.json"), "sdk", "vectors", "hand-occlusion-v0.json");
        }
        private static readonly JsonElement Root = JsonDocument.Parse(File.ReadAllText(File_())).RootElement;
        private static readonly int W = Root.GetProperty("width").GetInt32(), H = Root.GetProperty("height").GetInt32();
        private static readonly byte[] Mask = Convert.FromBase64String(Root.GetProperty("mask").GetString());

        /// <summary>Same formula as depthAt in test/hand-vectors.test.ts.</summary>
        private static double DepthAt(double u, double v) => v > 0.55 ? 0.35 + 0.1 * u : u < 0.1 ? 0 : 2.5 + 0.2 * v;

        private static void Near(double a, double b, string what, double tol = 1e-7) => Assert.That(Math.Abs(a - b), Is.LessThanOrEqualTo(tol), $"{what}: {a} vs {b}");
        private static int[] Ints(JsonElement e) => e.EnumerateArray().Select(x => x.GetInt32()).ToArray();

        [Test]
        public void BlobsDepthsAndPicks()
        {
            var blobs = HandMask.Blobs(Mask, W, H);
            var want = Root.GetProperty("blobs").EnumerateArray().ToArray();
            Assert.That(blobs.Count, Is.EqualTo(want.Length));
            for (int i = 0; i < want.Length; i++)
            {
                Assert.That(blobs[i].Cells.Count, Is.EqualTo(want[i].GetProperty("size").GetInt32()), "size " + i);
                Assert.That(blobs[i].Cells[0], Is.EqualTo(want[i].GetProperty("first").GetInt32()), "first " + i);
                Assert.That(blobs[i].FromEdge, Is.EqualTo(want[i].GetProperty("fromEdge").GetBoolean()), "edge " + i);
                Assert.That(blobs[i].Probes, Is.EqualTo(Ints(want[i].GetProperty("probes"))), "probes " + i);
            }
            var depths = HandMask.Depths(blobs, W, H, DepthAt);
            var wd = Root.GetProperty("depths").EnumerateArray().ToArray();
            for (int i = 0; i < wd.Length; i++)
            {
                if (wd[i].ValueKind == JsonValueKind.Null) Assert.That(double.IsNaN(depths[i]), "depth " + i);
                else Near(depths[i], wd[i].GetDouble(), "depth " + i);
            }
            void Pick(string key, double[] d, int grow)
            {
                var w = Root.GetProperty(key);
                var (keep, dist) = HandMask.PickOccluders(blobs, d);
                Assert.That(keep.Select(b => blobs.IndexOf(b)).ToArray(), Is.EqualTo(Ints(w.GetProperty("keep"))), key);
                Near(dist, w.GetProperty("distanceM").GetDouble(), key + " distance");
                Assert.That(HandMask.Paint(keep, W, H, grow), Is.EqualTo(Convert.FromBase64String(w.GetProperty("painted").GetString())), key + " painted");
            }
            Pick("withDepth", depths, 1);
            Pick("noDepth", null, 2);
        }

        [Test]
        public void Timeline()
        {
            var ho = new HandOcclusion();
            var steps = Root.GetProperty("timeline").EnumerateArray().ToArray();
            int s = 0;
            void At(double t)
            {
                var w = steps[s++];
                Assert.That(w.GetProperty("t").GetDouble(), Is.EqualTo(t));
                var f = ho.Current(t);
                var wf = w.GetProperty("frame");
                string what = w.GetProperty("what").GetString();
                if (wf.ValueKind == JsonValueKind.Null) { Assert.That(f, Is.Null, what); return; }
                Assert.That(f, Is.Not.Null, what);
                Assert.That(f.Blobs, Is.EqualTo(wf.GetProperty("blobs").GetInt32()), what);
                Near(f.DistanceM, wf.GetProperty("distanceM").GetDouble(), what);
                Assert.That(f.Mask, Is.EqualTo(Convert.FromBase64String(wf.GetProperty("mask").GetString())), what);
            }
            ho.PushMask(Mask, W, H, 1000, 900, 200);
            At(1000);
            At(1600);
            ho.PushDepth(DepthAt, 1700);
            At(1700);
            ho.PushMask(Mask, W, H, 1800, 1500, 200);
            At(1800);
            ho.PushDepth(DepthAt, 1810);
            At(1810);
            At(2600);
            At(2700);
            ho.Clear();
            At(2700);
            Assert.That(s, Is.EqualTo(steps.Length));
        }

        [Test]
        public void ClassesAndCards()
        {
            var c = Root.GetProperty("classes");
            var labels = c.GetProperty("labels").EnumerateArray().Select(x => x.GetString()).ToArray();
            var deep = HandMask.ForegroundClasses(labels);
            Assert.That(deep, Is.EqualTo(c.GetProperty("deeplab").EnumerateArray().Select(x => x.GetBoolean()).ToArray()));
            Assert.That(HandMask.ForegroundClasses(new[] { "background", "hair", "body" }), Is.EqualTo(c.GetProperty("selfie").EnumerateArray().Select(x => x.GetBoolean()).ToArray()));
            Assert.That(HandMask.FromCategories(new byte[] { 0, 3, 2, 1, 4, 3 }, deep).Select(b => (int)b).ToArray(), Is.EqualTo(Ints(c.GetProperty("mask"))));
            var cards = Root.GetProperty("cards").EnumerateArray().ToArray();
            var got = new[] { HandMask.Card(0.45, 0.6, 0.8), HandMask.Card(0.02, 0.6, 0.8) };
            for (int i = 0; i < 2; i++)
            {
                Near(got[i].DistanceM, cards[i].GetProperty("distanceM").GetDouble(), "card d");
                Near(got[i].WidthM, cards[i].GetProperty("widthM").GetDouble(), "card w");
                Near(got[i].HeightM, cards[i].GetProperty("heightM").GetDouble(), "card h");
            }
        }

        [Test]
        public void RejectsBadMask()
        {
            Assert.Throws<ArgumentNullException>(() => HandMask.Blobs(null, 2, 2));
            Assert.Throws<ArgumentException>(() => HandMask.Blobs(new byte[3], 2, 2));
        }
    }
}
