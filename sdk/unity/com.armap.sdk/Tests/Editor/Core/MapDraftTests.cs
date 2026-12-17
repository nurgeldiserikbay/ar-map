using System;
using System.Collections.Generic;
using ArMap.Sdk;
using NUnit.Framework;

namespace ArMap.Sdk.Tests
{
    public class MapDraftTests
    {
        /// <summary>Same words and hex as prototypes/visual-tracking descriptorToHex (checked against it).</summary>
        [Test]
        public void DescriptorHexMatchesTheWebEncoding()
        {
            var d = new uint[] { 0x01234567, 0x89abcdef, 0xdeadbeef, 0, 0xffffffff, 1, 0x80000000, 0x00ff00ff };
            const string hex = "67452301efcdab89efbeadde00000000ffffffff0100000000000080ff00ff00";
            Assert.That(MapDraft.DescriptorToHex(d), Is.EqualTo(hex));
            Assert.That(MapDraft.DescriptorFromHex(hex), Is.EqualTo(d));
            Assert.Throws<ArgumentException>(() => MapDraft.DescriptorFromHex(hex.ToUpperInvariant()));
            Assert.Throws<ArgumentException>(() => MapDraft.DescriptorFromHex(hex.Substring(2)));
        }

        private static MapLandmark L(double x, int seen, uint tag) => new MapLandmark(new V3(x, 0, -1), seen, true, new uint[] { tag, 0, 0, 0, 0, 0, 0, tag });

        [Test]
        public void DraftKeepsWellSeenPointsMostSeenFirst()
        {
            var map = new List<MapLandmark> { L(0.1, 2, 1), L(0.2, 9, 2), L(0.3, 5, 3), L(2000, 50, 4), L(0.5, 9, 5) };
            var o = new MapDraft.Options { SpaceId = "s", MapId = "m", FrameId = "f", MinSeen = 3 };
            var sel = MapDraft.Select(map, o);
            Assert.That(sel.ConvertAll(l => l.Descriptor[0]), Is.EqualTo(new uint[] { 2, 5, 3 }), "seen ≥ 3, inside ±1000 m, most seen first, ties in order");
            var json = MapDraft.ToJson(map, o);
            StringAssert.StartsWith("{\"schema\":1,\"spaceId\":\"s\",\"mapId\":\"m\",\"baseRevision\":null,\"frameId\":\"f\",\"convention\":\"RH_Y_UP\",\"producer\":\"device\",\"descriptorAlgorithm\":\"brief256-v1\",\"landmarks\":[", json);
            StringAssert.Contains("{\"id\":\"lm-0\",\"position\":[0.2,0,-1],\"descriptor\":\"02000000", json);
            StringAssert.Contains("\"observations\":9}", json);
        }

        [Test]
        public void BadIdsOrAnEmptyDraftAreRefused()
        {
            var map = new List<MapLandmark> { L(0.1, 5, 1) };
            Assert.Throws<ArgumentException>(() => MapDraft.ToJson(map, new MapDraft.Options { SpaceId = "a b", MapId = "m", FrameId = "f" }));
            Assert.Throws<ArgumentException>(() => MapDraft.ToJson(map, new MapDraft.Options { SpaceId = "s", MapId = "m", FrameId = "f", Producer = "phone" }));
            Assert.Throws<InvalidOperationException>(() => MapDraft.ToJson(map, new MapDraft.Options { SpaceId = "s", MapId = "m", FrameId = "f", MinSeen = 6 }));
            Assert.Throws<ArgumentException>(() => new MapLandmark(new V3(0, 0, 0), 1, false, new uint[7]));
        }
    }
}
