using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using ArMap.Sdk;
using NUnit.Framework;

namespace ArMap.Sdk.Tests
{
    /// <summary>The C# room arrangement against the TypeScript reference (sdk/vectors/room-arrange-v0.json).</summary>
    public class RoomArrangeVectorTests
    {
        private static string File_()
        {
            var d = new DirectoryInfo(TestContext.CurrentContext.TestDirectory);
            while (d != null && !File.Exists(Path.Combine(d.FullName, "sdk", "vectors", "room-arrange-v0.json"))) d = d.Parent;
            return Path.Combine(d?.FullName ?? throw new FileNotFoundException("sdk/vectors/room-arrange-v0.json"), "sdk", "vectors", "room-arrange-v0.json");
        }
        private static readonly JsonElement Root = JsonDocument.Parse(File.ReadAllText(File_())).RootElement;
        private static RoomGeometry Room(string name) => RoomGeometry.FromJson(Root.GetProperty("rooms").GetProperty(name).GetRawText());

        private static RoomArrange.Kind KindOf(string s) => (RoomArrange.Kind)Enum.Parse(typeof(RoomArrange.Kind), s, true);
        private static string Name(RoomArrange.SkipReason r) => r switch
        {
            RoomArrange.SkipReason.NoFloor => "no-floor",
            RoomArrange.SkipReason.NoSpace => "no-space",
            RoomArrange.SkipReason.Walkway => "walkway",
            _ => "skipped",
        };

        private static List<RoomArrange.Item> Items() => Items(Root.GetProperty("items"));
        private static List<RoomArrange.Item> Items(JsonElement list) => list.EnumerateArray().Select(e =>
        {
            var s = e.GetProperty("size").EnumerateArray().Select(x => x.GetDouble()).ToArray();
            return new RoomArrange.Item
            {
                Id = e.GetProperty("id").GetString(),
                Width = s[0], Height = s[1], Depth = s[2],
                Kind = e.TryGetProperty("kind", out var k) ? KindOf(k.GetString()) : RoomArrange.Kind.Floor,
                FrontClearM = e.TryGetProperty("frontClearM", out var f) ? f.GetDouble() : 0,
                Priority = e.TryGetProperty("priority", out var p) ? p.GetDouble() : 0,
            };
        }).ToList();

        private static RoomArrange.Options Opts(JsonElement o)
        {
            var r = new RoomArrange.Options();
            foreach (var p in o.EnumerateObject())
            {
                switch (p.Name)
                {
                    case "keepReachable": r.KeepReachable = p.Value.EnumerateArray().Select(a => (a[0].GetDouble(), a[1].GetDouble())).ToList(); break;
                    case "unknown": r.Unknown = (RoomArrange.UnknownFloor)Enum.Parse(typeof(RoomArrange.UnknownFloor), p.Value.GetString(), true); break;
                    case "handedness": r.Handedness = p.Value.GetString() == "lh" ? Handedness.Left : Handedness.Right; break;
                    case "walkwayM": r.WalkwayM = p.Value.GetDouble(); break;
                    case "spacingM": r.SpacingM = p.Value.GetDouble(); break;
                    case "wallGapM": r.WallGapM = p.Value.GetDouble(); break;
                    case "stepM": r.StepM = p.Value.GetDouble(); break;
                    case "pickBest": r.PickBest = p.Value.GetInt32(); break;
                    case "hints":
                        r.Hints = p.Value.EnumerateArray().Select(h => new RoomArrange.Hint
                        {
                            Id = h.GetProperty("id").GetString(),
                            Kind = h.TryGetProperty("kind", out var k) ? KindOf(k.GetString()) : (RoomArrange.Kind?)null,
                            Wall = h.TryGetProperty("wall", out var w) ? w.GetInt32() : (int?)null,
                            Near = h.TryGetProperty("near", out var n) ? n.GetString() : null,
                            Face = h.TryGetProperty("face", out var f) ? f.GetString() : null,
                            Skip = h.TryGetProperty("skip", out var s) ? s.GetBoolean() : (bool?)null,
                            Order = h.TryGetProperty("order", out var od) ? od.GetDouble() : (double?)null,
                        }).ToList();
                        break;
                    default: throw new InvalidOperationException("option " + p.Name);
                }
            }
            return r;
        }

        private static void Near(double a, double b, string what, double tol = 1e-7) => Assert.That(Math.Abs(a - b), Is.LessThanOrEqualTo(tol), $"{what}: {a} vs {b}");

        public static IEnumerable<string> Cases() => Root.GetProperty("cases").EnumerateArray().Select(c => c.GetProperty("name").GetString());

        [TestCaseSource(nameof(Cases))]
        public void Arrange(string name)
        {
            var c = Root.GetProperty("cases").EnumerateArray().First(x => x.GetProperty("name").GetString() == name);
            var got = RoomArrange.Arrange(Room(c.GetProperty("room").GetString()), c.TryGetProperty("items", out var own) ? Items(own) : Items(), Opts(c.GetProperty("options")));
            var want = c.GetProperty("expected");
            var wp = want.GetProperty("placed").EnumerateArray().ToArray();
            Assert.That(got.Placed.Select(p => p.Id), Is.EqualTo(wp.Select(p => p.GetProperty("id").GetString())));
            for (int i = 0; i < wp.Length; i++)
            {
                var w = wp[i];
                var g = got.Placed[i];
                Assert.That(g.Kind, Is.EqualTo(KindOf(w.GetProperty("kind").GetString())), g.Id);
                var pos = w.GetProperty("position").EnumerateArray().Select(x => x.GetDouble()).ToArray();
                Near(g.Position.X, pos[0], g.Id + " x"); Near(g.Position.Y, pos[1], g.Id + " y"); Near(g.Position.Z, pos[2], g.Id + " z");
                Near(g.YawRad, w.GetProperty("yawRad").GetDouble(), g.Id + " yaw");
                var q = w.GetProperty("rotation").EnumerateArray().Select(x => x.GetDouble()).ToArray();
                Near(g.Rotation.Y, q[1], g.Id + " qy"); Near(g.Rotation.W, q[3], g.Id + " qw");
                var fp = w.GetProperty("footprint").EnumerateArray().ToArray();
                for (int k = 0; k < 4; k++) { Near(g.Footprint[k].X, fp[k][0].GetDouble(), g.Id + " fx"); Near(g.Footprint[k].Z, fp[k][1].GetDouble(), g.Id + " fz"); }
                var wall = w.GetProperty("wall");
                Assert.That(g.Wall, Is.EqualTo(wall.ValueKind == JsonValueKind.Null ? (int?)null : wall.GetInt32()), g.Id + " wall");
                Near(g.UnknownShare, w.GetProperty("unknownShare").GetDouble(), g.Id + " unknown");
            }
            Assert.That(got.Skipped.Select(s => s.Id + ":" + Name(s.Reason)), Is.EqualTo(want.GetProperty("skipped").EnumerateArray().Select(s => s.GetProperty("id").GetString() + ":" + s.GetProperty("reason").GetString())));
            Near(got.WalkableBeforeM2, want.GetProperty("walkableM2").GetProperty("before").GetDouble(), "before");
            Near(got.WalkableAfterM2, want.GetProperty("walkableM2").GetProperty("after").GetDouble(), "after");
        }

        [Test]
        public void Prompts()
        {
            foreach (var p in Root.GetProperty("prompts").EnumerateArray())
                Assert.That(RoomArrange.Prompt(Room(p.GetProperty("room").GetString()), Items(), p.GetProperty("style").GetString()), Is.EqualTo(p.GetProperty("expected").GetString()));
        }

        [Test]
        public void Answers()
        {
            var g = Room("bedroom");
            foreach (var a in Root.GetProperty("answers").EnumerateArray())
            {
                var (hints, warnings) = RoomArrange.ParseHints(a.GetProperty("text").GetString(), Items(), g);
                var want = a.GetProperty("expected");
                Assert.That(warnings, Is.EqualTo(want.GetProperty("warnings").EnumerateArray().Select(x => x.GetString())));
                var wh = want.GetProperty("hints").EnumerateArray().ToArray();
                Assert.That(hints.Count, Is.EqualTo(wh.Length));
                for (int i = 0; i < wh.Length; i++)
                {
                    var w = wh[i];
                    var h = hints[i];
                    Assert.That(h.Id, Is.EqualTo(w.GetProperty("id").GetString()));
                    Assert.That(h.Kind, Is.EqualTo(w.TryGetProperty("kind", out var k) ? KindOf(k.GetString()) : (RoomArrange.Kind?)null));
                    Assert.That(h.Wall, Is.EqualTo(w.TryGetProperty("wall", out var wl) ? wl.GetInt32() : (int?)null));
                    Assert.That(h.Near, Is.EqualTo(w.TryGetProperty("near", out var n) ? n.GetString() : null));
                    Assert.That(h.Face, Is.EqualTo(w.TryGetProperty("face", out var f) ? f.GetString() : null));
                    Assert.That(h.Skip, Is.EqualTo(w.TryGetProperty("skip", out var s) ? s.GetBoolean() : (bool?)null));
                    Assert.That(h.Order, Is.EqualTo(w.TryGetProperty("order", out var o) ? o.GetDouble() : (double?)null));
                }
            }
        }

        [Test]
        public void NoGridSkipsEverything()
        {
            var g = RoomGeometry.FromJson("{\"version\":\"room-geometry-v0\",\"floor\":null,\"ceiling\":null,\"walls\":[],\"obstacles\":[],\"grid\":null}");
            var r = RoomArrange.Arrange(g, Items());
            Assert.That(r.Placed, Is.Empty);
            Assert.That(r.Skipped.All(s => s.Reason == RoomArrange.SkipReason.NoFloor), Is.True);
        }
    }
}
