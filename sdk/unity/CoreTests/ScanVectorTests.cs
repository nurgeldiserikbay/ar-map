using System;
using System.IO;
using System.Linq;
using System.Text.Json;
using ArMap.Sdk;
using NUnit.Framework;

namespace ArMap.Sdk.Tests
{
    /// <summary>The C# scan coverage and hint against the TypeScript reference (sdk/vectors/scan-coverage-v0.json).</summary>
    public class ScanVectorTests
    {
        private static string File_()
        {
            var d = new DirectoryInfo(TestContext.CurrentContext.TestDirectory);
            while (d != null && !File.Exists(Path.Combine(d.FullName, "sdk", "vectors", "scan-coverage-v0.json"))) d = d.Parent;
            return Path.Combine(d?.FullName ?? throw new FileNotFoundException("sdk/vectors/scan-coverage-v0.json"), "sdk", "vectors", "scan-coverage-v0.json");
        }
        private static readonly JsonElement Root = JsonDocument.Parse(File.ReadAllText(File_())).RootElement;
        private static double[] Arr(JsonElement e) => e.EnumerateArray().Select(x => x.GetDouble()).ToArray();
        private static V3 V(double[] a) => new V3(a[0], a[1], a[2]);
        private static CameraView View(JsonElement e) => new CameraView(Arr(e.GetProperty("R")), V(Arr(e.GetProperty("c"))));
        private static readonly V3[] Points = Root.GetProperty("points").EnumerateArray().Select(p => V(Arr(p))).ToArray();
        private static readonly CameraView[] Keyframes = Root.GetProperty("keyframes").EnumerateArray().Select(View).ToArray();
        private static ScanCoverageOptions Six()
        {
            var s = Root.GetProperty("sixOptions");
            return new ScanCoverageOptions { Sectors = s.GetProperty("sectors").GetInt32(), MinViews = s.GetProperty("minViews").GetInt32(), FarM = s.GetProperty("farM").GetDouble() };
        }

        private static void Check(ScanCoverageResult got, JsonElement w)
        {
            Assert.That(got.Score, Is.EqualTo(w.GetProperty("score").GetDouble()).Within(1e-9));
            var ws = w.GetProperty("sectors").EnumerateArray().ToArray();
            Assert.That(got.Sectors.Count, Is.EqualTo(ws.Length));
            for (int i = 0; i < ws.Length; i++)
            {
                Assert.That(got.Sectors[i].YawDeg, Is.EqualTo(ws[i].GetProperty("yawDeg").GetDouble()).Within(1e-9), "yaw " + i);
                Assert.That(got.Sectors[i].Views, Is.EqualTo(ws[i].GetProperty("views").GetInt32()), "views " + i);
                Assert.That(got.Sectors[i].Near, Is.EqualTo(ws[i].GetProperty("near").GetBoolean()), "near " + i);
                Assert.That(got.Sectors[i].Far, Is.EqualTo(ws[i].GetProperty("far").GetBoolean()), "far " + i);
            }
        }

        private static string Kebab(ScanHintKind k) => k switch
        {
            ScanHintKind.TurnLeft => "turn-left", ScanHintKind.TurnRight => "turn-right", ScanHintKind.StepBack => "step-back",
            ScanHintKind.StepCloser => "step-closer", ScanHintKind.KeepLooking => "keep-looking", _ => "done",
        };

        private static void CheckHint(ScanHint h, JsonElement w, string what)
        {
            Assert.That(Kebab(h.Kind), Is.EqualTo(w.GetProperty("kind").GetString()), what);
            Assert.That(h.TurnDeg, Is.EqualTo(w.GetProperty("turnDeg").GetDouble()).Within(1e-7), what);
            Assert.That(h.Sector, Is.EqualTo(w.GetProperty("sector").GetInt32()), what);
        }

        [Test]
        public void Coverage()
        {
            Check(ScanCoverage.Compute(Keyframes.Take(8).ToArray(), Points), Root.GetProperty("half"));
            Check(ScanCoverage.Compute(Keyframes, Points), Root.GetProperty("full"));
            Check(ScanCoverage.Compute(Keyframes, Points, Six()), Root.GetProperty("six"));
        }

        [Test]
        public void Hints()
        {
            var half = ScanCoverage.Compute(Keyframes.Take(8).ToArray(), Points);
            var full = ScanCoverage.Compute(Keyframes, Points);
            var six = ScanCoverage.Compute(Keyframes, Points, Six());
            int i = 0;
            foreach (var h in Root.GetProperty("hints").EnumerateArray())
            {
                var cur = View(h.GetProperty("current"));
                CheckHint(ScanCoverage.Hint(half, cur), h.GetProperty("half"), "half " + i);
                CheckHint(ScanCoverage.Hint(full, cur), h.GetProperty("full"), "full " + i);
                CheckHint(ScanCoverage.Hint(six, cur, Six()), h.GetProperty("six"), "six " + i);
                i++;
            }
            var all = new ScanCoverageResult { Score = 1 };
            for (int k = 0; k < 8; k++) all.Sectors.Add(new SectorCoverage { YawDeg = k * 45, Views = 3, Near = true, Far = true });
            CheckHint(ScanCoverage.Hint(all, View(Root.GetProperty("hints")[0].GetProperty("current"))), Root.GetProperty("doneHint"), "done");
        }

        [Test]
        public void TurnSignAndYaw()
        {
            Assert.That(ScanCoverage.YawDeg(new V3(0, 0, -1)), Is.EqualTo(0).Within(1e-12));
            Assert.That(ScanCoverage.YawDeg(new V3(1, 0, 0)), Is.EqualTo(90).Within(1e-12));
            // Covered everywhere but the sector to the left (−45°): looking at 0 → turn left 45°.
            var cov = new ScanCoverageResult();
            for (int k = 0; k < 8; k++) cov.Sectors.Add(new SectorCoverage { YawDeg = k <= 4 ? k * 45 : k * 45 - 360, Views = 3, Near = true, Far = k != 7 });
            var here = new CameraView(LightSh.CamFromMap(new V3(1, 0, 0), new V3(0, 1, 0), new V3(0, 0, -1)), new V3(0, 1.4, 0));
            var h = ScanCoverage.Hint(cov, here);
            Assert.That(h.Kind, Is.EqualTo(ScanHintKind.TurnLeft));
            Assert.That(h.TurnDeg, Is.EqualTo(-45).Within(1e-9));
            Assert.That(h.Sector, Is.EqualTo(7));
        }
    }
}
