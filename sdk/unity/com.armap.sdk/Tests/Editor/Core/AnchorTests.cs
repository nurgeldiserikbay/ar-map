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
    /// <summary>sdk-server-v1 anchors in the Unity wrapper: same cases as sdk/web/test/anchors.test.ts and contracts/sdk-anchor-client.test.mjs.</summary>
    public class AnchorTests
    {
        private static readonly MapContext Ctx = new MapContext("s", "m", "f", "r2", 2);
        private const string Conv = MarkerSpatialSession.LocalConvention;

        private static AnchorRecord Record(string id, V3 t, string mapRevision = "r2", long generation = 2, string frame = "f") => new AnchorRecord
        {
            Id = id,
            Pose = new SdkPose(new FrameRef(FrameKind.Map, frame, mapRevision, Conv), new FrameRef(FrameKind.Anchor, id, "r1", Conv), new RigidPose(t, Q4.Identity)),
            CreatedRevision = "r1",
            MapRevision = mapRevision,
            Generation = generation,
        };

        private sealed class Fake : IAnchorTransport
        {
            public readonly List<(string key, RigidPose pose)> Created = new List<(string, RigidPose)>();
            public Func<string, CancellationToken, Task<AnchorRecord>> Resolve = (id, ct) => Task.FromResult(Record(id, new V3(1, 2, 3)));
            public Func<CancellationToken, Task<AnchorReceipt>> Create = ct => Task.FromResult(new AnchorReceipt("a1", false));
            public Task<AnchorReceipt> CreateAsync(string k, RigidPose p, CancellationToken ct) { Created.Add((k, p)); return Create(ct); }
            public Task<AnchorRecord> ResolveAsync(string id, CancellationToken ct) => Resolve(id, ct);
        }

        [Test]
        public async Task CreatesReadsBackAndReportsSharedAnchors()
        {
            var tr = new Fake();
            var s = new MarkerSpatialSession(Ctx, tr, true);
            Assert.That(s.Capabilities().Flags[Capability.SharedAnchors].Status, Is.EqualTo(Availability.Available));
            var a = await s.CreateAnchorAsync(new AnchorCreate { Pose = new RigidPose(new V3(1, 2, 3), Q4.Identity), IdempotencyKey = "k1" });
            Assert.That(tr.Created.Single().key, Is.EqualTo("k1"));
            Assert.That(a.Id, Is.EqualTo("a1"));
            Assert.That(a.Pose.Parent, Is.EqualTo(new FrameRef(FrameKind.Map, "f", "r2", Conv)));
        }

        [Test]
        public void EstimatesUseFrameIdNotMapId()
        {
            var s = new MarkerSpatialSession(Ctx, null, true);
            PoseEstimate got = null;
            s.SubscribePose(p => got = p);
            s.Push(new FrameSample(1, WorldTracking.Tracking, RoomFix.Ok(Poses.Identity, Consistency.Unverified)));
            s.Pump();
            Assert.That(got.Pose.Child, Is.EqualTo(new FrameRef(FrameKind.Map, "f", "r2", Conv)));
        }

        [Test]
        public async Task ForeignMapStateIsRevisionMismatch()
        {
            foreach (var bad in new[] { Record("a1", default, mapRevision: "r3"), Record("a1", default, generation: 3), Record("a1", default, frame: "other") })
            {
                var s = new MarkerSpatialSession(Ctx, new Fake { Resolve = (id, ct) => Task.FromResult(bad) }, true);
                Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => s.ResolveAnchorAsync("a1"))).Code, Is.EqualTo(SdkErrorCode.RevisionMismatch));
            }
        }

        [Test]
        public async Task TransportErrorsKeepCodeAndRetryable()
        {
            var s1 = new MarkerSpatialSession(Ctx, new Fake { Resolve = (id, ct) => Task.FromException<AnchorRecord>(new SdkException(SdkErrorCode.NotFound, "x")) }, true);
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => s1.ResolveAnchorAsync("a1"))).Code, Is.EqualTo(SdkErrorCode.NotFound));
            var s2 = new MarkerSpatialSession(Ctx, new Fake { Create = ct => Task.FromException<AnchorReceipt>(new SdkException(SdkErrorCode.RateLimited, "x", true)) }, true);
            var e = (await AsyncAssert.ThrowsAsync<SdkException>(() => s2.CreateAnchorAsync(new AnchorCreate { Pose = Poses.Identity, IdempotencyKey = "k" })));
            Assert.That((e.Code, e.Retryable), Is.EqualTo((SdkErrorCode.RateLimited, true)));
            var s3 = new MarkerSpatialSession(Ctx, new Fake { Resolve = (id, ct) => Task.FromException<AnchorRecord>(new InvalidOperationException("boom")) }, true);
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => s3.ResolveAnchorAsync("a1"))).Code, Is.EqualTo(SdkErrorCode.Internal));
        }

        [Test]
        public async Task StopCancelsTheRequestInFlight()
        {
            CancellationToken seen = default;
            var tr = new Fake { Resolve = async (id, ct) => { seen = ct; await Task.Delay(Timeout.Infinite, ct); return null; } };
            var s = new MarkerSpatialSession(Ctx, tr, true);
            var p = s.ResolveAnchorAsync("a1");
            await s.StopAsync();
            Assert.That(seen.IsCancellationRequested, Is.True);
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => p)).Code, Is.EqualTo(SdkErrorCode.Cancelled));
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => s.ResolveAnchorAsync("a1"))).Code, Is.EqualTo(SdkErrorCode.Cancelled));
        }

        [Test]
        public async Task ValidatesContextInputAndToken()
        {
            Assert.Throws<SdkException>(() => new MarkerSpatialSession(new MapContext("s", "m", "f", "r", -1), null, true));
            Assert.Throws<SdkException>(() => new MarkerSpatialSession(new MapContext("s", "m", "bad id", "r", 0), null, true));
            var s = new MarkerSpatialSession(Ctx, new Fake(), true);
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => s.CreateAnchorAsync(new AnchorCreate { Pose = new RigidPose(default, new Q4(0, 0, 0, 2)), IdempotencyKey = "k" }))).Code, Is.EqualTo(SdkErrorCode.InvalidArgument));
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => s.CreateAnchorAsync(new AnchorCreate { Pose = Poses.Identity, IdempotencyKey = "bad key" }))).Code, Is.EqualTo(SdkErrorCode.InvalidArgument));
            using (var cts = new CancellationTokenSource())
            {
                cts.Cancel();
                Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => s.ResolveAnchorAsync("a1", cts.Token))).Code, Is.EqualTo(SdkErrorCode.Cancelled));
            }
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => s.LocalizeAsync(new LocalizationRequest { SpaceId = "other" }))).Code, Is.EqualTo(SdkErrorCode.InvalidArgument));
        }

        [Test]
        public void AnchorPoseFromSessionInvertsTheMapPose()
        {
            var sessionFromMap = new RigidPose(new V3(1, 0, -2), new Q4(0, Math.Sqrt(0.5), 0, Math.Sqrt(0.5)));
            var est = new PoseEstimate { Pose = new SdkPose(default, default, sessionFromMap), Tracking = TrackingState.Tracking };
            var mapFromAnchor = new RigidPose(new V3(0.3, 0.1, -0.5), Q4.Identity);
            var back = MarkerSpatialSession.AnchorPoseFromSession(est, Poses.Compose(sessionFromMap, mapFromAnchor));
            Assert.That((back.T - mapFromAnchor.T).Length, Is.LessThan(1e-12));
            Assert.That(Q4.AngleBetween(back.Q, Q4.Identity), Is.LessThan(1e-7));
            est.Tracking = TrackingState.Lost;
            Assert.Throws<SdkException>(() => MarkerSpatialSession.AnchorPoseFromSession(est, mapFromAnchor));
        }

        [Test]
        public void VoSourceDrivesAStandardSession()
        {
            var s = new MarkerSpatialSession("room", "1", true, sessionId: "vo", source: "p0-07-vo");
            var got = new List<PoseEstimate>();
            s.SubscribePose(got.Add);
            void Feed(double t, VoState st) { s.Push(VoSource.Sample(t, st, st == VoState.Tracking || st == VoState.Limited, Consistency.Unverified)); s.Pump(); }
            Feed(0, VoState.Initializing);
            Feed(50, VoState.Tracking);
            Feed(2050, VoState.Tracking);
            Feed(2100, VoState.Lost);
            Feed(2150, VoState.Initializing);
            Feed(2200, VoState.Tracking);
            Assert.That(got.Select(p => (p.CaptureMonotonicMs, p.SessionEpoch)), Is.EqualTo(new[] { (50.0, "vo#1"), (2050.0, "vo#1"), (2200.0, "vo#2") }));
            Assert.That(VoSource.Sample(1, VoState.Tracking, true, Consistency.Conflict).Fix.Kind, Is.EqualTo(FixKind.Conflict));
        }
    }

    /// <summary>HttpAnchorTransport against canned server responses: same cases as contracts/sdk-anchor-client.test.mjs.</summary>
    public class HttpAnchorTransportTests
    {
        private static readonly MapContext Ctx = new MapContext("s", "m", "f", "r2", 2);
        private static readonly string Token = new string('x', 43);
        private const string Wire = "{\"schema\":2,\"convention\":\"RH_Y_UP\",\"anchorId\":\"a\",\"spaceId\":\"s\",\"mapId\":\"m\",\"frameId\":\"f\",\"createdRevision\":\"r1\",\"mapRevision\":\"r2\",\"generation\":\"2\",\"anchorVersion\":\"1\",\"t\":[1,2,3],\"q\":[0,0,0,1],\"covariance6\":null}";

        private sealed class Handler : HttpMessageHandler
        {
            public readonly Func<HttpRequestMessage, string, HttpResponseMessage> Reply;
            public int Calls;
            public Handler(Func<HttpRequestMessage, string, HttpResponseMessage> reply) { Reply = reply; }
            protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage r, CancellationToken ct)
            {
                Calls++;
                ct.ThrowIfCancellationRequested();
                var body = r.Content == null ? null : await r.Content.ReadAsStringAsync();
                return Reply(r, body);
            }
        }

        private static HttpResponseMessage Json(string s, HttpStatusCode code = HttpStatusCode.OK) => new HttpResponseMessage(code) { Content = new StringContent(s) };
        private static HttpAnchorTransport Make(Handler h, string token = null) => new HttpAnchorTransport("https://example.invalid", Ctx, ct => Task.FromResult(token ?? Token), h);
        private static string With(string key, string json) => System.Text.RegularExpressions.Regex.Replace(Wire, "\"" + key + "\":(\"[^\"]*\"|[^,}]+)", "\"" + key + "\":" + json);

        [Test]
        public async Task CreateSendsTheExactAnchorsV2Body()
        {
            var h = new Handler((r, body) =>
            {
                Assert.That(r.Method, Is.EqualTo(HttpMethod.Post));
                Assert.That(r.RequestUri.ToString(), Is.EqualTo("https://example.invalid/v1/spaces/s/maps/m/anchors"));
                Assert.That(r.Headers.GetValues("idempotency-key").Single(), Is.EqualTo("k"));
                Assert.That(r.Headers.GetValues("authorization").Single(), Is.EqualTo("Bearer " + Token));
                Assert.That(body, Is.EqualTo("{\"schema\":2,\"convention\":\"RH_Y_UP\",\"frameId\":\"f\",\"mapRevision\":\"r2\",\"generation\":2,\"t\":[1,2,3],\"q\":[0,0,0,1]}"));
                return Json("{\"anchorId\":\"a\",\"replayed\":false}", HttpStatusCode.Created);
            });
            var r = await Make(h).CreateAsync("k", new RigidPose(new V3(1, 2, 3), Q4.Identity), default);
            Assert.That((r.AnchorId, r.Replayed), Is.EqualTo(("a", false)));
        }

        [Test]
        public async Task ResolveMapsWireToFrameRefs()
        {
            var a = await Make(new Handler((r, b) => Json(Wire))).ResolveAsync("a", default);
            Assert.That(a.Pose.Parent, Is.EqualTo(new FrameRef(FrameKind.Map, "f", "r2", MarkerSpatialSession.LocalConvention)));
            Assert.That(a.Pose.Child.Revision, Is.EqualTo("r1"));
            Assert.That(a.Covariance6, Is.Null);
            Assert.That(a.Generation, Is.EqualTo(2));
            Assert.That(a.AnchorVersion, Is.EqualTo("1"));
            foreach (var v in new[] { "\"0\"", "\"01\"", "1", "\"9223372036854775808\"" })
                Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => Make(new Handler((r, b) => Json(With("anchorVersion", v)))).ResolveAsync("a", default))).Code, Is.EqualTo(SdkErrorCode.Internal), v);
        }

        [Test]
        public async Task StaleOrForeignScopeAndUnknownConventionRejected()
        {
            foreach (var (k, v) in new[] { ("generation", "\"3\""), ("mapRevision", "\"r3\""), ("frameId", "\"f2\"") })
                Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => Make(new Handler((r, b) => Json(With(k, v)))).ResolveAsync("a", default))).Code, Is.EqualTo(SdkErrorCode.RevisionMismatch), k);
            foreach (var (k, v) in new[] { ("spaceId", "\"other\""), ("convention", "\"ENU\""), ("generation", "\"9007199254740992\""), ("generation", "2"), ("covariance6", "[]"), ("q", "[0,0,0,2]") })
                Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => Make(new Handler((r, b) => Json(With(k, v)))).ResolveAsync("a", default))).Code, Is.EqualTo(SdkErrorCode.Internal), k + "=" + v);
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => Make(new Handler((r, b) => Json(Wire.Replace("\"t\":[1,2,3]", "\"t\":[1,2,3],\"t\":[1,2,3]")))).ResolveAsync("a", default))).Code, Is.EqualTo(SdkErrorCode.Internal), "duplicate key");
        }

        [Test]
        public async Task StatusCodesNoRetryCancellationAndBounds()
        {
            var h = new Handler((r, b) => Json("{}", HttpStatusCode.Conflict));
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => Make(h).ResolveAsync("a", default))).Code, Is.EqualTo(SdkErrorCode.Conflict));
            Assert.That(h.Calls, Is.EqualTo(1));
            foreach (var (code, want, retry) in new[] { (401, SdkErrorCode.Unauthorized, false), (403, SdkErrorCode.Unauthorized, false), (404, SdkErrorCode.NotFound, false), (429, SdkErrorCode.RateLimited, false), (503, SdkErrorCode.Network, true), (302, SdkErrorCode.Network, true), (422, SdkErrorCode.InvalidArgument, false) })
            {
                var e = (await AsyncAssert.ThrowsAsync<SdkException>(() => Make(new Handler((r, b) => Json("{}", (HttpStatusCode)code))).ResolveAsync("a", default)));
                Assert.That((e.Code, e.Retryable), Is.EqualTo((want, retry)), code.ToString());
            }
            // Quota exhausted (no retry-after) is final; a rate limit with retry-after is transient.
            var limited = (await AsyncAssert.ThrowsAsync<SdkException>(() => Make(new Handler((r, b) => { var m = Json("{}", (HttpStatusCode)429); m.Headers.TryAddWithoutValidation("retry-after", "60"); return m; })).ResolveAsync("a", default)));
            Assert.That((limited.Code, limited.Retryable), Is.EqualTo((SdkErrorCode.RateLimited, true)));
            using (var cts = new CancellationTokenSource())
            {
                cts.Cancel();
                var net = new Handler((r, b) => { Assert.Fail("network"); return null; });
                Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => Make(net).ResolveAsync("a", cts.Token))).Code, Is.EqualTo(SdkErrorCode.Cancelled));
            }
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => Make(new Handler((r, b) => Json("{\"x\":\"" + new string('x', 17000) + "\"}"))).ResolveAsync("a", default))).Code, Is.EqualTo(SdkErrorCode.Internal));
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => Make(new Handler((r, b) => Json(Wire)), "short").ResolveAsync("a", default))).Code, Is.EqualTo(SdkErrorCode.Unauthorized));
        }

        [Test]
        public void BaseUrlRules()
        {
            Func<string, Task<string>> tok = _ => Task.FromResult(Token);
            foreach (var bad in new[] { "http://example.invalid", "https://u:p@example.invalid", "https://example.invalid/api", "https://example.invalid/?x=1", "ftp://example.invalid" })
                Assert.That(Assert.Throws<SdkException>(() => new HttpAnchorTransport(bad, Ctx, ct => Task.FromResult(Token))).Code, Is.EqualTo(SdkErrorCode.InvalidArgument), bad);
            Assert.DoesNotThrow(() => new HttpAnchorTransport("http://127.0.0.1:8080/", Ctx, ct => Task.FromResult(Token)).Dispose());
            Assert.DoesNotThrow(() => new HttpAnchorTransport("http://localhost:8080", Ctx, ct => Task.FromResult(Token)).Dispose());
        }
    }
}
