using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using NUnit.Framework;

namespace ArMap.Sdk.CoreTests
{
    /// <summary>
    /// Studio capture upload (studio-capture-v1 manifest, studio-upload-v1 framing) and the on-device outbox.
    /// The golden upload sdk/vectors/studio-upload-v0.bin is also decoded by the server's own decoder
    /// (sdk/vectors/studio-upload.test.mjs → server/studio/upload.mjs). UPDATE_VECTORS=1 rewrites it.
    /// </summary>
    public class StudioUploadTests
    {
        private static string VectorPath
        {
            get
            {
                var d = new DirectoryInfo(TestContext.CurrentContext.TestDirectory);
                while (d != null && !Directory.Exists(Path.Combine(d.FullName, "sdk", "vectors"))) d = d.Parent;
                return Path.Combine(d?.FullName ?? throw new DirectoryNotFoundException("sdk/vectors"), "sdk", "vectors", "studio-upload-v0.bin");
            }
        }

        private static byte[] Draft(string space = "space-1", string map = "room-1", string frame = "frame-1", string baseRev = null, int n = 3, string producer = "device")
        {
            var l = new List<MapLandmark>();
            for (int i = 0; i < n; i++)
                l.Add(new MapLandmark(new V3(0.25 * i, 0.5, -1.5), 4 + i, true, new uint[] { (uint)i + 1, 2, 3, 4, 5, 6, 7, 0xdeadbeef }));
            var json = MapDraft.ToJson(l, new MapDraft.Options { SpaceId = space, MapId = map, FrameId = frame, BaseRevision = baseRev, Producer = producer, MinSeen = 1 });
            return new UTF8Encoding(false).GetBytes(json);
        }

        private static StudioCaptureInfo Info(string captureId = "cap-1") => new StudioCaptureInfo
        {
            CaptureId = captureId, TaskId = "task-1", SpaceId = "space-1", MapId = "room-1", FrameId = "frame-1", BaseRevision = null, Generation = 0,
            Platform = "unity-android", Provider = "native-vo", BuildId = "phone-test-387e4631", DurationMs = 95000,
            Frames = 2400, TrackingFrames = 2210, Coverage = 0.625, PositionSigmaM = null, Calibrated = false,
        };

        [Test]
        public void ManifestHasTheContractFieldsInOrderAndHashesTheExactMapBytes()
        {
            var map = Draft();
            var m = Encoding.UTF8.GetString(StudioUpload.Manifest(Info(), map));
            Assert.That(m, Is.EqualTo("{\"schema\":1,\"captureId\":\"cap-1\",\"taskId\":\"task-1\",\"spaceId\":\"space-1\",\"mapId\":\"room-1\",\"frameId\":\"frame-1\","
                + "\"baseRevision\":null,\"generation\":0,\"mapSha256\":\"" + StudioUpload.Sha256Hex(map) + "\",\"platform\":\"unity-android\",\"provider\":\"native-vo\","
                + "\"buildId\":\"phone-test-387e4631\",\"durationMs\":95000,\"quality\":{\"frames\":2400,\"trackingFrames\":2210,\"landmarks\":3,"
                + "\"coverage\":0.625,\"positionSigmaM\":null,\"calibrated\":false}}"));
            Assert.That(StudioUpload.Sha256Hex(Encoding.ASCII.GetBytes("abc")), Is.EqualTo("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"));
        }

        [Test]
        public void FrameIsLengthManifestMap()
        {
            var map = Draft();
            var man = StudioUpload.Manifest(Info(), map);
            var body = StudioUpload.Frame(man, map);
            Assert.That(body.Length, Is.EqualTo(4 + man.Length + map.Length));
            Assert.That((body[0] << 24) | (body[1] << 16) | (body[2] << 8) | body[3], Is.EqualTo(man.Length));
            Assert.That(new ArraySegment<byte>(body, 4 + man.Length, map.Length), Is.EqualTo(map));
            Assert.Throws<SdkException>(() => StudioUpload.Frame(new byte[0], map));
            Assert.Throws<SdkException>(() => StudioUpload.Frame(new byte[StudioUpload.MaxManifestBytes + 1], map));
            Assert.Throws<SdkException>(() => StudioUpload.Frame(man, new byte[0]));
        }

        [Test]
        public void GoldenUploadIsStable()
        {
            var map = Draft(baseRev: "rev-7");
            var info = Info("cap-golden");
            info.BaseRevision = "rev-7";
            info.Generation = 3;
            info.Provider = "arcore";
            info.PositionSigmaM = 0.04;
            info.Calibrated = true;
            var body = StudioUpload.Frame(StudioUpload.Manifest(info, map), map);
            if (Environment.GetEnvironmentVariable("UPDATE_VECTORS") == "1") File.WriteAllBytes(VectorPath, body);
            Assert.That(File.ReadAllBytes(VectorPath), Is.EqualTo(body), "run with UPDATE_VECTORS=1 after an intended change, then re-run the server check");
        }

        [Test]
        public void BadCapturesAreRefusedBeforeTheyAreQueued()
        {
            var map = Draft();
            void Bad(Action<StudioCaptureInfo> change, byte[] m = null)
            {
                var i = Info();
                change(i);
                Assert.Throws<SdkException>(() => StudioUpload.Manifest(i, m ?? map));
            }
            Bad(i => i.CaptureId = "has space");
            Bad(i => i.TaskId = new string('t', 81));
            Bad(i => i.BuildId = null);
            Bad(i => i.BaseRevision = "a/b");
            Bad(i => i.Generation = -1);
            Bad(i => i.Generation = Ids.MaxSafeInteger + 1);
            Bad(i => i.Platform = "windows");
            Bad(i => i.Provider = "arkit");              // not on Android
            Bad(i => i.DurationMs = 0);
            Bad(i => i.Frames = 0);
            Bad(i => i.TrackingFrames = i.Frames + 1);
            Bad(i => i.Coverage = 1.5);
            Bad(i => i.Coverage = double.NaN);
            Bad(i => i.PositionSigmaM = -0.1);
            Bad(i => i.Calibrated = true);              // calibrated needs a sigma
            Bad(i => i.SpaceId = "space-2");            // draft scope differs from the task
            Bad(i => i.FrameId = "frame-2");
            Bad(i => i.BaseRevision = "rev-1");
            Bad(i => { }, Draft(producer: "synthetic")); // synthetic maps are not Studio captures
            Bad(i => { }, Encoding.UTF8.GetBytes("{\"schema\":1}"));
            Bad(i => { }, new byte[] { 0xff, 0xfe });
            Bad(i => { }, new byte[0]);
            var ok = Info();
            ok.Coverage = null;
            Assert.That(Encoding.UTF8.GetString(StudioUpload.Manifest(ok, map)), Does.Contain("\"coverage\":null"));
            StringAssert.StartsWith("cap-", StudioUpload.NewCaptureId());
            Assert.That(StudioUpload.NewCaptureId(), Is.Not.EqualTo(StudioUpload.NewCaptureId()));
            Assert.That(Ids.Valid(StudioUpload.NewCaptureId()), Is.True);
        }

        // ---- outbox ------------------------------------------------------------------------------------------------

        private sealed class FakeTransport : IStudioCaptureTransport
        {
            public readonly List<byte[]> Bodies = new List<byte[]>();
            public Func<int, StudioSubmitReceipt> Answer;
            public Task<StudioSubmitReceipt> SubmitAsync(string spaceId, string mapId, string taskId, byte[] body, CancellationToken ct)
            {
                Assert.That((spaceId, mapId, taskId), Is.EqualTo(("space-1", "room-1", "task-1")));
                Bodies.Add(body);
                return Task.FromResult(Answer(Bodies.Count));
            }
        }

        private static string TempDir()
        {
            var d = Path.Combine(Path.GetTempPath(), "armap-outbox-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(d);
            return d;
        }

        [Test]
        public async Task OutboxRetriesTheSameBytesUntilTheServerTakesThem()
        {
            var root = TempDir();
            try
            {
                var box = new StudioOutbox(root);
                var map = Draft();
                box.Add(Info("cap-a"), map);
                Assert.Throws<SdkException>(() => box.Add(Info("cap-a"), map), "same capture id twice");
                var t = new FakeTransport
                {
                    Answer = n => n switch
                    {
                        1 => throw new SdkException(SdkErrorCode.Network, "down", true),
                        2 => throw new SdkException(SdkErrorCode.Unauthorized, "sign in", true),
                        3 => throw new SdkException(SdkErrorCode.NotFound, "route off", true),
                        _ => new StudioSubmitReceipt("cand-9", n > 4),
                    },
                };
                for (int i = 0; i < 3; i++) Assert.That(await box.SubmitPendingAsync(t, CancellationToken.None), Is.EqualTo(0));
                var it = box.Items()[0];
                Assert.That((it.State, it.Attempts, it.LastError), Is.EqualTo((StudioOutboxState.Pending, 3, "NotFound")));
                // A new outbox over the same folder (app restarted) continues where the old one stopped.
                box = new StudioOutbox(root);
                Assert.That(await box.SubmitPendingAsync(t, CancellationToken.None), Is.EqualTo(1));
                it = box.Items()[0];
                Assert.That((it.State, it.CandidateId, it.Replayed, it.Attempts, it.LastError), Is.EqualTo((StudioOutboxState.Submitted, "cand-9", false, 4, (string)null)));
                Assert.That(t.Bodies.Count, Is.EqualTo(4));
                foreach (var b in t.Bodies) Assert.That(b, Is.EqualTo(t.Bodies[0]), "every try sends the same bytes");
                Assert.That(await box.SubmitPendingAsync(t, CancellationToken.None), Is.EqualTo(0), "a taken capture is not sent again");
                Assert.That(t.Bodies.Count, Is.EqualTo(4));
                // Nothing but the draft, its manifest and the state is stored: no token, no images.
                Assert.That(Array.ConvertAll(Directory.GetFiles(Path.Combine(root, "cap-a")), Path.GetFileName), Is.EquivalentTo(new[] { "map.json", "manifest.json", "state.json" }));
                box.Remove("cap-a");
                Assert.That(box.Items(), Is.Empty);
            }
            finally { Directory.Delete(root, true); }
        }

        [Test]
        public async Task OutboxStopsOnFinalAnswersAndDamagedCopies()
        {
            var root = TempDir();
            try
            {
                var box = new StudioOutbox(root);
                box.Add(Info("cap-b"), Draft());
                box.Add(Info("cap-c"), Draft());
                var t = new FakeTransport { Answer = n => throw new SdkException(SdkErrorCode.Conflict, "task changed", false) };
                var b = await box.SubmitAsync("cap-b", t, CancellationToken.None);
                Assert.That((b.State, b.LastError), Is.EqualTo((StudioOutboxState.Rejected, "Conflict")));
                Assert.That((await box.SubmitAsync("cap-b", t, CancellationToken.None)).Attempts, Is.EqualTo(1), "a rejected capture is not sent again");
                // A changed map file no longer matches the manifest digest: never sent.
                var mp = Path.Combine(root, "cap-c", "map.json");
                var bytes = File.ReadAllBytes(mp);
                bytes[bytes.Length - 2] ^= 1;
                File.WriteAllBytes(mp, bytes);
                var c = await box.SubmitAsync("cap-c", t, CancellationToken.None);
                Assert.That((c.State, c.LastError, t.Bodies.Count), Is.EqualTo((StudioOutboxState.Rejected, "LocalCopyDamaged", 1)));
                // Cancellation changes nothing but the attempt count.
                box.Add(Info("cap-d"), Draft());
                var cancelling = new FakeTransport { Answer = n => throw new SdkException(SdkErrorCode.Cancelled, "stop", true) };
                Assert.ThrowsAsync<SdkException>(() => box.SubmitAsync("cap-d", cancelling, CancellationToken.None));
                Assert.That(box.Items().Find(x => x.CaptureId == "cap-d").State, Is.EqualTo(StudioOutboxState.Pending));
            }
            finally { Directory.Delete(root, true); }
        }

        // ---- HTTP transport ---------------------------------------------------------------------------------------

        private sealed class Handler : HttpMessageHandler
        {
            public HttpRequestMessage Last;
            public byte[] LastBody;
            public Func<HttpResponseMessage> Respond;
            protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage r, CancellationToken ct)
            {
                Last = r;
                LastBody = r.Content == null ? null : await r.Content.ReadAsByteArrayAsync();
                return Respond();
            }
        }

        private const string Token = "tok_0123456789abcdefghijklmnopqrstuvwxyzABCDEF";

        [Test]
        public async Task HttpTransportPostsTheFrameAndMapsStatuses()
        {
            var h = new Handler();
            using (var t = new HttpStudioCaptureTransport("https://maps.example.test/", _ => Task.FromResult(Token), h))
            {
                var map = Draft();
                var body = StudioUpload.Frame(StudioUpload.Manifest(Info(), map), map);
                h.Respond = () => new HttpResponseMessage((HttpStatusCode)202) { Content = new StringContent("{\"candidateId\":\"cand-1\",\"replayed\":false,\"state\":\"quarantined-at-submission\",\"qualityVerified\":false}") };
                var r = await t.SubmitAsync("space-1", "room-1", "task-1", body, CancellationToken.None);
                Assert.That((r.CandidateId, r.Replayed), Is.EqualTo(("cand-1", false)));
                Assert.That(h.Last.Method, Is.EqualTo(HttpMethod.Post));
                Assert.That(h.Last.RequestUri.ToString(), Is.EqualTo("https://maps.example.test/v1/spaces/space-1/maps/room-1/studio/tasks/task-1/capture"));
                Assert.That(h.Last.Headers.Authorization.ToString(), Is.EqualTo("Bearer " + Token));
                Assert.That(h.Last.Content.Headers.ContentType.ToString(), Is.EqualTo("application/octet-stream"));
                Assert.That(h.LastBody, Is.EqualTo(body));

                foreach (var (st, code, retry) in new[] {
                    (401, SdkErrorCode.Unauthorized, true), (403, SdkErrorCode.PermissionDenied, false), (404, SdkErrorCode.NotFound, true),
                    (409, SdkErrorCode.Conflict, false), (413, SdkErrorCode.InvalidArgument, false), (422, SdkErrorCode.InvalidArgument, false),
                    (429, SdkErrorCode.RateLimited, true), (503, SdkErrorCode.Network, true), (307, SdkErrorCode.Network, true) })
                {
                    h.Respond = () => new HttpResponseMessage((HttpStatusCode)st) { Content = new StringContent("{}") };
                    var e = Assert.ThrowsAsync<SdkException>(() => t.SubmitAsync("space-1", "room-1", "task-1", body, CancellationToken.None));
                    Assert.That((e.Code, e.Retryable), Is.EqualTo((code, retry)), "HTTP " + st);
                }
                h.Respond = () => new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{\"candidateId\":\"bad id\",\"replayed\":true}") };
                Assert.That(Assert.ThrowsAsync<SdkException>(() => t.SubmitAsync("space-1", "room-1", "task-1", body, CancellationToken.None)).Retryable, Is.True, "a malformed answer: try again later");
                h.Respond = () => throw new HttpRequestException("offline");
                Assert.That(Assert.ThrowsAsync<SdkException>(() => t.SubmitAsync("space-1", "room-1", "task-1", body, CancellationToken.None)).Code, Is.EqualTo(SdkErrorCode.Network));
                Assert.ThrowsAsync<SdkException>(() => t.SubmitAsync("space/1", "room-1", "task-1", body, CancellationToken.None));
            }
            using (var bad = new HttpStudioCaptureTransport("https://maps.example.test/", _ => Task.FromResult("short"), h))
                Assert.That(Assert.ThrowsAsync<SdkException>(() => bad.SubmitAsync("space-1", "room-1", "task-1", new byte[10], CancellationToken.None)).Code, Is.EqualTo(SdkErrorCode.Unauthorized));
            Assert.Throws<SdkException>(() => new HttpStudioCaptureTransport("http://maps.example.test/", _ => Task.FromResult(Token)), "plain HTTP only to loopback");
            Assert.Throws<SdkException>(() => new HttpStudioCaptureTransport("https://maps.example.test/api", _ => Task.FromResult(Token)));
            new HttpStudioCaptureTransport("http://127.0.0.1:8080/", _ => Task.FromResult(Token)).Dispose();
        }
        [Test]
        public async Task HttpTransportListsTheWorkersTasksAndRefusesBadLists()
        {
            var h = new Handler();
            using (var t = new HttpStudioCaptureTransport("https://maps.example.test/", _ => Task.FromResult(Token), h))
            {
                h.Respond = () => new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{\"tasks\":["
                    + "{\"taskId\":\"task-1\",\"spaceId\":\"space-1\",\"mapId\":\"room-1\",\"frameId\":\"frame-1\",\"baseRevision\":null,\"generation\":0,\"status\":\"assigned\",\"candidateId\":null},"
                    + "{\"taskId\":\"task-0\",\"spaceId\":\"space-1\",\"mapId\":\"room-1\",\"frameId\":\"frame-1\",\"baseRevision\":\"rev-2\",\"generation\":5,\"status\":\"quarantined\",\"candidateId\":\"cand-3\"}]}") };
                var tasks = await t.ListTasksAsync("space-1", "room-1", CancellationToken.None);
                Assert.That(h.Last.Method, Is.EqualTo(HttpMethod.Get));
                Assert.That(h.Last.RequestUri.ToString(), Is.EqualTo("https://maps.example.test/v1/spaces/space-1/maps/room-1/studio/tasks"));
                Assert.That(h.Last.Content, Is.Null);
                Assert.That(tasks.ConvertAll(x => (x.TaskId, x.Status, x.Generation, x.BaseRevision, x.CandidateId, x.CanCapture)), Is.EqualTo(new[] {
                    ("task-1", "assigned", 0L, (string)null, (string)null, true), ("task-0", "quarantined", 5L, "rev-2", "cand-3", false) }));

                // The task's own fields go into the capture: a draft of that task passes the manifest checks.
                var info = tasks[0].NewCapture();
                info.BuildId = "b1"; info.DurationMs = 1000; info.Frames = 10; info.TrackingFrames = 9;
                Assert.That(Ids.Valid(info.CaptureId) && info.TaskId == "task-1", Is.True);
                Assert.DoesNotThrow(() => StudioUpload.Manifest(info, Draft()));

                foreach (var bad in new[] {
                    "{\"tasks\":[{\"taskId\":\"t\",\"spaceId\":\"other\",\"mapId\":\"room-1\",\"frameId\":\"f\",\"baseRevision\":null,\"generation\":0,\"status\":\"assigned\",\"candidateId\":null}]}",
                    "{\"tasks\":[{\"taskId\":\"t\",\"spaceId\":\"space-1\",\"mapId\":\"room-1\",\"frameId\":\"f\",\"baseRevision\":null,\"generation\":0,\"status\":\"assigned\",\"candidateId\":\"c\"}]}",
                    "{\"tasks\":[{\"taskId\":\"t\",\"spaceId\":\"space-1\",\"mapId\":\"room-1\",\"frameId\":\"f\",\"baseRevision\":null,\"generation\":0,\"status\":\"published\",\"candidateId\":null}]}",
                    "{\"tasks\":[{\"taskId\":\"t\",\"spaceId\":\"space-1\",\"mapId\":\"room-1\",\"frameId\":\"f\",\"baseRevision\":null,\"generation\":-1,\"status\":\"assigned\",\"candidateId\":null}]}",
                    "{\"tasks\":[{\"taskId\":\"t\",\"spaceId\":\"space-1\",\"mapId\":\"room-1\",\"frameId\":\"f\",\"baseRevision\":null,\"generation\":0,\"status\":\"done\",\"candidateId\":null}]}",
                    "{\"tasks\":[{\"taskId\":\"t\",\"spaceId\":\"space-1\",\"mapId\":\"room-1\",\"frameId\":\"f\",\"baseRevision\":null,\"generation\":0,\"status\":\"assigned\",\"candidateId\":null},"
                    + "{\"taskId\":\"t\",\"spaceId\":\"space-1\",\"mapId\":\"room-1\",\"frameId\":\"f\",\"baseRevision\":null,\"generation\":0,\"status\":\"assigned\",\"candidateId\":null}]}",
                    "{\"tasks\":{}}", "{\"tasks\":[],\"more\":1}", "[]" })
                {
                    h.Respond = () => new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(bad) };
                    Assert.That(Assert.ThrowsAsync<SdkException>(() => t.ListTasksAsync("space-1", "room-1", CancellationToken.None)).Code, Is.EqualTo(SdkErrorCode.Internal), bad);
                }
                h.Respond = () => new HttpResponseMessage(HttpStatusCode.Unauthorized) { Content = new StringContent("{}") };
                Assert.That(Assert.ThrowsAsync<SdkException>(() => t.ListTasksAsync("space-1", "room-1", CancellationToken.None)).Code, Is.EqualTo(SdkErrorCode.Unauthorized));
                Assert.ThrowsAsync<SdkException>(() => t.ListTasksAsync("space 1", "room-1", CancellationToken.None));
            }
        }
    }
}
