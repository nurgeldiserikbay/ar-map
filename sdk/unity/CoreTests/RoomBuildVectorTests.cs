using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using ArMap.Sdk;
using NUnit.Framework;

namespace ArMap.Sdk.Tests
{
    /// <summary>C# RoomBuilder / RoomSummary against the TypeScript buildRoomGeometry (sdk/vectors/room-build-v0.json).</summary>
    public class RoomBuildVectorTests
    {
        private static JsonElement Root()
        {
            var d = new DirectoryInfo(TestContext.CurrentContext.TestDirectory);
            while (d != null && !File.Exists(Path.Combine(d.FullName, "sdk", "vectors", "room-build-v0.json"))) d = d.Parent;
            if (d == null) throw new FileNotFoundException("sdk/vectors/room-build-v0.json");
            return JsonDocument.Parse(File.ReadAllText(Path.Combine(d.FullName, "sdk", "vectors", "room-build-v0.json"))).RootElement;
        }

        public static IEnumerable<string> Cases() => Root().GetProperty("cases").EnumerateArray().Select(c => c.GetProperty("name").GetString());

        private static JsonElement Case(string name) => Root().GetProperty("cases").EnumerateArray().First(c => c.GetProperty("name").GetString() == name);
        private static double[] Arr(JsonElement e) => e.EnumerateArray().Select(x => x.GetDouble()).ToArray();
        private static void Near(double a, double b, string what, double tol = 1e-6) => Assert.That(Math.Abs(a - b), Is.LessThanOrEqualTo(tol), $"{what}: {a} vs {b}");

        private static RoomGeometry BuildCase(JsonElement c)
        {
            var pts = c.GetProperty("points").EnumerateArray().Select(p =>
            {
                var a = Arr(p);
                return new RoomBuilder.MapPoint(new V3(a[0], a[1], a[2]), (int)a[3]);
            }).ToList();
            var o = new RoomBuilder.Options();
            var oj = c.GetProperty("options");
            if (oj.TryGetProperty("floorY", out var fy)) o.FloorY = fy.ValueKind == JsonValueKind.Null ? (double?)null : fy.GetDouble();
            if (oj.TryGetProperty("cellM", out var cm)) o.CellM = cm.GetDouble();
            if (oj.TryGetProperty("seed", out var sd)) o.Seed = sd.GetUInt32();
            if (oj.TryGetProperty("minSeen", out var ms)) o.MinSeen = ms.GetInt32();
            return RoomBuilder.Build(pts, o);
        }

        [TestCaseSource(nameof(Cases))]
        public void Geometry(string name)
        {
            var c = Case(name);
            var e = c.GetProperty("expected");
            var g = BuildCase(c);
            Assert.That(g.PointsUsed, Is.EqualTo(e.GetProperty("points").GetProperty("used").GetInt32()));
            Assert.That(g.PointsTotal, Is.EqualTo(e.GetProperty("points").GetProperty("total").GetInt32()));
            var f = e.GetProperty("floor");
            Near(g.FloorY.Value, f.GetProperty("y").GetDouble(), "floor");
            Assert.That(g.FloorPoints, Is.EqualTo(f.GetProperty("points").GetInt32()));
            var ce = e.GetProperty("ceiling");
            Near(g.CeilingY.Value, ce.GetProperty("y").GetDouble(), "ceiling");
            Assert.That(g.CeilingPoints, Is.EqualTo(ce.GetProperty("points").GetInt32()));

            var walls = e.GetProperty("walls").EnumerateArray().ToArray();
            Assert.That(g.Walls.Count, Is.EqualTo(walls.Length), "walls");
            for (int i = 0; i < walls.Length; i++)
            {
                var w = walls[i];
                var gw = g.Walls[i];
                var n = Arr(w.GetProperty("normal"));
                var a = Arr(w.GetProperty("from"));
                var b = Arr(w.GetProperty("to"));
                Near(gw.NormalX, n[0], "nx"); Near(gw.NormalZ, n[1], "nz"); Near(gw.D, w.GetProperty("d").GetDouble(), "d");
                Near(gw.FromX, a[0], "fromX"); Near(gw.FromZ, a[1], "fromZ"); Near(gw.ToX, b[0], "toX"); Near(gw.ToZ, b[1], "toZ");
                Near(gw.YMin, w.GetProperty("yMin").GetDouble(), "yMin"); Near(gw.YMax, w.GetProperty("yMax").GetDouble(), "yMax");
                Near(gw.RmsM, w.GetProperty("rmsM").GetDouble(), "rms");
                Assert.That(gw.Points, Is.EqualTo(w.GetProperty("points").GetInt32()), "wall points");
            }
            var obs = e.GetProperty("obstacles").EnumerateArray().ToArray();
            Assert.That(g.Obstacles.Count, Is.EqualTo(obs.Length), "obstacles");
            for (int i = 0; i < obs.Length; i++)
            {
                var mn = Arr(obs[i].GetProperty("min"));
                var mx = Arr(obs[i].GetProperty("max"));
                var go = g.Obstacles[i];
                Near(go.Min.X, mn[0], "minX"); Near(go.Min.Y, mn[1], "minY"); Near(go.Min.Z, mn[2], "minZ");
                Near(go.Max.X, mx[0], "maxX"); Near(go.Max.Y, mx[1], "maxY"); Near(go.Max.Z, mx[2], "maxZ");
                Assert.That(go.Points, Is.EqualTo(obs[i].GetProperty("points").GetInt32()), "obstacle points");
            }
            var gr = e.GetProperty("grid");
            Near(g.Grid.CellM, gr.GetProperty("cellM").GetDouble(), "cell");
            Near(g.Grid.X0, gr.GetProperty("x0").GetDouble(), "x0");
            Near(g.Grid.Z0, gr.GetProperty("z0").GetDouble(), "z0");
            Assert.That(g.Grid.Cols, Is.EqualTo(gr.GetProperty("cols").GetInt32()));
            Assert.That(g.Grid.Rows, Is.EqualTo(gr.GetProperty("rows").GetInt32()));
            Assert.That(g.Grid.Cells.Select(x => (int)x).ToArray(), Is.EqualTo(gr.GetProperty("cells").EnumerateArray().Select(x => x.GetInt32()).ToArray()));
        }

        [TestCaseSource(nameof(Cases))]
        public void Summary(string name)
        {
            var c = Case(name);
            var e = c.GetProperty("summary");
            var s = RoomSummary.Of(BuildCase(c));
            Near(s.FloorY.Value, e.GetProperty("floorY").GetDouble(), "floorY");
            Near(s.HeightM.Value, e.GetProperty("heightM").GetDouble(), "height");
            Assert.That(s.SpansM.ToArray(), Is.EqualTo(Arr(e.GetProperty("spansM"))).Within(1e-9));
            var walls = e.GetProperty("walls").EnumerateArray().ToArray();
            Assert.That(s.Walls.Count, Is.EqualTo(walls.Length));
            for (int i = 0; i < walls.Length; i++)
            {
                Near(s.Walls[i].LengthM, walls[i].GetProperty("lengthM").GetDouble(), "length", 1e-9);
                Near(s.Walls[i].TopM, walls[i].GetProperty("topM").GetDouble(), "top", 1e-9);
                Near(s.Walls[i].RmsCm, walls[i].GetProperty("rmsCm").GetDouble(), "rmsCm", 1e-9);
            }
            var obs = e.GetProperty("obstacles").EnumerateArray().ToArray();
            Assert.That(s.Obstacles.Count, Is.EqualTo(obs.Length));
            for (int i = 0; i < obs.Length; i++)
            {
                var size = Arr(obs[i].GetProperty("size"));
                Near(s.Obstacles[i].SizeX, size[0], "sx", 1e-9); Near(s.Obstacles[i].SizeY, size[1], "sy", 1e-9); Near(s.Obstacles[i].SizeZ, size[2], "sz", 1e-9);
            }
            var gr = e.GetProperty("grid");
            Near(s.Free, gr.GetProperty("free").GetDouble(), "free", 1e-9);
            Near(s.Obstacle, gr.GetProperty("obstacle").GetDouble(), "obstacle", 1e-9);
            Near(s.Outside, gr.GetProperty("outside").GetDouble(), "outside", 1e-9);
            Near(s.Unknown, gr.GetProperty("unknown").GetDouble(), "unknown", 1e-9);
            Near(s.AreaM2, gr.GetProperty("areaM2").GetDouble(), "area", 1e-9);
        }

        [Test]
        public void FewPointsGiveEmptyGeometry()
        {
            var g = RoomBuilder.Build(new[] { new RoomBuilder.MapPoint(new V3(0, 0, 0)) });
            Assert.That(g.FloorY, Is.Null);
            Assert.That(g.Grid, Is.Null);
            Assert.That(g.PointsTotal, Is.EqualTo(1));
            Assert.Throws<SdkException>(() => RoomBuilder.Build(new RoomBuilder.MapPoint[0], new RoomBuilder.Options { CellM = 0 }));
        }
    }
}
