using System;
using System.IO;
using System.Linq;
using System.Text.Json;
using ArMap.Sdk;
using NUnit.Framework;

namespace ArMap.Sdk.Tests
{
    /// <summary>The C# geo-alignment against the TypeScript reference (sdk/vectors/geo-align-v0.json).</summary>
    public class GeoVectorTests
    {
        private static string File_()
        {
            var d = new DirectoryInfo(TestContext.CurrentContext.TestDirectory);
            while (d != null && !File.Exists(Path.Combine(d.FullName, "sdk", "vectors", "geo-align-v0.json"))) d = d.Parent;
            return Path.Combine(d?.FullName ?? throw new FileNotFoundException("sdk/vectors/geo-align-v0.json"), "sdk", "vectors", "geo-align-v0.json");
        }
        private static readonly JsonElement Root = JsonDocument.Parse(File.ReadAllText(File_())).RootElement;
        private static double[] Arr(JsonElement e) => e.EnumerateArray().Select(x => x.GetDouble()).ToArray();
        private static V3 V(JsonElement e) { var a = Arr(e); return new V3(a[0], a[1], a[2]); }
        private static double? Opt(JsonElement o, string k) => o.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetDouble() : (double?)null;
        private static void Near(double a, double b, string what, double tol = 1e-6) => Assert.That(Math.Abs(a - b), Is.LessThanOrEqualTo(tol), $"{what}: {a} vs {b}");

        private static string Reason(GeoAlignFailure f) => f switch
        {
            GeoAlignFailure.TooFewFixes => "too-few-fixes", GeoAlignFailure.SpanTooSmall => "span-too-small", GeoAlignFailure.InvalidFix => "invalid-fix", _ => "",
        };
        private static string From(GeoHeadingSource s) => s switch { GeoHeadingSource.Gps => "gps", GeoHeadingSource.Compass => "compass", _ => "gps+compass" };

        public static string[] Names() => Root.GetProperty("cases").EnumerateArray().Select(c => c.GetProperty("name").GetString()).ToArray();

        [TestCaseSource(nameof(Names))]
        public void Case(string name)
        {
            var c = Root.GetProperty("cases").EnumerateArray().First(x => x.GetProperty("name").GetString() == name);
            var fixes = c.GetProperty("fixes").EnumerateArray().Select(f => new GeoFix
            {
                LatDeg = f.GetProperty("latDeg").GetDouble(), LonDeg = f.GetProperty("lonDeg").GetDouble(), AltM = Opt(f, "altM"),
                AccuracyM = f.GetProperty("accuracyM").GetDouble(), AltAccuracyM = Opt(f, "altAccuracyM"), MapPos = V(f.GetProperty("mapPos")),
            }).ToList();
            var compass = c.GetProperty("compass").EnumerateArray().Select(s => new CompassSample
            {
                ForwardMap = V(s.GetProperty("forwardMap")), HeadingDeg = s.GetProperty("headingDeg").GetDouble(), SigmaDeg = s.GetProperty("sigmaDeg").GetDouble(),
            }).ToList();
            var o = new GeoAlignOptions();
            if (c.TryGetProperty("options", out var oo))
            {
                if (Opt(oo, "minSpanM") is double ms) o.MinSpanM = ms;
                if (Opt(oo, "outlierSigma") is double os) o.OutlierSigma = os;
            }
            var r = GeoAlign.Align(fixes, compass, o);
            var w = c.GetProperty("expect");
            Assert.That(r.Ok, Is.EqualTo(w.GetProperty("ok").GetBoolean()));
            if (!r.Ok) { Assert.That(Reason(r.Failure), Is.EqualTo(w.GetProperty("reason").GetString())); return; }
            var a = r.Alignment;
            var wa = w.GetProperty("alignment");
            var origin = wa.GetProperty("origin");
            Assert.That(a.OriginLatDeg, Is.EqualTo(origin.GetProperty("latDeg").GetDouble()));
            Assert.That(a.OriginAltM, Is.EqualTo(origin.GetProperty("altM").GetDouble()));
            Near(a.YawRad, wa.GetProperty("yawRad").GetDouble(), "yaw", 1e-8);
            var t = wa.GetProperty("t").EnumerateArray().ToArray();
            Near(a.East, t[0].GetDouble(), "east"); Near(a.North, t[1].GetDouble(), "north");
            if (t[2].ValueKind == JsonValueKind.Null) Assert.That(a.Up, Is.Null); else Near(a.Up.Value, t[2].GetDouble(), "up");
            Near(a.SigmaYawDeg, wa.GetProperty("sigmaYawDeg").GetDouble(), "σyaw");
            Near(a.SigmaPosM, wa.GetProperty("sigmaPosM").GetDouble(), "σpos");
            var su = wa.GetProperty("sigmaUpM");
            if (su.ValueKind == JsonValueKind.Null) Assert.That(a.SigmaUpM, Is.Null); else Near(a.SigmaUpM.Value, su.GetDouble(), "σup");
            Assert.That(From(a.HeadingFrom), Is.EqualTo(wa.GetProperty("headingFrom").GetString()));
            Assert.That(a.FixesUsed, Is.EqualTo(wa.GetProperty("fixesUsed").GetInt32()));
            Assert.That(a.FixesDropped, Is.EqualTo(wa.GetProperty("fixesDropped").GetInt32()));
            Near(a.SpanM, wa.GetProperty("spanM").GetDouble(), "span");
            Near(a.RmsM, wa.GetProperty("rmsM").GetDouble(), "rms");

            var pts = new[] { new V3(0, 0, 0), new V3(5, 1, -7), new V3(-3, 0.5, 12) };
            var enu = w.GetProperty("enu").EnumerateArray().ToArray();
            var back = w.GetProperty("back").EnumerateArray().ToArray();
            var sig = Arr(w.GetProperty("sigma"));
            for (int i = 0; i < pts.Length; i++)
            {
                var e = GeoAlign.EnuFromMap(a, pts[i]);
                var we = enu[i].EnumerateArray().ToArray();
                Near(e.X, we[0].GetDouble(), "e " + i); Near(e.Y, we[1].GetDouble(), "n " + i);
                if (we[2].ValueKind == JsonValueKind.Null) Assert.That(double.IsNaN(e.Z)); else Near(e.Z, we[2].GetDouble(), "u " + i);
                var m = GeoAlign.MapFromEnu(a, new V3(pts[i].X + 100, pts[i].Z - 50, pts[i].Y + 860));
                var wb = Arr(back[i]);
                Near(m.X, wb[0], "bx " + i); Near(m.Y, wb[1], "by " + i); Near(m.Z, wb[2], "bz " + i);
                Near(GeoAlign.PointSigmaM(a, pts[i]), sig[i], "σ " + i);
            }
            var nn = GeoAlign.NorthInMap(a);
            var wn = Arr(w.GetProperty("north"));
            Near(nn.X, wn[0], "north x"); Near(nn.Y, wn[1], "north y"); Near(nn.Z, wn[2], "north z");
        }

        [Test]
        public void MapEnuRoundTrip()
        {
            var a = new GeoAlignment { YawRad = 0.7, East = 12, North = -30, Up = 3 };
            var p = new V3(4, 1.5, -9);
            var q = GeoAlign.MapFromEnu(a, GeoAlign.EnuFromMap(a, p));
            Near(q.X, p.X, "x", 1e-12); Near(q.Y, p.Y, "y", 1e-12); Near(q.Z, p.Z, "z", 1e-12);
        }
    }
}
