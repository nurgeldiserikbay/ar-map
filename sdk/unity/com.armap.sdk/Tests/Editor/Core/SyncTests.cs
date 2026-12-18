using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using ArMap.Sdk;
using NUnit.Framework;

namespace ArMap.Sdk.Tests
{
    /// <summary>
    /// Anchor edits and anchor sync in the Unity wrapper: HttpAnchorTransport PATCH/DELETE, HttpSpatialSyncClient
    /// (same cases as contracts/spatial-sync-client.test.mjs) and the Pump-driven loop of MarkerSpatialSession
    /// (same cases as sdk/web/test/sync.test.ts).
    /// </summary>
    public class SyncTests
    {
        private static readonly MapContext Ctx = new MapContext("s", "m", "f", "r", 1);
        private static readonly string Token = new string('x', 43);

        private static string Anchor(string id, string version = "1", string t = "[1,2,3]") =>
            "{\"schema\":2,\"convention\":\"RH_Y_UP\",\"spaceId\":\"s\",\"mapId\":\"m\",\"frameId\":\"f\",\"mapRevision\":\"r\",\"createdRevision\":\"r\",\"generation\":\"1\",\"anchorId\":\"" + id
            + "\",\"anchorVersion\":\"" + version + "\",\"t\":" + t + ",\"q\":[0,0,0,1],\"covariance6\":null}";
        private static string Feed(string cursor, string events = "", string status = "ok", bool hasMore = false, string generation = "1", string revision = "\"r\"") =>
            "{\"status\":\"" + status + "\",\"mapRevision\":" + revision + ",\"frameId\":\"f\",\"generation\":\"" + generation + "\",\"cursor\":\"" + cursor + "\",\"events\":[" + events + "],\"hasMore\":" + (hasMore ? "true" : "false") + "}";
        private static string Ev(string cursor, string id, string version, string kind) => "{\"cursor\":\"" + cursor + "\",\"anchorId\":\"" + id + "\",\"anchorVersion\":\"" + version + "\",\"kind\":\"" + kind + "\"}";

        /// <summary>Scripted server: each request must match the next (path+query, response).</summary>
        private sealed class Script : HttpMessageHandler
        {
            private readonly Queue<(string path, string body, int status)> _steps;
            public readonly List<(string method, string path, string body)> Seen = new List<(string, string, string)>();
            public Func<CancellationToken, Task> Gate;
            public Script(params (string path, string body, int status)[] steps) { _steps = new Queue<(string, string, int)>(steps); }
            public bool Done => _steps.Count == 0;
            protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage r, CancellationToken ct)
            {
                if (Gate != null) await Gate(ct);
                ct.ThrowIfCancellationRequested();
                var path = r.RequestUri.AbsolutePath.Replace("/v1/spaces/s/maps/m", "") + r.RequestUri.Query;
                Seen.Add((r.Method.Method, path, r.Content == null ? null : await r.Content.ReadAsStringAsync()));
                Assert.That(_steps.Count, Is.GreaterThan(0), "unexpected request " + path);
                var (want, body, status) = _steps.Dequeue();
                Assert.That(path, Is.EqualTo(want));
                return new HttpResponseMessage((HttpStatusCode)status) { Content = new StringContent(body) };
            }
        }

        private static (string, string, int) S(string path, string body, int status = 200) => (path, body, status);
        private static readonly (string, string, int) First = S("/changes", Feed("0", status: "reset"));
        private static readonly (string, string, int) List = S("/anchors?limit=50", "{\"anchors\":[" + Anchor("a") + "],\"cursor\":null}");
        private static (string, string, int) Poll(string cursor, string events = "", string status = "ok", string feedCursor = null, string generation = "1", string revision = "\"r\"")
            => S("/changes?generation=1&cursor=" + cursor + "&limit=50", Feed(feedCursor ?? cursor, events, status, false, generation, revision));
        private static HttpSpatialSyncClient Sync(Script h) => new HttpSpatialSyncClient("https://example.invalid", Ctx, ct => Task.FromResult(Token), h);

        // ---- HttpAnchorTransport edits ----

        [Test]
        public async Task UpdateAndDeleteAreCompareAndSetOnHeadAndVersion()
        {
            var h = new Script(S("/anchors/a", "{\"anchorId\":\"a\",\"anchorVersion\":\"2\",\"deleted\":false}"), S("/anchors/a", "{\"anchorId\":\"a\",\"anchorVersion\":\"3\",\"deleted\":true}"));
            var tr = new HttpAnchorTransport("https://example.invalid", Ctx, ct => Task.FromResult(Token), h);
            var u = await tr.UpdateAsync("a", "1", new RigidPose(new V3(4, 5, 6), Q4.Identity), default);
            var d = await tr.DeleteAsync("a", "2", default);
            Assert.That((u.AnchorVersion, u.Deleted, d.AnchorVersion, d.Deleted), Is.EqualTo(("2", false, "3", true)));
            Assert.That(h.Seen, Is.EqualTo(new[]
            {
                ("PATCH", "/anchors/a", "{\"mapRevision\":\"r\",\"generation\":1,\"anchorVersion\":\"1\",\"t\":[4,5,6],\"q\":[0,0,0,1]}"),
                ("DELETE", "/anchors/a", "{\"mapRevision\":\"r\",\"generation\":1,\"anchorVersion\":\"2\"}"),
            }));
        }

        [Test]
        public async Task EditInputValidatedFirstReceiptsCheckedConflictNotRetried()
        {
            var none = new HttpAnchorTransport("https://example.invalid", Ctx, ct => Task.FromResult(Token), new Script());
            foreach (var (id, v) in new[] { ("a/b", "1"), ("a", "0"), ("a", "01"), ("a", "") })
                Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => none.DeleteAsync(id, v, default))).Code, Is.EqualTo(SdkErrorCode.InvalidArgument), id + v);
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => none.UpdateAsync("a", "1", new RigidPose(default, new Q4(0, 0, 0, 2)), default))).Code, Is.EqualTo(SdkErrorCode.InvalidArgument));
            foreach (var receipt in new[] { "{\"anchorId\":\"b\",\"anchorVersion\":\"2\",\"deleted\":true}", "{\"anchorId\":\"a\",\"anchorVersion\":\"2\",\"deleted\":false}", "{\"anchorId\":\"a\",\"anchorVersion\":\"x\",\"deleted\":true}" })
            {
                var tr = new HttpAnchorTransport("https://example.invalid", Ctx, ct => Task.FromResult(Token), new Script(S("/anchors/a", receipt)));
                Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => tr.DeleteAsync("a", "1", default))).Code, Is.EqualTo(SdkErrorCode.Internal), receipt);
            }
            var c = new Script(S("/anchors/a", "{}", 409));
            var conflict = new HttpAnchorTransport("https://example.invalid", Ctx, ct => Task.FromResult(Token), c);
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => conflict.UpdateAsync("a", "1", Poses.Identity, default))).Code, Is.EqualTo(SdkErrorCode.Conflict));
            Assert.That(c.Done, Is.True);
        }

        [TestCase("3", "2")]
        [TestCase("3", "3")]
        [TestCase("3", "5")]
        [TestCase("9007199254740993", "9007199254740995")]
        [TestCase("9223372036854775807", "9223372036854775808")]
        public async Task HttpEditReceiptsMustBeExactSuccessor(string submitted, string returned)
        {
            string Receipt(bool deleted) => "{\"anchorId\":\"a\",\"anchorVersion\":\"" + returned + "\",\"deleted\":" + (deleted ? "true" : "false") + "}";
            var h = new Script(S("/anchors/a", Receipt(false)), S("/anchors/a", Receipt(true)));
            using var tr = new HttpAnchorTransport("https://example.invalid", Ctx, ct => Task.FromResult(Token), h);
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => tr.UpdateAsync("a", submitted, Poses.Identity, default))).Code, Is.EqualTo(SdkErrorCode.Internal));
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => tr.DeleteAsync("a", submitted, default))).Code, Is.EqualTo(SdkErrorCode.Internal));
            Assert.That(h.Done, Is.True);
            Assert.That(h.Seen.Count, Is.EqualTo(2));
        }

        [Test]
        public async Task HttpEditsPreserveInt64AndRejectOutOfRangeInput()
        {
            var h = new Script(
                S("/anchors/a", "{\"anchorId\":\"a\",\"anchorVersion\":\"9007199254740994\",\"deleted\":false}"),
                S("/anchors/a", "{\"anchorId\":\"a\",\"anchorVersion\":\"9223372036854775807\",\"deleted\":true}"));
            using var tr = new HttpAnchorTransport("https://example.invalid", Ctx, ct => Task.FromResult(Token), h);
            Assert.That((await tr.UpdateAsync("a", "9007199254740993", Poses.Identity, default)).AnchorVersion, Is.EqualTo("9007199254740994"));
            Assert.That((await tr.DeleteAsync("a", "9223372036854775806", default)).AnchorVersion, Is.EqualTo("9223372036854775807"));
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => tr.DeleteAsync("a", "9223372036854775808", default))).Code, Is.EqualTo(SdkErrorCode.InvalidArgument));
            Assert.That(h.Seen.Count, Is.EqualTo(2));
        }

        [Test]
        public async Task ConflictReasonParsedOnlyWhenKnown()
        {
            async Task<ConflictReason?> ReasonOf(string body)
            {
                var tr = new HttpAnchorTransport("https://example.invalid", Ctx, ct => Task.FromResult(Token), new Script(S("/anchors/a", body, 409)));
                var e = (await AsyncAssert.ThrowsAsync<SdkException>(() => tr.UpdateAsync("a", "1", Poses.Identity, default)));
                Assert.That((e.Code, e.Retryable), Is.EqualTo((SdkErrorCode.Conflict, false)), body);
                return e.Reason;
            }
            Assert.That(await ReasonOf("{\"code\":\"CONFLICT\",\"reason\":\"STALE_VERSION\"}"), Is.EqualTo(ConflictReason.StaleVersion));
            Assert.That(await ReasonOf("{\"code\":\"CONFLICT\",\"reason\":\"IDEMPOTENCY_CONFLICT\"}"), Is.EqualTo(ConflictReason.IdempotencyConflict));
            foreach (var body in new[] { "{\"code\":\"CONFLICT\"}", "{\"code\":\"CONFLICT\",\"reason\":\"SOMETHING_NEW\"}", "not json", "{\"reason\":\"" + new string('x', 400) + "\"}" })
                Assert.That(await ReasonOf(body), Is.Null, body);
            Assert.That(new SdkException(SdkErrorCode.Internal, "x", false, null, ConflictReason.StaleVersion).Reason, Is.Null);
        }

        // ---- HttpSpatialSyncClient (port of contracts/spatial-sync-client.test.mjs) ----

        [Test]
        public async Task BootstrapChangesDuringListResumeAndDelete()
        {
            var h = new Script(First, List, Poll("0", Ev("1", "a", "2", "update"), feedCursor: "1"), S("/anchors/a", Anchor("a", "2", "[2,3,4]")), Poll("1"),
                Poll("1", Ev("2", "a", "3", "delete"), feedCursor: "2"), Poll("2"));
            var c = Sync(h);
            Assert.That(c.Snapshot().Anchors, Is.Empty);
            var a = await c.RefreshAsync(default);
            Assert.That(a.Cursor, Is.EqualTo("1"));
            Assert.That(a.Anchors.Single().Pose.Transform.T, Is.EqualTo(new V3(2, 3, 4)));
            Assert.That(a.Anchors.Single().AnchorVersion, Is.EqualTo("2"));
            var b = await c.RefreshAsync(default);
            Assert.That((b.Cursor, b.Anchors.Count), Is.EqualTo(("2", 0)));
            Assert.That(h.Done, Is.True);
        }

        [Test]
        public async Task TransientFailurePreservesCheckpointButHidesStaleData()
        {
            var h = new Script(First, List, Poll("0"), Poll("0"), Poll("0", Ev("1", "a", "2", "update"), feedCursor: "1"), S("/anchors/a", "{}", 503),
                Poll("0", Ev("1", "a", "2", "update"), feedCursor: "1"), S("/anchors/a", Anchor("a", "2")), Poll("1"));
            var c = Sync(h);
            await c.RefreshAsync(default);
            var e = (await AsyncAssert.ThrowsAsync<SdkException>(() => c.RefreshAsync(default)));
            Assert.That((e.Code, e.Retryable), Is.EqualTo((SdkErrorCode.Network, true)));
            Assert.That((c.Snapshot().Status, c.Snapshot().Cursor, c.Snapshot().Anchors.Count), Is.EqualTo((AnchorSyncStatus.Stale, (string)null, 0)));
            Assert.That((await c.RefreshAsync(default)).Cursor, Is.EqualTo("1"));
            Assert.That(h.Done, Is.True);
        }

        [Test]
        public async Task GenerationResetAndAuthLossClearSnapshot()
        {
            foreach (var (step, code, status) in new[]
            {
                (Poll("0", status: "reset", generation: "2", revision: "\"r2\""), SdkErrorCode.RevisionMismatch, AnchorSyncStatus.Reset),
                (S("/changes?generation=1&cursor=0&limit=50", "{}", 403), SdkErrorCode.Unauthorized, AnchorSyncStatus.Unauthorized),
            })
            {
                var h = new Script(First, List, Poll("0"), Poll("0"), step);
                var c = Sync(h);
                await c.RefreshAsync(default);
                Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => c.RefreshAsync(default))).Code, Is.EqualTo(code));
                Assert.That((c.Snapshot().Status, c.Snapshot().Anchors.Count), Is.EqualTo((status, 0)));
                Assert.That(h.Done, Is.True);
            }
        }

        [Test]
        public async Task ForeignPoseSequenceGapAndMalformedCursorFailClosed()
        {
            foreach (var bad in new[] { Feed("2", Ev("2", "a", "2", "update")), Feed("01") })
            {
                var c = Sync(new Script(First, List, S("/changes?generation=1&cursor=0&limit=50", bad)));
                Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => c.RefreshAsync(default))).Code, Is.EqualTo(SdkErrorCode.Internal), bad);
                Assert.That(c.Snapshot().Anchors, Is.Empty);
            }
            var foreign = Sync(new Script(First, S("/anchors?limit=50", "{\"anchors\":[" + Anchor("a").Replace("\"spaceId\":\"s\"", "\"spaceId\":\"foreign\"") + "],\"cursor\":null}")));
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => foreign.RefreshAsync(default))).Code, Is.EqualTo(SdkErrorCode.Internal));
            var unordered = Sync(new Script(First, S("/anchors?limit=50", "{\"anchors\":[" + Anchor("b") + "," + Anchor("a") + "],\"cursor\":null}")));
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => unordered.RefreshAsync(default))).Code, Is.EqualTo(SdkErrorCode.Internal));
        }

        [Test]
        public async Task CapacityIsFinalAndClears()
        {
            var two = "{\"anchors\":[" + Anchor("a") + "," + Anchor("b") + "],\"cursor\":null}";
            var c = new HttpSpatialSyncClient("https://example.invalid", Ctx, ct => Task.FromResult(Token), new Script(First, S("/anchors?limit=50", two)), maxAnchors: 1);
            var e = (await AsyncAssert.ThrowsAsync<SdkException>(() => c.RefreshAsync(default)));
            Assert.That((e.Code, e.Retryable), Is.EqualTo((SdkErrorCode.Internal, false)));
            Assert.That(e.Message, Does.Contain("capacity"));
            await Task.CompletedTask;
        }

        [Test]
        public async Task CloseAbortsAndPreventsLatePublication()
        {
            var gate = new TaskCompletionSource<bool>();
            var h = new Script(First) { Gate = async ct => { using (ct.Register(() => gate.TrySetCanceled())) await gate.Task; } };
            var c = Sync(h);
            var pending = c.RefreshAsync(default);
            var busy = (await AsyncAssert.ThrowsAsync<SdkException>(() => c.RefreshAsync(default)));
            Assert.That((busy.Code, busy.Retryable), Is.EqualTo((SdkErrorCode.Conflict, true)));
            c.Close();
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(async () => await pending)).Code, Is.EqualTo(SdkErrorCode.Cancelled));
            Assert.That(c.Snapshot().Status, Is.EqualTo(AnchorSyncStatus.Closed));
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => c.RefreshAsync(default))).Code, Is.EqualTo(SdkErrorCode.Cancelled));
            await Task.CompletedTask;
        }

        // ---- MarkerSpatialSession wiring ----

        private const string Conv = MarkerSpatialSession.LocalConvention;
        private static AnchorRecord Rec(string id, string version = "1", string mapRevision = "r", long generation = 1) => new AnchorRecord
        {
            Id = id,
            AnchorVersion = version,
            Pose = new SdkPose(new FrameRef(FrameKind.Map, "f", mapRevision, Conv), new FrameRef(FrameKind.Anchor, id, "r", Conv), Poses.Identity),
            CreatedRevision = "r",
            MapRevision = mapRevision,
            Generation = generation,
        };
        private static AnchorSyncSnapshot Ready(params AnchorRecord[] a) => new AnchorSyncSnapshot { Status = AnchorSyncStatus.Ready, Cursor = a.Length.ToString(), Anchors = a };

        private sealed class FakeSync : ISpatialSyncTransport
        {
            private readonly Queue<Func<Task<AnchorSyncSnapshot>>> _outcomes;
            private AnchorSyncSnapshot _last = new AnchorSyncSnapshot { Status = AnchorSyncStatus.Idle, Anchors = Array.Empty<AnchorRecord>() };
            public int Calls;
            public bool Closed;
            public FakeSync(params Func<Task<AnchorSyncSnapshot>>[] o) { _outcomes = new Queue<Func<Task<AnchorSyncSnapshot>>>(o); }
            public AnchorSyncSnapshot Snapshot() => _last;
            public async Task<AnchorSyncSnapshot> RefreshAsync(CancellationToken ct) { Calls++; _last = await _outcomes.Dequeue()(); return _last; }
            public void Close() { Closed = true; _last = new AnchorSyncSnapshot { Status = AnchorSyncStatus.Closed, Anchors = Array.Empty<AnchorRecord>() }; }
        }
        private static Func<Task<AnchorSyncSnapshot>> Ok(AnchorSyncSnapshot s) => () => Task.FromResult(s);
        private static Func<Task<AnchorSyncSnapshot>> Err(SdkErrorCode c, bool retry = false) => () => Task.FromException<AnchorSyncSnapshot>(new SdkException(c, c.ToString(), retry));

        private sealed class FakeEdits : IAnchorEditTransport
        {
            public readonly List<string> Log = new List<string>();
            public string UpdateVersion = "2", DeleteVersion = "3";
            public int ResolveCalls;
            public Task<AnchorReceipt> CreateAsync(string k, RigidPose p, CancellationToken ct) => Task.FromResult(new AnchorReceipt("a", false));
            public Task<AnchorRecord> ResolveAsync(string id, CancellationToken ct) { ResolveCalls++; return Task.FromResult(Rec(id, UpdateVersion)); }
            public Task<AnchorMutation> UpdateAsync(string id, string v, RigidPose p, CancellationToken ct) { Log.Add("update " + id + " " + v); return Task.FromResult(new AnchorMutation(id, UpdateVersion, false)); }
            public Task<AnchorMutation> DeleteAsync(string id, string v, CancellationToken ct) { Log.Add("delete " + id + " " + v); return Task.FromResult(new AnchorMutation(id, DeleteVersion, true)); }
        }

        /// <summary>Pumps until the pending refresh has completed and its event is delivered.</summary>
        private static async Task PumpUntil(MarkerSpatialSession s, Func<bool> done)
        {
            for (int i = 0; i < 200 && !done(); i++) { s.Pump(); await Task.Delay(1); }
            Assert.That(done(), Is.True, "condition not reached");
        }

        [Test]
        public async Task SessionEditsAreCompareAndSetWithReadBack()
        {
            var tr = new FakeEdits();
            var s = new MarkerSpatialSession(Ctx, tr, true);
            var a = await s.UpdateAnchorAsync("a", new AnchorUpdate { AnchorVersion = "1", Pose = Poses.Identity });
            var d = await s.DeleteAnchorAsync("a", "2");
            Assert.That((a.AnchorVersion, d.AnchorVersion), Is.EqualTo(("2", "3")));
            Assert.That(tr.Log, Is.EqualTo(new[] { "update a 1", "delete a 2" }));
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => s.DeleteAnchorAsync("a", "0"))).Code, Is.EqualTo(SdkErrorCode.InvalidArgument));
            var plain = new MarkerSpatialSession(Ctx, new PlainAnchors(), true);
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => plain.DeleteAnchorAsync("a", "1"))).Code, Is.EqualTo(SdkErrorCode.Unsupported));
        }

        [TestCase("3", "2")]
        [TestCase("3", "3")]
        [TestCase("3", "5")]
        [TestCase("9007199254740993", "9007199254740995")]
        [TestCase("9223372036854775807", "9223372036854775808")]
        [TestCase("3", "04")]
        [TestCase("3", "4\n")]
        public async Task SessionRejectsInvalidCustomTransportReceipts(string submitted, string returned)
        {
            var tr = new FakeEdits { UpdateVersion = returned, DeleteVersion = returned };
            var s = new MarkerSpatialSession(Ctx, tr, true);
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => s.UpdateAnchorAsync("a",
                new AnchorUpdate { AnchorVersion = submitted, Pose = Poses.Identity }))).Code, Is.EqualTo(SdkErrorCode.Internal));
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => s.DeleteAnchorAsync("a", submitted))).Code, Is.EqualTo(SdkErrorCode.Internal));
            Assert.That(tr.ResolveCalls, Is.Zero);
            Assert.That(tr.Log.Count, Is.EqualTo(2));
        }

        [Test]
        public async Task SessionEditPreservesFullInt64Range()
        {
            var tr = new FakeEdits { UpdateVersion = "9007199254740994", DeleteVersion = "9223372036854775807" };
            var s = new MarkerSpatialSession(Ctx, tr, true);
            var a = await s.UpdateAnchorAsync("a", new AnchorUpdate { AnchorVersion = "9007199254740993", Pose = Poses.Identity });
            var d = await s.DeleteAnchorAsync("a", "9223372036854775806");
            Assert.That(a.AnchorVersion, Is.EqualTo("9007199254740994"));
            Assert.That(d.AnchorVersion, Is.EqualTo("9223372036854775807"));
            Assert.That(tr.ResolveCalls, Is.EqualTo(1));
        }

        private sealed class PlainAnchors : IAnchorTransport
        {
            public Task<AnchorReceipt> CreateAsync(string k, RigidPose p, CancellationToken ct) => Task.FromResult(new AnchorReceipt("a", false));
            public Task<AnchorRecord> ResolveAsync(string id, CancellationToken ct) => Task.FromResult(Rec(id));
        }

        [Test]
        public async Task SyncSharesRunningRefreshHidesNonReadyAndChecksContext()
        {
            var gate = new TaskCompletionSource<AnchorSyncSnapshot>();
            var sync = new FakeSync(() => gate.Task, Ok(new AnchorSyncSnapshot { Status = AnchorSyncStatus.Stale, Cursor = "4", Anchors = new[] { Rec("a") } }), Ok(Ready(Rec("a", "1", "r9"))));
            var s = new MarkerSpatialSession(Ctx, null, sync, true);
            Assert.That(s.Capabilities().Flags[Capability.SharedAnchors].Status, Is.EqualTo(Availability.Available));
            var x = s.SyncAnchorsAsync();
            var y = s.SyncAnchorsAsync();
            gate.SetResult(Ready(Rec("a")));
            Assert.That(await x, Is.SameAs(await y));
            Assert.That(sync.Calls, Is.EqualTo(1));
            var stale = await s.SyncAnchorsAsync();
            Assert.That((stale.Status, stale.Cursor, stale.Anchors.Count), Is.EqualTo((AnchorSyncStatus.Stale, (string)null, 0)));
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => s.SyncAnchorsAsync())).Code, Is.EqualTo(SdkErrorCode.RevisionMismatch));
            var none = new MarkerSpatialSession(Ctx, null, true);
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => none.SyncAnchorsAsync())).Code, Is.EqualTo(SdkErrorCode.Unsupported));
        }

        [Test]
        public async Task LoopPollsWithJitterBacksOffAndWaits60sAfterRateLimit()
        {
            double now = 0;
            var sync = new FakeSync(Ok(Ready(Rec("a"))), Err(SdkErrorCode.Network, true), Err(SdkErrorCode.Network, true), Err(SdkErrorCode.RateLimited, true), Ok(Ready()));
            var s = new MarkerSpatialSession(Ctx, null, sync, true);
            var events = new List<AnchorSyncEvent>();
            s.StartAnchorSync(events.Add, new AnchorSyncOptions { IntervalMs = 2000, Jitter = 0.2, Random = () => 1, NowMs = () => now });
            var dues = new List<double>();
            for (int k = 1; k <= 5; k++)
            {
                await PumpUntil(s, () => events.Count == k);
                // Nothing starts before the due time; find it by stepping the clock.
                double start = now;
                if (k < 5)
                {
                    int calls = sync.Calls;
                    while (sync.Calls == calls) { now += 100; s.Pump(); }
                    dues.Add(now - start);
                }
            }
            Assert.That(events.Select(e => e.Snapshot != null ? e.Snapshot.Anchors.Count.ToString() : e.Error.Code + (e.Final ? "!" : "")),
                Is.EqualTo(new[] { "1", "Network", "Network", "RateLimited", "0" }));
            // interval·1.2, backoff 4000·1.2, 8000·1.2, 60000·1.2 (to the 100 ms clock step)
            Assert.That(dues, Is.EqualTo(new double[] { 2400, 4800, 9600, 72000 }));
        }

        [Test]
        public async Task FinalErrorEndsLoopStopClosesTransportAndNothingAfterStop()
        {
            var sync = new FakeSync(Err(SdkErrorCode.Unauthorized));
            var s = new MarkerSpatialSession(Ctx, null, sync, true);
            var events = new List<AnchorSyncEvent>();
            s.StartAnchorSync(events.Add, new AnchorSyncOptions { NowMs = () => 0 });
            await PumpUntil(s, () => events.Count == 1);
            Assert.That((events[0].Error.Code, events[0].Final), Is.EqualTo((SdkErrorCode.Unauthorized, true)));
            // A new loop may start after a final error; only one at a time.
            var gate = new TaskCompletionSource<AnchorSyncSnapshot>();
            var sync2 = new FakeSync(() => gate.Task);
            var t = new MarkerSpatialSession(Ctx, null, sync2, true);
            var late = new List<AnchorSyncEvent>();
            t.StartAnchorSync(late.Add, new AnchorSyncOptions { NowMs = () => 0 });
            Assert.That(Assert.Throws<SdkException>(() => t.StartAnchorSync(_ => { })).Code, Is.EqualTo(SdkErrorCode.Conflict));
            t.Pump();
            await t.StopAsync();
            Assert.That(sync2.Closed, Is.True);
            gate.SetResult(Ready(Rec("a")));
            for (int i = 0; i < 5; i++) { t.Pump(); await Task.Delay(1); }
            Assert.That(late, Is.Empty);
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => t.SyncAnchorsAsync())).Code, Is.EqualTo(SdkErrorCode.Cancelled));
        }

        [Test]
        public async Task LocalEditWakesTheLoopAtTheNextPump()
        {
            double now = 0;
            var sync = new FakeSync(Ok(Ready(Rec("a"))), Ok(Ready(Rec("a", "2"))));
            var s = new MarkerSpatialSession(Ctx, new FakeEdits(), sync, true);
            var events = new List<AnchorSyncEvent>();
            s.StartAnchorSync(events.Add, new AnchorSyncOptions { NowMs = () => now });
            await PumpUntil(s, () => events.Count == 1);
            s.Pump();
            Assert.That(sync.Calls, Is.EqualTo(1), "not due yet");
            await s.UpdateAnchorAsync("a", new AnchorUpdate { AnchorVersion = "1", Pose = Poses.Identity });
            await PumpUntil(s, () => events.Count == 2);
            Assert.That(events[1].Snapshot.Anchors.Single().AnchorVersion, Is.EqualTo("2"));
            Assert.That(now, Is.EqualTo(0));
        }
    }
}
