using System;
using System.Collections.Generic;
using System.Globalization;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace ArMap.Sdk
{
    /// <summary>
    /// Shared HTTP layer of HttpAnchorTransport and HttpSpatialSyncClient, with the rules of sdk-server-v1 "Transport":
    /// HTTPS except loopback, no redirects, no cookies, explicit deadline and cancellation, bounded response, no
    /// automatic retries. Engine-free (System.Net.Http).
    /// </summary>
    internal sealed class AnchorHttp : IDisposable
    {
        private readonly HttpClient _http;
        private readonly bool _ownsHttp;
        private readonly Func<CancellationToken, Task<string>> _getToken;
        public readonly TimeSpan Timeout;
        /// <summary>…/v1/spaces/{space}/maps/{map}</summary>
        public readonly string MapRoot;

        public AnchorHttp(string baseUrl, MapContext context, Func<CancellationToken, Task<string>> getToken, HttpMessageHandler handler, int timeoutMs)
        {
            if (!Uri.TryCreate(baseUrl, UriKind.Absolute, out var u)) throw Fail(SdkErrorCode.InvalidArgument);
            bool loopback = u.Host == "localhost" || u.Host == "127.0.0.1" || u.Host == "[::1]";
            if (!string.IsNullOrEmpty(u.UserInfo) || !string.IsNullOrEmpty(u.Query) || !string.IsNullOrEmpty(u.Fragment) || u.AbsolutePath != "/"
                || !(u.Scheme == "https" || (u.Scheme == "http" && loopback))) throw Fail(SdkErrorCode.InvalidArgument);
            if (context == null || !context.IsValid || getToken == null || timeoutMs < 1 || timeoutMs > 60000) throw Fail(SdkErrorCode.InvalidArgument);
            _getToken = getToken;
            Timeout = TimeSpan.FromMilliseconds(timeoutMs);
            MapRoot = u.GetLeftPart(UriPartial.Authority) + "/v1/spaces/" + context.SpaceId + "/maps/" + context.MapId;
            _ownsHttp = handler == null;
            _http = new HttpClient(handler ?? new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false }, _ownsHttp) { Timeout = System.Threading.Timeout.InfiniteTimeSpan };
        }

        public void Dispose() { if (_ownsHttp) _http.Dispose(); }

        /// <summary>One bearer token from the provider, under its own deadline. The provider must honour the token.</summary>
        public async Task<string> TokenAsync(CancellationToken ct)
        {
            if (ct.IsCancellationRequested) throw Fail(SdkErrorCode.Cancelled);
            using (var deadline = new CancellationTokenSource(Timeout))
            using (var linked = CancellationTokenSource.CreateLinkedTokenSource(ct, deadline.Token))
            {
                string token;
                try
                {
                    token = await _getToken(linked.Token).ConfigureAwait(false);
                    linked.Token.ThrowIfCancellationRequested();
                }
                catch (Exception) when (ct.IsCancellationRequested) { throw Fail(SdkErrorCode.Cancelled); }
                catch (Exception) when (deadline.IsCancellationRequested) { throw Fail(SdkErrorCode.Network, true); }
                catch (SdkException) { throw; }
                catch (Exception) { throw Fail(SdkErrorCode.Network, true); }
                if (!ValidToken(token)) throw Fail(SdkErrorCode.Unauthorized);
                return token;
            }
        }

        /// <summary>One request with a token already obtained; parsed strict JSON of a 2xx response.</summary>
        public async Task<object> RequestAsync(HttpMethod method, string url, string body, string idempotencyKey, string token, int maxBytes, CancellationToken ct)
        {
            if (ct.IsCancellationRequested) throw Fail(SdkErrorCode.Cancelled);
            using (var deadline = new CancellationTokenSource(Timeout))
            using (var linked = CancellationTokenSource.CreateLinkedTokenSource(ct, deadline.Token))
            {
                try
                {
                    using (var req = new HttpRequestMessage(method, url))
                    {
                        req.Headers.TryAddWithoutValidation("authorization", "Bearer " + token);
                        req.Headers.TryAddWithoutValidation("accept", "application/json");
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
                                if (st == 409) throw new SdkException(SdkErrorCode.Conflict, "anchor transport: " + SdkErrorCode.Conflict, false, null, await ConflictReasonOf(res, linked.Token).ConfigureAwait(false));
                                // A rate limit carries retry-after and is transient; an exhausted quota (no header) is not.
                                if (st == 429) throw Fail(SdkErrorCode.RateLimited, res.Headers.RetryAfter != null);
                                if (st >= 500 || (st >= 300 && st < 400)) throw Fail(SdkErrorCode.Network, true); // redirects are never followed
                                throw Fail(SdkErrorCode.InvalidArgument);
                            }
                            var bytes = await ReadBounded(res, maxBytes, linked.Token).ConfigureAwait(false);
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

        /// <summary>409 body reason (sdk-server-v1); null when absent, unknown, oversized or malformed.</summary>
        private static async Task<ConflictReason?> ConflictReasonOf(HttpResponseMessage res, CancellationToken ct)
        {
            try
            {
                var bytes = await ReadBounded(res, 256, ct).ConfigureAwait(false);
                var o = StrictJson.Parse(new UTF8Encoding(false, true).GetString(bytes)) as Dictionary<string, object>;
                if (o == null || !o.TryGetValue("reason", out var r)) return null;
                if (r as string == "STALE_VERSION") return ConflictReason.StaleVersion;
                if (r as string == "IDEMPOTENCY_CONFLICT") return ConflictReason.IdempotencyConflict;
                return null;
            }
            catch (OperationCanceledException) { throw; }
            catch (Exception) { return null; }
        }

        private static async Task<byte[]> ReadBounded(HttpResponseMessage res, int maxBytes, CancellationToken ct)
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
                    if (ms.Length + n > maxBytes) throw Fail(SdkErrorCode.Internal);
                    ms.Write(buf, 0, n);
                }
                return ms.ToArray();
            }
        }

        public static SdkException Fail(SdkErrorCode code, bool retryable = false) => new SdkException(code, "anchor transport: " + code, retryable);

        public static bool ValidToken(string t)
        {
            if (t == null || t.Length < 43 || t.Length > 128) return false;
            foreach (var c in t) if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-')) return false;
            return true;
        }
    }

    /// <summary>anchors-v2 wire format (schema 2, RH_Y_UP) ↔ SDK records, shared by the transports.</summary>
    internal static class AnchorWire
    {
        public static string N(double v) => v.ToString("R", CultureInfo.InvariantCulture);
        public static bool Fin(double v) => !double.IsNaN(v) && !double.IsInfinity(v);
        public static bool Pose(RigidPose p) => p.IsRigid && Math.Abs(p.T.X) <= 1000 && Math.Abs(p.T.Y) <= 1000 && Math.Abs(p.T.Z) <= 1000;
        public static string PoseJson(RigidPose p) =>
            "\"t\":[" + N(p.T.X) + "," + N(p.T.Y) + "," + N(p.T.Z) + "],\"q\":[" + N(p.Q.X) + "," + N(p.Q.Y) + "," + N(p.Q.Z) + "," + N(p.Q.W) + "]";

        /// <summary>Non-negative decimal string without leading zeros, at most int64 (generation, cursor).</summary>
        public static bool Decimal(string s, out long v)
        {
            v = 0;
            if (string.IsNullOrEmpty(s) || s.Length > 19 || (s.Length > 1 && s[0] == '0')) return false;
            foreach (var c in s) if (c < '0' || c > '9') return false;
            return long.TryParse(s, NumberStyles.None, CultureInfo.InvariantCulture, out v);
        }

        /// <summary>Per-anchor edit version (anchor-lifecycle-v1): positive decimal string, int64.</summary>
        public static bool Version(string s) => Decimal(s, out var v) && v >= 1;

        /// <summary>Successful PATCH/DELETE must advance exactly one version; never convert to double or overflow.</summary>
        public static bool IsNextVersion(string submitted, string received) =>
            Decimal(submitted, out var before) && before >= 1 && before < long.MaxValue &&
            Decimal(received, out var after) && after == before + 1;

        public static bool Vec(Dictionary<string, object> d, string k, int n, double max, out double[] r)
        {
            r = null;
            if (!d.TryGetValue(k, out var o) || !(o is List<object> a) || a.Count != n) return false;
            r = new double[n];
            for (int i = 0; i < n; i++) { if (!(a[i] is double x) || !Fin(x) || Math.Abs(x) > max) return false; r[i] = x; }
            return true;
        }

        public static string S(Dictionary<string, object> d, string k) => d.TryGetValue(k, out var v) ? v as string : null;

        /// <summary>
        /// A schema-2 anchor of this map context. Malformed or foreign scope → Internal; another frame, revision or
        /// generation → RevisionMismatch. expectedId null accepts any valid id.
        /// </summary>
        public static AnchorRecord Record(object o, MapContext c, string expectedId)
        {
            if (!(o is Dictionary<string, object> d)) throw AnchorHttp.Fail(SdkErrorCode.Internal);
            bool hasNullCov = d.TryGetValue("covariance6", out var cov) && cov == null;
            var id = S(d, "anchorId");
            if (!(d.TryGetValue("schema", out var sc) && sc is double sd && sd == 2) || S(d, "convention") != "RH_Y_UP" || !Ids.Valid(id) || (expectedId != null && id != expectedId)
                || S(d, "spaceId") != c.SpaceId || S(d, "mapId") != c.MapId || !Ids.Valid(S(d, "createdRevision")) || !Ids.Valid(S(d, "mapRevision")) || !Ids.Valid(S(d, "frameId"))
                || !Decimal(S(d, "generation"), out var gen) || gen > Ids.MaxSafeInteger || !Version(S(d, "anchorVersion")) || !Vec(d, "t", 3, 1000, out var t) || !Vec(d, "q", 4, 1, out var q) || !hasNullCov)
                throw AnchorHttp.Fail(SdkErrorCode.Internal);
            var pose = new RigidPose(new V3(t[0], t[1], t[2]), new Q4(q[0], q[1], q[2], q[3]));
            if (!Pose(pose)) throw AnchorHttp.Fail(SdkErrorCode.Internal);
            if (S(d, "frameId") != c.FrameId || S(d, "mapRevision") != c.MapRevision || gen != c.Generation) throw AnchorHttp.Fail(SdkErrorCode.RevisionMismatch);
            var conv = MarkerSpatialSession.LocalConvention;
            return new AnchorRecord
            {
                Id = id,
                AnchorVersion = S(d, "anchorVersion"),
                Pose = new SdkPose(new FrameRef(FrameKind.Map, c.FrameId, c.MapRevision, conv), new FrameRef(FrameKind.Anchor, id, S(d, "createdRevision"), conv), pose),
                CreatedRevision = S(d, "createdRevision"),
                MapRevision = c.MapRevision,
                Generation = c.Generation,
                Covariance6 = null,
            };
        }
    }
}
