using System;
using System.Linq;
using System.Threading.Tasks;
using ArMap.Sdk;
using NUnit.Framework;

namespace ArMap.Sdk.Tests
{
    /// <summary>
    /// HttpAnchorTransport + HttpSpatialSyncClient + MarkerSpatialSession against a real map server. Skipped unless
    /// ARMAP_LIVE_SERVER holds the JSON fixture {url, owner, reader, spaceId, mapId, frameId, revision, generation}
    /// of a published empty map (owner = space owner, reader = space reader), e.g. from a local Postgres + server.
    /// </summary>
    public class LiveServerTests
    {
        [Test]
        public async Task EditsAndSyncAgainstTheRealServer()
        {
            var raw = Environment.GetEnvironmentVariable("ARMAP_LIVE_SERVER");
            if (string.IsNullOrEmpty(raw))
            {
                // CI sets ARMAP_REQUIRE_LIVE=1 so that a missing fixture fails instead of skipping.
                if (Environment.GetEnvironmentVariable("ARMAP_REQUIRE_LIVE") == "1") Assert.Fail("ARMAP_REQUIRE_LIVE=1 but ARMAP_LIVE_SERVER is not set");
                Assert.Ignore("ARMAP_LIVE_SERVER not set");
            }
            var f = (System.Collections.Generic.Dictionary<string, object>)StrictJson.Parse(raw);
            string S(string k) => (string)f[k];
            var ctx = new MapContext(S("spaceId"), S("mapId"), S("frameId"), S("revision"), (long)(double)f["generation"]);
            MarkerSpatialSession Session(string token) => new MarkerSpatialSession(ctx,
                new HttpAnchorTransport(S("url"), ctx, ct => Task.FromResult(token)),
                new HttpSpatialSyncClient(S("url"), ctx, ct => Task.FromResult(token)), true);

            var owner = Session(S("owner"));
            var reader = Session(S("reader"));
            var a = await owner.CreateAnchorAsync(new AnchorCreate { Pose = new RigidPose(new V3(1, 0, 0), Q4.Identity), IdempotencyKey = "cs-a" });
            var b = await owner.CreateAnchorAsync(new AnchorCreate { Pose = new RigidPose(new V3(0, 0, 2), Q4.Identity), IdempotencyKey = "cs-b" });
            var first = await reader.SyncAnchorsAsync();
            Assert.That(first.Status, Is.EqualTo(AnchorSyncStatus.Ready));
            Assert.That(first.Anchors.Select(x => x.Id).OrderBy(x => x, StringComparer.Ordinal), Is.EqualTo(new[] { a.Id, b.Id }.OrderBy(x => x, StringComparer.Ordinal)));

            var moved = await owner.UpdateAnchorAsync(a.Id, new AnchorUpdate { AnchorVersion = a.AnchorVersion, Pose = new RigidPose(new V3(1, 0, 1), Q4.Identity) });
            Assert.That(moved.AnchorVersion, Is.EqualTo("2"));
            var stale = Assert.ThrowsAsync<SdkException>(() => owner.UpdateAnchorAsync(a.Id, new AnchorUpdate { AnchorVersion = "1", Pose = Poses.Identity }));
            Assert.That((stale.Code, stale.Reason), Is.EqualTo((SdkErrorCode.Conflict, (ConflictReason?)ConflictReason.StaleVersion)));
            await owner.DeleteAnchorAsync(b.Id, b.AnchorVersion);
            Assert.That(Assert.ThrowsAsync<SdkException>(() => reader.UpdateAnchorAsync(a.Id, new AnchorUpdate { AnchorVersion = "2", Pose = Poses.Identity })).Code, Is.EqualTo(SdkErrorCode.Unauthorized));

            var second = await reader.SyncAnchorsAsync();
            Assert.That(second.Anchors.Single().Id, Is.EqualTo(a.Id));
            Assert.That(second.Anchors.Single().AnchorVersion, Is.EqualTo("2"));
            Assert.That(second.Anchors.Single().Pose.Transform.T, Is.EqualTo(new V3(1, 0, 1)));
            await owner.StopAsync();
            await reader.StopAsync();
        }
    }
}
