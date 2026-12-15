using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text.Json;
using ArMap.Sdk;
using NUnit.Framework;

namespace ArMap.Sdk.Tests
{
    /// <summary>The C# marker detector and marker pose against the web (sdk/vectors/aruco-v0.json).</summary>
    public class ArucoVectorTests
    {
        private static string File_()
        {
            var d = new DirectoryInfo(TestContext.CurrentContext.TestDirectory);
            while (d != null && !File.Exists(Path.Combine(d.FullName, "sdk", "vectors", "aruco-v0.json"))) d = d.Parent;
            return Path.Combine(d?.FullName ?? throw new FileNotFoundException("sdk/vectors/aruco-v0.json"), "sdk", "vectors", "aruco-v0.json");
        }
        private static readonly JsonElement Root = JsonDocument.Parse(File.ReadAllText(File_())).RootElement;

        private static byte[] Gunzip(string b64)
        {
            using var src = new GZipStream(new MemoryStream(Convert.FromBase64String(b64)), CompressionMode.Decompress);
            using var dst = new MemoryStream();
            src.CopyTo(dst);
            return dst.ToArray();
        }

        private static CameraIntrinsics K()
        {
            var k = Root.GetProperty("intrinsics");
            return new CameraIntrinsics(k.GetProperty("fx").GetDouble(), k.GetProperty("fy").GetDouble(), k.GetProperty("cx").GetDouble(), k.GetProperty("cy").GetDouble(),
                k.GetProperty("width").GetInt32(), k.GetProperty("height").GetInt32());
        }

        private static double[] D(JsonElement e) => e.EnumerateArray().Select(x => x.GetDouble()).ToArray();

        [Test]
        public void SameMarkersCornersAndPosesAsTheWeb()
        {
            var det = new ArucoDetector();
            var k = K();
            double size = Root.GetProperty("markerSizeM").GetDouble();
            int scenes = 0;
            foreach (var s in Root.GetProperty("scenes").EnumerateArray())
            {
                string name = s.GetProperty("name").GetString();
                int w = s.GetProperty("width").GetInt32(), h = s.GetProperty("height").GetInt32();
                var got = det.Detect(w, h, Gunzip(s.GetProperty("rgbaGzipBase64").GetString()));
                var want = s.GetProperty("markers").EnumerateArray().ToArray();
                Assert.That(got.Count, Is.EqualTo(want.Length), name + " count");
                for (int i = 0; i < want.Length; i++)
                {
                    Assert.That(got[i].Id, Is.EqualTo(want[i].GetProperty("id").GetInt32()), name + " id");
                    Assert.That(got[i].HammingDistance, Is.EqualTo(want[i].GetProperty("hammingDistance").GetInt32()), name + " hamming");
                    var wc = want[i].GetProperty("corners").EnumerateArray().Select(D).ToArray();
                    for (int c = 0; c < 4; c++)
                    {
                        Assert.That(got[i].Corners[c].X, Is.EqualTo(wc[c][0]), $"{name} corner {c} x");
                        Assert.That(got[i].Corners[c].Y, Is.EqualTo(wc[c][1]), $"{name} corner {c} y");
                    }
                    var p = MarkerPoseSolver.FromCorners(k, got[i].Corners, size);
                    var wp = want[i].GetProperty("cvFromMarker");
                    var t = D(wp.GetProperty("t"));
                    var q = D(wp.GetProperty("q"));
                    Assert.That((p.CvFromMarker.T - new V3(t[0], t[1], t[2])).Length, Is.LessThan(1e-8), name + " t");
                    var gq = p.CvFromMarker.Q;
                    double sg = gq.X * q[0] + gq.Y * q[1] + gq.Z * q[2] + gq.W * q[3] < 0 ? -1 : 1; // q and -q are the same rotation
                    double dq = Math.Max(Math.Max(Math.Abs(gq.X - sg * q[0]), Math.Abs(gq.Y - sg * q[1])), Math.Max(Math.Abs(gq.Z - sg * q[2]), Math.Abs(gq.W - sg * q[3])));
                    Assert.That(dq, Is.LessThan(1e-8), name + " q");
                    Assert.That(p.ReprojRmsPx, Is.EqualTo(want[i].GetProperty("reprojRmsPx").GetDouble()).Within(1e-8), name + " rms");
                }
                scenes++;
            }
            Assert.That(scenes, Is.EqualTo(6));
        }

        [Test]
        public void GreyInputGivesTheSameAsRgbaOfGrey()
        {
            var s = Root.GetProperty("scenes")[0];
            int w = s.GetProperty("width").GetInt32(), h = s.GetProperty("height").GetInt32();
            var rgba = Gunzip(s.GetProperty("rgbaGzipBase64").GetString());
            var grey = new byte[w * h];
            for (int i = 0; i < grey.Length; i++) { grey[i] = rgba[i * 4 + 1]; rgba[i * 4] = rgba[i * 4 + 2] = rgba[i * 4 + 1]; }
            var det = new ArucoDetector();
            var a = det.Detect(w, h, rgba);
            var b = det.DetectGray(w, h, grey);
            Assert.That(b.Count, Is.EqualTo(a.Count));
            Assert.That(b[0].Id, Is.EqualTo(a[0].Id));
            Assert.That(b[0].Corners, Is.EqualTo(a[0].Corners));
        }

        [Test]
        public void GridHasABlackBorder()
        {
            var g = ArucoDetector.Grid(17);
            for (int i = 0; i < ArucoDetector.MarkSize; i++)
            {
                Assert.That(g[0, i] + g[7, i] + g[i, 0] + g[i, 7], Is.EqualTo(0));
            }
            Assert.That(ArucoDetector.Count, Is.EqualTo(250));
        }
    }
}
