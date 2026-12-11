using System;
using System.Collections.Generic;
using System.Globalization;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace ArMap.Sdk
{
    /// <summary>
    /// anchors-v2 transport for Unity: a C# port of ChatGPT's reference client contracts/sdk-anchor-client.mjs with
    /// the same rules (sdk-server-v1 "Transport"): HTTPS except loopback, no redirects, no cookies, explicit deadline
    /// and cancellation, bounded response (16 KiB), no automatic retries, returned scope/frame/revision/generation
    /// checked before a pose is used. Engine-free (System.Net.Http), so it runs in the CoreTests outside Unity.
    /// </summary>
    public sealed class HttpAnchorTransport : IAnchorTransport, IDisposable
    {
        private const int MaxResponseBytes = 16384;
        private readonly HttpClient _http;
        private readonly bool _ownsHttp;
        private readonly string _path;
        private readonly MapContext _c;
        private readonly Func<CancellationToken, Task<string>> _getToken;
        private readonly TimeSpan _timeout;

        /// <param name="handler">Optional message handler (tests); the default one follows no redirects and keeps no cookies.</param>
        public HttpAnchorTransport(string baseUrl, MapContext context, Func<CancellationToken, Task<string>> getToken, HttpMessageHandler handler = null, int timeoutMs = 10000)
        {
            if (!Uri.TryCreate(baseUrl, UriKind.Absolute, out var u)) throw Fail(SdkErrorCode.InvalidArgument);
            bool loopback = u.Host == "localhost" || u.Host == "127.0.0.1" || u.Host == "[::1]";
            if (!string.IsNullOrEmpty(u.UserInfo) || !string.IsNullOrEmpty(u.Query) || !string.IsNullOrEmpty(u.Fragment) || u.AbsolutePath != "/"
                || !(u.Scheme == "https" || (u.Scheme == "http" && loopback))) throw Fail(SdkErrorCode.InvalidArgument);
            if (context == null || !context.IsValid || getToken == null || timeoutMs < 1 || timeoutMs > 60000) throw Fail(SdkErrorCode.InvalidArgument);
            _c = context;
            _getToken = getToken;
            _timeout = TimeSpan.FromMilliseconds(timeoutMs);
            _path = u.GetLeftPart(UriPartial.Authority) + "/v1/spaces/" + context.SpaceId + "/maps/" + context.MapId + "/anchors";
            _ownsHttp = handler == null;
            _http = new HttpClient(handler ?? new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false }, _ownsHttp) { Timeout = System.Threading.Timeout.InfiniteTimeSpan };
        }

        public void Dispose() { if (_ownsHttp) _http.Dispose(); }

        public async Task<AnchorReceipt> CreateAsync(string idempotencyKey, RigidPose p, CancellationToken ct)
        {
            if (!Ids.Valid(idempotencyKey) || !Pose(p)) throw Fail(SdkErrorCode.InvalidArgument);
            var body = "{\"schema\":2,\"convention\":\"RH_Y_UP\",\"frameId\":\"" + _c.FrameId + "\",\"mapRevision\":\"" + _c.MapRevision + "\",\"generation\":"
                + _c.Generation.ToString(CultureInfo.InvariantCulture) + ",\"t\":[" + N(p.T.X) + "," + N(p.T.Y) + "," + N(p.T.Z) + "],\"q\":[" + N(p.Q.X) + "," + N(p.Q.Y) + "," + N(p.Q.Z) + "," + N(p.Q.W) + "]}";
            var d = await Request(HttpMethod.Post, _path, body, idempotencyKey, ct).ConfigureAwait(false) as Dictionary<string, object>;
            if (d == null || !(d.TryGetValue("anchorId", out var id) && id is string s && Ids.Valid(s)) || !(d.TryGetValue("replayed", out var r) && r is bool rb)) throw Fail(SdkErrorCode.Internal);
            return new AnchorReceipt(s, rb);
        }

        public async Task<AnchorRecord> ResolveAsync(string anchorId, CancellationToken ct)
        {
            if (!Ids.Valid(anchorId)) throw Fail(SdkErrorCode.InvalidArgument);
            var d = await Request(HttpMethod.Get, _path + "/" + anchorId, null, null, ct).ConfigureAwait(false) as Dictionary<string, object>;
            if (d == null) throw Fail(SdkErrorCode.Internal);
            string S(string k) => d.TryGetValue(k, out var v) ? v as string : null;
            bool hasNullCov = d.TryGetValue("covariance6", out var cov) && cov == null;
            var gs = S("generation");
            if (!(d.TryGetValue("schema", out var sc) && sc is double sd && sd == 2) || S("convention") != "RH_Y_UP" || S("anchorId") != anchorId
                || S("spaceId") != _c.SpaceId || S("mapId") != _c.MapId || !Ids.Valid(S("createdRevision")) || !Ids.Valid(S("mapRevision")) || !Ids.Valid(S("frameId"))
                || !Decimal(gs, out var gen) || !Vec(d, "t", 3, 1000, out var t) || !Vec(d, "q", 4, 1, out var q) || !hasNullCov) throw Fail(SdkErrorCode.Internal);
            var pose = new RigidPose(new V3(t[0], t[1], t[2]), new Q4(q[0], q[1], q[2], q[3]));
            if (!Pose(pose)) throw Fail(SdkErrorCode.Internal);
            if (S("frameId") != _c.FrameId || S("mapRevision") != _c.MapRevision || gen != _c.Generation) throw Fail(SdkErrorCode.RevisionMismatch);
            var conv = MarkerSpatialSession.LocalConvention;
            return new AnchorRecord
            {
                Id = anchorId,
                Pose = new SdkPose(new FrameRef(FrameKind.Map, _c.FrameId, _c.MapRevision, conv), new FrameRef(FrameKind.Anchor, anchorId, S("createdRevision"), conv), pose),
                CreatedRevision = S("createdRevision"),
                MapRevision = _c.MapRevision,
                Generation = _c.Generation,
                Covariance6 = null,
            };
        }

        private async Task<object> Request(HttpMethod method, string url, string body, string idempotencyKey, CancellationToken ct)
        {
            if (ct.IsCancellationRequested) throw Fail(SdkErrorCode.Cancelled);
            using (var deadline = new CancellationTokenSource(_timeout))
            using (var linked = CancellationTokenSource.CreateLinkedTokenSource(ct, deadline.Token))
            {
                try
                {
                    // The token provider must itself honour the token.
                    var token = await _getToken(linked.Token).ConfigureAwait(false);
                    linked.Token.ThrowIfCancellationRequested();
                    if (!Token(token)) throw Fail(SdkErrorCode.Unauthorized);
                    using (var req = new HttpRequestMessage(method, url))
                    {
                        req.Headers.TryAddWithoutValidation("authorization", "Bearer " + token);
                        req.Headers.CacheControl = new System.Net.Http.Headers.CacheControlHeaderValue { NoStore = true };
                        if (idempotencyKey != null) req.Headers.TryAddWithoutValidation("idempotency-key", idempotencyKey);
                        if (body != null) req.Content = new StringContent(body, Encoding.UTF8, "application/json");
                        using (var res = await _http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, linked.Token).ConfigureAwait(false))
                        {
                            int st = (int)res.StatusCode;
                            if (st < 200 || st > 299)
                            {
                                if (st == 401 || st == 403) throw Fail(SdkErrorCode.Unauthorized);
                                if (st == 404) throw Fail(SdkErrorCode.NotFound);
                                if (st == 409) throw Fail(SdkErrorCode.Conflict);
                                if (st == 429) throw Fail(SdkErrorCode.RateLimited, true);
                                if (st >= 500 || (st >= 300 && st < 400)) throw Fail(SdkErrorCode.Network, true); // redirects are never followed
                                throw Fail(SdkErrorCode.InvalidArgument);
                            }
                            var bytes = await ReadBounded(res, linked.Token).ConfigureAwait(false);
                            string text;
                            try { text = new UTF8Encoding(false, true).GetString(bytes); }
                            catch (ArgumentException) { throw Fail(SdkErrorCode.Internal); }
                            try { return StrictJson.Parse(text); }
                            catch (StrictJson.JsonException) { throw Fail(SdkErrorCode.Internal); }
                            catch (FormatException) { throw Fail(SdkErrorCode.Internal); }
                        }
                    }
                }
                catch (SdkException) when (!linked.IsCancellationRequested) { throw; }
                catch (Exception) when (ct.IsCancellationRequested) { throw Fail(SdkErrorCode.Cancelled); }
                catch (Exception) when (deadline.IsCancellationRequested) { throw Fail(SdkErrorCode.Network, true); }
                catch (SdkException) { throw; }
                catch (Exception) { throw Fail(SdkErrorCode.Network, true); }
            }
        }

        private static async Task<byte[]> ReadBounded(HttpResponseMessage res, CancellationToken ct)
        {
            if (res.Content == null) throw Fail(SdkErrorCode.Internal);
            using (var s = await res.Content.ReadAsStreamAsync().ConfigureAwait(false))
            using (var ms = new System.IO.MemoryStream())
            {
                var buf = new byte[4096];
                for (;;)
                {
                    int n = await s.ReadAsync(buf, 0, buf.Length, ct).ConfigureAwait(false);
                    if (n == 0) break;
                    if (ms.Length + n > MaxResponseBytes) throw Fail(SdkErrorCode.Internal);
                    ms.Write(buf, 0, n);
                }
                return ms.ToArray();
            }
        }

        private static SdkException Fail(SdkErrorCode code, bool retryable = false) => new SdkException(code, "anchor transport: " + code, retryable);
        private static string N(double v) => v.ToString("R", CultureInfo.InvariantCulture);
        private static bool Fin(double v) => !double.IsNaN(v) && !double.IsInfinity(v);
        private static bool Pose(RigidPose p) =>
            p.IsRigid && Math.Abs(p.T.X) <= 1000 && Math.Abs(p.T.Y) <= 1000 && Math.Abs(p.T.Z) <= 1000;
        private static bool Token(string t)
        {
            if (t == null || t.Length < 43 || t.Length > 128) return false;
            foreach (var c in t) if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-')) return false;
            return true;
        }
        private static bool Decimal(string s, out long v)
        {
            v = 0;
            if (string.IsNullOrEmpty(s) || (s.Length > 1 && s[0] == '0')) return false;
            foreach (var c in s) if (c < '0' || c > '9') return false;
            return long.TryParse(s, NumberStyles.None, CultureInfo.InvariantCulture, out v) && v <= Ids.MaxSafeInteger;
        }
        private static bool Vec(Dictionary<string, object> d, string k, int n, double max, out double[] r)
        {
            r = null;
            if (!d.TryGetValue(k, out var o) || !(o is List<object> a) || a.Count != n) return false;
            r = new double[n];
            for (int i = 0; i < n; i++) { if (!(a[i] is double x) || !Fin(x) || Math.Abs(x) > max) return false; r[i] = x; }
            return true;
        }
    }
}
