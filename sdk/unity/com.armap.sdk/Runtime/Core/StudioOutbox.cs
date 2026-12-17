using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace ArMap.Sdk
{
    /// <summary>The server's answer to a Studio capture: a candidate in quarantine, never a published map.</summary>
    public sealed class StudioSubmitReceipt
    {
        public readonly string CandidateId;
        /// <summary>True when the server had this exact capture already (an earlier try reached it).</summary>
        public readonly bool Replayed;
        public StudioSubmitReceipt(string candidateId, bool replayed) { CandidateId = candidateId; Replayed = replayed; }
    }

    /// <summary>
    /// A Studio task assigned to the signed-in worker (studio-task-http-v1 GET …/studio/tasks). Status: assigned,
    /// cancelled, stale, quarantined, accepted, rejected or published; only "assigned" takes a capture.
    /// </summary>
    public sealed class StudioTask
    {
        public string TaskId, SpaceId, MapId, FrameId, BaseRevision, Status, CandidateId;
        public long Generation;
        public bool CanCapture => Status == "assigned";

        /// <summary>The capture fields that come from this task; the caller fills the rest (build, duration, quality).</summary>
        public StudioCaptureInfo NewCapture() => new StudioCaptureInfo
        {
            CaptureId = StudioUpload.NewCaptureId(), TaskId = TaskId, SpaceId = SpaceId, MapId = MapId, FrameId = FrameId,
            BaseRevision = BaseRevision, Generation = Generation,
        };
    }

    /// <summary>Sends one framed Studio upload (<see cref="StudioUpload.Frame"/>).</summary>
    public interface IStudioCaptureTransport
    {
        /// <summary>Throws <see cref="SdkException"/>; Retryable means "the same bytes may be sent again later".</summary>
        Task<StudioSubmitReceipt> SubmitAsync(string spaceId, string mapId, string taskId, byte[] body, CancellationToken ct);
    }

    /// <summary>
    /// POST /v1/spaces/{spaceId}/maps/{mapId}/studio/tasks/{taskId}/capture (studio-upload-v1), application/octet-stream,
    /// Bearer token from the provider for each request (never stored). HTTPS except loopback, no redirects, no
    /// cookies, explicit deadline, bounded response, no automatic retries (the <see cref="StudioOutbox"/> retries).
    /// </summary>
    public sealed class HttpStudioCaptureTransport : IStudioCaptureTransport, IDisposable
    {
        private const int MaxResponseBytes = 4096;
        private const int MaxTaskListBytes = 131072;  // 256 tasks
        private readonly HttpClient _http;
        private readonly bool _ownsHttp;
        private readonly string _root;
        private readonly Func<CancellationToken, Task<string>> _getToken;
        private readonly TimeSpan _timeout;

        /// <param name="timeoutMs">Whole request, upload included (a 10 MB map on a slow link needs time).</param>
        public HttpStudioCaptureTransport(string baseUrl, Func<CancellationToken, Task<string>> getToken, HttpMessageHandler handler = null, int timeoutMs = 60000)
        {
            if (!Uri.TryCreate(baseUrl, UriKind.Absolute, out var u)) throw Fail(SdkErrorCode.InvalidArgument);
            bool loopback = u.Host == "localhost" || u.Host == "127.0.0.1" || u.Host == "[::1]";
            if (!string.IsNullOrEmpty(u.UserInfo) || !string.IsNullOrEmpty(u.Query) || !string.IsNullOrEmpty(u.Fragment) || u.AbsolutePath != "/"
                || !(u.Scheme == "https" || (u.Scheme == "http" && loopback))) throw Fail(SdkErrorCode.InvalidArgument);
            if (getToken == null || timeoutMs < 1 || timeoutMs > 600000) throw Fail(SdkErrorCode.InvalidArgument);
            _root = u.GetLeftPart(UriPartial.Authority);
            _getToken = getToken;
            _timeout = TimeSpan.FromMilliseconds(timeoutMs);
            _ownsHttp = handler == null;
            _http = new HttpClient(handler ?? new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false }, _ownsHttp) { Timeout = System.Threading.Timeout.InfiniteTimeSpan };
        }

        public void Dispose() { if (_ownsHttp) _http.Dispose(); }

        public async Task<StudioSubmitReceipt> SubmitAsync(string spaceId, string mapId, string taskId, byte[] body, CancellationToken ct)
        {
            if (!Ids.Valid(spaceId) || !Ids.Valid(mapId) || !Ids.Valid(taskId) || body == null || body.Length < 6
                || body.Length > 4 + StudioUpload.MaxManifestBytes + StudioUpload.MaxMapBytes) throw Fail(SdkErrorCode.InvalidArgument);
            string url = _root + "/v1/spaces/" + spaceId + "/maps/" + mapId + "/studio/tasks/" + taskId + "/capture";
            var d = await Send(HttpMethod.Post, url, body, MaxResponseBytes, ct).ConfigureAwait(false) as Dictionary<string, object>;
            if (d == null || !(d.TryGetValue("candidateId", out var c) && c is string cs && Ids.Valid(cs))
                || !(d.TryGetValue("replayed", out var r) && r is bool rb)) throw Fail(SdkErrorCode.Internal, true);
            return new StudioSubmitReceipt(cs, rb);
        }

        /// <summary>The signed-in worker's tasks on this map (at most 256). Throws <see cref="SdkException"/> as <see cref="ForStatus"/>.</summary>
        public async Task<List<StudioTask>> ListTasksAsync(string spaceId, string mapId, CancellationToken ct)
        {
            if (!Ids.Valid(spaceId) || !Ids.Valid(mapId)) throw Fail(SdkErrorCode.InvalidArgument);
            string url = _root + "/v1/spaces/" + spaceId + "/maps/" + mapId + "/studio/tasks";
            var d = await Send(HttpMethod.Get, url, null, MaxTaskListBytes, ct).ConfigureAwait(false) as Dictionary<string, object>;
            if (d == null || d.Count != 1 || !(d.TryGetValue("tasks", out var tv) && tv is List<object> list) || list.Count > 256) throw Fail(SdkErrorCode.Internal, true);
            var r = new List<StudioTask>();
            var seen = new HashSet<string>();
            foreach (var o in list)
            {
                var t = o as Dictionary<string, object>;
                if (t == null) throw Fail(SdkErrorCode.Internal, true);
                var task = new StudioTask
                {
                    TaskId = Str(t, "taskId"), SpaceId = Str(t, "spaceId"), MapId = Str(t, "mapId"), FrameId = Str(t, "frameId"),
                    BaseRevision = Str(t, "baseRevision"), Status = Str(t, "status"), CandidateId = Str(t, "candidateId"),
                };
                bool candidateState = task.Status == "quarantined" || task.Status == "accepted" || task.Status == "rejected" || task.Status == "published";
                bool known = candidateState || task.Status == "assigned" || task.Status == "cancelled" || task.Status == "stale";
                if (!Ids.Valid(task.TaskId) || !seen.Add(task.TaskId) || task.SpaceId != spaceId || task.MapId != mapId || !Ids.Valid(task.FrameId)
                    || !(t.TryGetValue("baseRevision", out var br) && (br == null || Ids.Valid(br as string)))
                    || !(t.TryGetValue("generation", out var g) && g is double gd && gd >= 0 && gd <= Ids.MaxSafeInteger && gd == Math.Floor(gd))
                    || !known || !(t.TryGetValue("candidateId", out var cv) && (candidateState ? Ids.Valid(cv as string) : cv == null)))
                    throw Fail(SdkErrorCode.Internal, true);
                task.Generation = (long)(double)t["generation"];
                r.Add(task);
            }
            return r;
        }

        private static string Str(Dictionary<string, object> d, string k) => d.TryGetValue(k, out var v) ? v as string : null;

        private async Task<object> Send(HttpMethod method, string url, byte[] body, int maxResponse, CancellationToken ct)
        {
            if (ct.IsCancellationRequested) throw Fail(SdkErrorCode.Cancelled);
            using (var deadline = new CancellationTokenSource(_timeout))
            using (var linked = CancellationTokenSource.CreateLinkedTokenSource(ct, deadline.Token))
            {
                try
                {
                    string token = await _getToken(linked.Token).ConfigureAwait(false);
                    if (!AnchorHttp.ValidToken(token)) throw Fail(SdkErrorCode.Unauthorized, true);
                    using (var req = new HttpRequestMessage(method, url))
                    {
                        req.Headers.TryAddWithoutValidation("authorization", "Bearer " + token);
                        req.Headers.TryAddWithoutValidation("accept", "application/json");
                        req.Headers.CacheControl = new CacheControlHeaderValue { NoStore = true };
                        if (body != null)
                        {
                            req.Content = new ByteArrayContent(body);
                            req.Content.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
                        }
                        using (var res = await _http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, linked.Token).ConfigureAwait(false))
                        {
                            int st = (int)res.StatusCode;
                            if (st < 200 || st > 299) throw ForStatus(st);
                            return await ReadJson(res, maxResponse, linked.Token).ConfigureAwait(false);
                        }
                    }
                }
                catch (SdkException) when (!linked.IsCancellationRequested) { throw; }
                catch (Exception) when (ct.IsCancellationRequested) { throw Fail(SdkErrorCode.Cancelled, true); }
                catch (Exception) when (deadline.IsCancellationRequested) { throw Fail(SdkErrorCode.Network, true); }
                catch (SdkException) { throw; }
                catch (Exception) { throw Fail(SdkErrorCode.Network, true); }
            }
        }

        /// <summary>
        /// studio-upload-v1 statuses. Kept for a later try (same bytes): 401 (sign in again), 403 (the server also
        /// answers 403 for an expired or unknown session, so a capture is not dropped for it; the task list tells
        /// whether the task is still this worker's), 404 (route not enabled on this server yet), 429, 5xx, redirects.
        /// Final: 400/413/422 (the capture is malformed), 409 (task changed or a different capture already went in:
        /// needs a new assignment).
        /// </summary>
        public static SdkException ForStatus(int st)
        {
            if (st == 401) return Fail(SdkErrorCode.Unauthorized, true);
            if (st == 403) return Fail(SdkErrorCode.PermissionDenied, true);
            if (st == 404) return Fail(SdkErrorCode.NotFound, true);
            if (st == 409) return Fail(SdkErrorCode.Conflict);
            if (st == 429) return Fail(SdkErrorCode.RateLimited, true);
            if (st >= 500 || (st >= 300 && st < 400)) return Fail(SdkErrorCode.Network, true);
            return Fail(SdkErrorCode.InvalidArgument);
        }

        private static async Task<object> ReadJson(HttpResponseMessage res, int maxBytes, CancellationToken ct)
        {
            if (res.Content == null) throw Fail(SdkErrorCode.Internal, true);
            using (var s = await res.Content.ReadAsStreamAsync().ConfigureAwait(false))
            using (var ms = new MemoryStream())
            {
                var buf = new byte[1024];
                for (;;)
                {
                    int n = await s.ReadAsync(buf, 0, buf.Length, ct).ConfigureAwait(false);
                    if (n == 0) break;
                    if (ms.Length + n > maxBytes) throw Fail(SdkErrorCode.Internal, true);
                    ms.Write(buf, 0, n);
                }
                try { return StrictJson.Parse(new UTF8Encoding(false, true).GetString(ms.ToArray())); }
                catch (Exception) { throw Fail(SdkErrorCode.Internal, true); }
            }
        }

        private static SdkException Fail(SdkErrorCode code, bool retryable = false) => new SdkException(code, "studio transport: " + code, retryable);
    }

    public enum StudioOutboxState { Pending, Submitted, Rejected }

    public sealed class StudioOutboxItem
    {
        public string CaptureId, TaskId, SpaceId, MapId;
        public StudioOutboxState State;
        public int Attempts;
        /// <summary>Set once the server took the capture.</summary>
        public string CandidateId;
        public bool Replayed;
        /// <summary>Why the last try failed (an <see cref="SdkErrorCode"/> name), or null.</summary>
        public string LastError;
    }

    /// <summary>
    /// Offline queue of Studio captures on the device (studio-task-v1 "offline submission"): each capture keeps its
    /// exact map bytes and manifest bytes until the server answers, so every retry sends the same bytes with the
    /// same capture id. No token is ever written here, and no camera images: only the map draft and its manifest.
    /// Put the folder in app-private storage (Application.persistentDataPath on Android). Not thread-safe: use from one thread.
    /// </summary>
    public sealed class StudioOutbox
    {
        private readonly string _root;

        public StudioOutbox(string rootDir)
        {
            if (string.IsNullOrEmpty(rootDir)) throw new ArgumentException("rootDir");
            _root = rootDir;
        }

        /// <summary>Keep a capture for sending. Builds and checks the manifest now, so a bad capture fails here, not later.</summary>
        public StudioOutboxItem Add(StudioCaptureInfo info, byte[] mapBytes)
        {
            var manifest = StudioUpload.Manifest(info, mapBytes);
            string dir = Path.Combine(_root, info.CaptureId);
            if (Directory.Exists(dir)) throw new SdkException(SdkErrorCode.Conflict, "studio outbox: capture id already queued", false);
            Directory.CreateDirectory(_root);
            string tmp = Path.Combine(_root, ".tmp-" + info.CaptureId);
            if (Directory.Exists(tmp)) Directory.Delete(tmp, true);
            Directory.CreateDirectory(tmp);
            File.WriteAllBytes(Path.Combine(tmp, "map.json"), mapBytes);
            File.WriteAllBytes(Path.Combine(tmp, "manifest.json"), manifest);
            var item = new StudioOutboxItem { CaptureId = info.CaptureId, TaskId = info.TaskId, SpaceId = info.SpaceId, MapId = info.MapId, State = StudioOutboxState.Pending };
            WriteState(tmp, item);
            Directory.Move(tmp, dir);  // the capture appears whole or not at all
            return item;
        }

        /// <summary>Queued captures, oldest first.</summary>
        public List<StudioOutboxItem> Items()
        {
            var list = new List<(DateTime, StudioOutboxItem)>();
            if (!Directory.Exists(_root)) return new List<StudioOutboxItem>();
            foreach (var dir in Directory.GetDirectories(_root))
            {
                if (Path.GetFileName(dir).StartsWith(".", StringComparison.Ordinal)) continue;
                var it = ReadState(dir);
                if (it != null) list.Add((Directory.GetCreationTimeUtc(dir), it));
            }
            list.Sort((a, b) => a.Item1 != b.Item1 ? a.Item1.CompareTo(b.Item1) : string.CompareOrdinal(a.Item2.CaptureId, b.Item2.CaptureId));
            return list.ConvertAll(x => x.Item2);
        }

        /// <summary>
        /// Send one pending capture. Returns its new state; a transient failure (network, sign-in, server not ready)
        /// leaves it pending for the next try with the same bytes. Cancellation is rethrown and changes nothing.
        /// </summary>
        public async Task<StudioOutboxItem> SubmitAsync(string captureId, IStudioCaptureTransport transport, CancellationToken ct)
        {
            if (!Ids.Valid(captureId) || transport == null) throw new SdkException(SdkErrorCode.InvalidArgument, "studio outbox: argument", false);
            string dir = Path.Combine(_root, captureId);
            var item = ReadState(dir) ?? throw new SdkException(SdkErrorCode.NotFound, "studio outbox: no such capture", false);
            if (item.State != StudioOutboxState.Pending) return item;
            var map = File.ReadAllBytes(Path.Combine(dir, "map.json"));
            var manifest = File.ReadAllBytes(Path.Combine(dir, "manifest.json"));
            if (!ManifestMatches(manifest, map))
            {
                item.State = StudioOutboxState.Rejected;
                item.LastError = "LocalCopyDamaged";
                WriteState(dir, item);
                return item;
            }
            item.Attempts++;
            WriteState(dir, item);
            try
            {
                var r = await transport.SubmitAsync(item.SpaceId, item.MapId, item.TaskId, StudioUpload.Frame(manifest, map), ct).ConfigureAwait(false);
                item.State = StudioOutboxState.Submitted;
                item.CandidateId = r.CandidateId;
                item.Replayed = r.Replayed;
                item.LastError = null;
            }
            catch (SdkException e) when (e.Code == SdkErrorCode.Cancelled || ct.IsCancellationRequested) { throw; }
            catch (SdkException e)
            {
                item.LastError = e.Code.ToString();
                if (!e.Retryable) item.State = StudioOutboxState.Rejected;
            }
            WriteState(dir, item);
            return item;
        }

        /// <summary>Try every pending capture once, oldest first. Returns how many the server took.</summary>
        public async Task<int> SubmitPendingAsync(IStudioCaptureTransport transport, CancellationToken ct)
        {
            int ok = 0;
            foreach (var it in Items())
                if (it.State == StudioOutboxState.Pending && (await SubmitAsync(it.CaptureId, transport, ct).ConfigureAwait(false)).State == StudioOutboxState.Submitted) ok++;
            return ok;
        }

        /// <summary>Delete a capture from the device (after it was taken, or when the user drops it).</summary>
        public void Remove(string captureId)
        {
            if (!Ids.Valid(captureId)) throw new SdkException(SdkErrorCode.InvalidArgument, "studio outbox: argument", false);
            string dir = Path.Combine(_root, captureId);
            if (Directory.Exists(dir)) Directory.Delete(dir, true);
        }

        /// <summary>The stored map bytes still hash to the manifest's mapSha256.</summary>
        private static bool ManifestMatches(byte[] manifest, byte[] map)
        {
            try
            {
                var d = StrictJson.Parse(new UTF8Encoding(false, true).GetString(manifest)) as Dictionary<string, object>;
                return d != null && d.TryGetValue("mapSha256", out var h) && h as string == StudioUpload.Sha256Hex(map);
            }
            catch (Exception) { return false; }
        }

        private static void WriteState(string dir, StudioOutboxItem it)
        {
            string json = "{\"captureId\":\"" + it.CaptureId + "\",\"taskId\":\"" + it.TaskId + "\",\"spaceId\":\"" + it.SpaceId + "\",\"mapId\":\"" + it.MapId
                + "\",\"state\":\"" + it.State + "\",\"attempts\":" + it.Attempts.ToString(CultureInfo.InvariantCulture)
                + ",\"candidateId\":" + (it.CandidateId == null ? "null" : "\"" + it.CandidateId + "\"")
                + ",\"replayed\":" + (it.Replayed ? "true" : "false")
                + ",\"lastError\":" + (it.LastError == null ? "null" : "\"" + it.LastError + "\"") + "}";
            string path = Path.Combine(dir, "state.json"), tmp = path + ".tmp";
            File.WriteAllText(tmp, json, new UTF8Encoding(false));
            if (File.Exists(path)) File.Delete(path);
            File.Move(tmp, path);
        }

        private static StudioOutboxItem ReadState(string dir)
        {
            string path = Path.Combine(dir, "state.json");
            if (!File.Exists(path))
            {
                // A crash between delete and move leaves only the temp copy.
                if (!File.Exists(path + ".tmp")) return null;
                path += ".tmp";
            }
            try
            {
                var d = (Dictionary<string, object>)StrictJson.Parse(File.ReadAllText(path, Encoding.UTF8));
                var it = new StudioOutboxItem
                {
                    CaptureId = (string)d["captureId"], TaskId = (string)d["taskId"], SpaceId = (string)d["spaceId"], MapId = (string)d["mapId"],
                    State = (StudioOutboxState)Enum.Parse(typeof(StudioOutboxState), (string)d["state"]),
                    Attempts = (int)(double)d["attempts"], CandidateId = d["candidateId"] as string, Replayed = (bool)d["replayed"], LastError = d["lastError"] as string,
                };
                return Ids.Valid(it.CaptureId) && Ids.Valid(it.TaskId) && Ids.Valid(it.SpaceId) && Ids.Valid(it.MapId) ? it : null;
            }
            catch (Exception) { return null; }
        }
    }
}
