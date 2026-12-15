using System;
using System.IO;
using System.Linq;
using System.Text.Json;
using ArMap.Sdk;
using NUnit.Framework;

namespace ArMap.Sdk.Tests
{
    /// <summary>The C# light estimator, SH and shadow helpers against the TypeScript reference (sdk/vectors/light-v0.json).</summary>
    public class LightVectorTests
    {
        private static string File_()
        {
            var d = new DirectoryInfo(TestContext.CurrentContext.TestDirectory);
            while (d != null && !File.Exists(Path.Combine(d.FullName, "sdk", "vectors", "light-v0.json"))) d = d.Parent;
            return Path.Combine(d?.FullName ?? throw new FileNotFoundException("sdk/vectors/light-v0.json"), "sdk", "vectors", "light-v0.json");
        }
        private static readonly JsonElement Root = JsonDocument.Parse(File.ReadAllText(File_())).RootElement;
        private static readonly int W = Root.GetProperty("width").GetInt32(), H = Root.GetProperty("height").GetInt32();
        private static readonly double Hfov = Root.GetProperty("hfovDeg").GetDouble();

        private static double[] Arr(JsonElement e) => e.EnumerateArray().Select(x => x.GetDouble()).ToArray();
        private static void Near(double a, double b, string what, double tol = 1e-7) => Assert.That(Math.Abs(a - b), Is.LessThanOrEqualTo(tol), $"{what}: {a} vs {b}");

        private static (double T, double[] R, byte[] Rgba)[] Frames() => Root.GetProperty("frames").EnumerateArray()
            .Select(f => (f.GetProperty("t").GetDouble(), Arr(f.GetProperty("R")), Convert.FromBase64String(f.GetProperty("rgba").GetString()))).ToArray();

        private static byte[] FlipRows(byte[] rgba)
        {
            var o = new byte[rgba.Length];
            for (int y = 0; y < H; y++) Array.Copy(rgba, 4 * W * y, o, 4 * W * (H - 1 - y), 4 * W);
            return o;
        }

        private static void Check(LightEstimate e, JsonElement w)
        {
            Near(e.Intensity, w.GetProperty("intensity").GetDouble(), "intensity");
            var c = Arr(w.GetProperty("color"));
            for (int i = 0; i < 3; i++) Near(e.Color[i], c[i], "color " + i);
            Near(e.Coverage, w.GetProperty("coverage").GetDouble(), "coverage");
            Assert.That(e.Frames, Is.EqualTo(w.GetProperty("frames").GetInt32()));
            var m = w.GetProperty("main");
            if (m.ValueKind == JsonValueKind.Null) Assert.That(e.Main, Is.Null);
            else
            {
                Assert.That(e.Main, Is.Not.Null);
                var d = Arr(m.GetProperty("dir"));
                Near(e.Main.Dir.X, d[0], "dir x"); Near(e.Main.Dir.Y, d[1], "dir y"); Near(e.Main.Dir.Z, d[2], "dir z");
                Near(e.Main.Contrast, m.GetProperty("contrast").GetDouble(), "contrast", 1e-6);
                Near(e.Main.Confidence, m.GetProperty("confidence").GetDouble(), "confidence");
            }
            void Sh(double[,] got, string key)
            {
                var rows = w.GetProperty(key).EnumerateArray().Select(Arr).ToArray();
                for (int k = 0; k < 9; k++) for (int ch = 0; ch < 3; ch++) Near(got[k, ch], rows[k][ch], $"{key}[{k},{ch}]");
            }
            Sh(e.Environment, "environment");
            Sh(LightSh.Irradiance(e.Environment), "irradiance");
            Sh(LightSh.ToLeftHanded(e.Environment), "environmentLH");

            var s = LightShadow.Settings(e);
            var ws = w.GetProperty("shadow");
            var sd = Arr(ws.GetProperty("shineDir"));
            Near(s.ShineDir.X, sd[0], "shine x"); Near(s.ShineDir.Y, sd[1], "shine y"); Near(s.ShineDir.Z, sd[2], "shine z");
            Near(s.Strength, ws.GetProperty("strength").GetDouble(), "strength");
            Near(s.Softness, ws.GetProperty("softness").GetDouble(), "softness");
            Assert.That(s.Directional, Is.EqualTo(ws.GetProperty("directional").GetBoolean()));
            var box = Root.GetProperty("shadowBox");
            var mn = Arr(box.GetProperty("min")); var mx = Arr(box.GetProperty("max"));
            var floor = LightShadow.FloorShadow(LightShadow.BoxCorners(new V3(mn[0], mn[1], mn[2]), new V3(mx[0], mx[1], mx[2])), s.ShineDir, 0, box.GetProperty("growM").GetDouble());
            var wf = ws.GetProperty("floor").EnumerateArray().Select(Arr).ToArray();
            Assert.That(floor.Count, Is.EqualTo(wf.Length));
            for (int i = 0; i < wf.Length; i++) { Near(floor[i].X, wf[i][0], "floor x " + i); Near(floor[i].Z, wf[i][1], "floor z " + i); }
        }

        [TestCase(false)]
        [TestCase(true)]
        public void LookingAroundFindsTheWindow(bool bottomUp)
        {
            var est = new LightEstimator();
            foreach (var f in Frames()) est.Push(bottomUp ? FlipRows(f.Rgba) : f.Rgba, W, H, f.T, f.R, Hfov, bottomUp);
            var e = est.Estimate();
            Check(e, Root.GetProperty("posed"));
            Assert.That(e.Main, Is.Not.Null);
            // SH and its samples agree: brighter toward the light than away.
            var toward = LightSh.Evaluate(e.Environment, e.Main.Dir)[0];
            var away = LightSh.Evaluate(e.Environment, -e.Main.Dir)[0];
            Assert.That(toward, Is.GreaterThan(away));
        }

        [Test]
        public void WithoutPosesOnlyAmbient()
        {
            var est = new LightEstimator();
            var w = Root.GetProperty("ambientOnly");
            foreach (var f in Frames().Take(w.GetProperty("pushed").GetInt32())) est.Push(f.Rgba, W, H, f.T, (double[])null, Hfov);
            Check(est.Estimate(), w);
        }

        [Test]
        public void QuaternionOverloadMatchesMatrix()
        {
            var a = new LightEstimator();
            var b = new LightEstimator();
            foreach (var f in Frames())
            {
                a.Push(f.Rgba, W, H, f.T, f.R, Hfov);
                b.Push(f.Rgba, W, H, f.T, new RigidPose(new V3(0, 0, 0), QuatOf(f.R)), Hfov);
            }
            var ea = a.Estimate(); var eb = b.Estimate();
            Near(ea.Main.Dir.X, eb.Main.Dir.X, "x", 1e-6); Near(ea.Main.Dir.Y, eb.Main.Dir.Y, "y", 1e-6); Near(ea.Main.Dir.Z, eb.Main.Dir.Z, "z", 1e-6);
            for (int k = 0; k < 9; k++) Near(ea.Environment[k, 0], eb.Environment[k, 0], "sh " + k, 1e-6);
        }

        [Test]
        public void RejectsBadInput()
        {
            var est = new LightEstimator();
            Assert.Throws<ArgumentNullException>(() => est.Push(null, 2, 2, 0));
            Assert.Throws<ArgumentException>(() => est.Push(new byte[8], 2, 2, 0));
            Assert.Throws<ArgumentException>(() => est.Push(new byte[16], 2, 2, 0, new double[4]));
        }

        [Test]
        public void CamFromMapRowsAreRightDownForward()
        {
            // A camera looking along map −Z (forward), up +Y: CV rows right (1,0,0), down (0,−1,0), forward (0,0,−1).
            var R = LightSh.CamFromMap(new V3(1, 0, 0), new V3(0, 1, 0), new V3(0, 0, -1));
            Assert.That(R, Is.EqualTo(new double[] { 1, 0, 0, 0, -1, 0, 0, 0, -1 }));
        }

        private static Q4 QuatOf(double[] m)
        {
            double tr = m[0] + m[4] + m[8];
            if (tr > 0)
            {
                double s = Math.Sqrt(tr + 1) * 2;
                return new Q4((m[7] - m[5]) / s, (m[2] - m[6]) / s, (m[3] - m[1]) / s, 0.25 * s);
            }
            if (m[0] > m[4] && m[0] > m[8])
            {
                double s = Math.Sqrt(1 + m[0] - m[4] - m[8]) * 2;
                return new Q4(0.25 * s, (m[1] + m[3]) / s, (m[2] + m[6]) / s, (m[7] - m[5]) / s);
            }
            if (m[4] > m[8])
            {
                double s = Math.Sqrt(1 + m[4] - m[0] - m[8]) * 2;
                return new Q4((m[1] + m[3]) / s, 0.25 * s, (m[5] + m[7]) / s, (m[2] - m[6]) / s);
            }
            double s2 = Math.Sqrt(1 + m[8] - m[0] - m[4]) * 2;
            return new Q4((m[2] + m[6]) / s2, (m[5] + m[7]) / s2, 0.25 * s2, (m[3] - m[1]) / s2);
        }
    }
}
