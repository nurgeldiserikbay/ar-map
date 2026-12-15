using System;
using System.IO;
using System.Linq;
using System.Text.Json;
using ArMap.Sdk;
using NUnit.Framework;

namespace ArMap.Sdk.Tests
{
    /// <summary>The C# room helpers against the TypeScript reference (sdk/vectors/room-geometry-v0.json).</summary>
    public class RoomVectorTests
    {
        private static string File_()
        {
            var d = new DirectoryInfo(TestContext.CurrentContext.TestDirectory);
            while (d != null && !File.Exists(Path.Combine(d.FullName, "sdk", "vectors", "room-geometry-v0.json"))) d = d.Parent;
            return Path.Combine(d?.FullName ?? throw new FileNotFoundException("sdk/vectors/room-geometry-v0.json"), "sdk", "vectors", "room-geometry-v0.json");
        }
        private static readonly string Text = File.ReadAllText(File_());
        private static readonly JsonElement Root = JsonDocument.Parse(Text).RootElement;
        private static readonly RoomGeometry G = RoomGeometry.FromJson(Root.GetProperty("geometry").GetRawText());

        private static double[] Arr(JsonElement e) => e.EnumerateArray().Select(x => x.GetDouble()).ToArray();
        private static void Near(double a, double b, string what, double tol = 1e-7) => Assert.That(Math.Abs(a - b), Is.LessThanOrEqualTo(tol), $"{what}: {a} vs {b}");

        [TestCase("rh", Handedness.Right)]
        [TestCase("lh", Handedness.Left)]
        public void Colliders(string key, Handedness h)
        {
            var want = Root.GetProperty("colliders_" + key).EnumerateArray().ToArray();
            var got = RoomShapes.Colliders(G, new RoomColliderOptions { Handedness = h });
            Assert.That(got.Count, Is.EqualTo(want.Length));
            for (int i = 0; i < got.Count; i++)
            {
                var w = want[i];
                Assert.That(got[i].Kind.ToString().ToLowerInvariant(), Is.EqualTo(w.GetProperty("kind").GetString()));
                var c = Arr(w.GetProperty("center"));
                var he = Arr(w.GetProperty("halfExtents"));
                var q = Arr(w.GetProperty("rotation"));
                Near(got[i].Center.X, c[0], "cx"); Near(got[i].Center.Y, c[1], "cy"); Near(got[i].Center.Z, c[2], "cz");
                Near(got[i].HalfExtents.X, he[0], "hx"); Near(got[i].HalfExtents.Y, he[1], "hy"); Near(got[i].HalfExtents.Z, he[2], "hz");
                Near(got[i].YawRad, w.GetProperty("yawRad").GetDouble(), "yaw");
                Near(got[i].Rotation.X, q[0], "qx"); Near(got[i].Rotation.Y, q[1], "qy"); Near(got[i].Rotation.Z, q[2], "qz"); Near(got[i].Rotation.W, q[3], "qw");
            }
        }

        [TestCase("rh", Handedness.Right)]
        [TestCase("lh", Handedness.Left)]
        public void Occluder(string key, Handedness h)
        {
            var w = Root.GetProperty("occluder_" + key);
            var m = RoomShapes.Occluder(G, new RoomOccluderOptions { Handedness = h });
            Assert.That(m.Walls, Is.EqualTo(w.GetProperty("walls").GetInt32()));
            Assert.That(m.Boxes, Is.EqualTo(w.GetProperty("boxes").GetInt32()));
            Assert.That(m.Indices, Is.EqualTo(w.GetProperty("indices").EnumerateArray().Select(x => x.GetInt32()).ToArray()));
            var p = Arr(w.GetProperty("positions"));
            Assert.That(m.Positions.Length, Is.EqualTo(p.Length));
            for (int i = 0; i < p.Length; i++) Near(m.Positions[i], p[i], "pos " + i, 1e-5);
        }

        [Test]
        public void FloorSpots()
        {
            foreach (var s in Root.GetProperty("floorSpot").EnumerateArray())
            {
                var got = G.FloorSpotAt(s.GetProperty("x").GetDouble(), s.GetProperty("z").GetDouble(), s.GetProperty("radiusM").GetDouble());
                Assert.That(got.ToString().ToLowerInvariant(), Is.EqualTo(s.GetProperty("expected").GetString()), s.GetRawText());
            }
        }

        [Test]
        public void InsideMatchesTheRoom()
        {
            var cs = RoomShapes.Colliders(G);
            string[] Hit(double x, double y, double z) => cs.Where(b => RoomShapes.Inside(b, new V3(x, y, z))).Select(b => b.Kind.ToString()).ToArray();
            Assert.That(Hit(2.95, 1, 0), Is.Empty);
            Assert.That(Hit(3.05, 1, 0), Is.EqualTo(new[] { "Wall" }));
            Assert.That(Hit(1.5, 0.5, -1.5), Is.EqualTo(new[] { "Obstacle" }));
            Assert.That(Hit(0, -0.05, 0), Is.EqualTo(new[] { "Floor" }));
        }

        [Test]
        public void RejectsBadGeometry()
        {
            Assert.Throws<SdkException>(() => RoomGeometry.FromJson("{\"version\":\"room-geometry-v1\"}"));
            Assert.Throws<SdkException>(() => RoomGeometry.FromJson("not json"));
            var text = JsonSerializer.Serialize(Root.GetProperty("geometry")); // compact
            Assert.Throws<SdkException>(() => RoomGeometry.FromJson(text.Replace("\"cols\":24", "\"cols\":25")));
            Assert.Throws<SdkException>(() => RoomGeometry.FromJson(text.Replace("\"walls\":[", "\"walls\":7,\"x\":[")));
        }
    }
}
