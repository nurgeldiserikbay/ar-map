using System;
using System.Collections.Generic;
using System.Globalization;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;

namespace ArMap.Sdk
{
    /// <summary>
    /// anchors-v2 transport for Unity: a C# port of the reference client contracts/sdk-anchor-client.mjs with the
    /// same rules (sdk-server-v1 "Transport"): HTTPS except loopback, no redirects, no cookies, explicit deadline
    /// and cancellation, bounded response (16 KiB), no automatic retries, returned scope/frame/revision/generation
    /// checked before a pose is used. Update and delete (anchor-lifecycle-v1) are compare-and-set on the anchor
    /// version and the map head. Engine-free (System.Net.Http), so it runs in the CoreTests outside Unity.
    /// </summary>
    public sealed class HttpAnchorTransport : IAnchorEditTransport, IDisposable
    {
        private const int MaxResponseBytes = 16384;
        private static readonly HttpMethod Patch = new HttpMethod("PATCH");
        private readonly AnchorHttp _http;
        private readonly string _path;
        private readonly MapContext _c;

        /// <param name="handler">Optional message handler (tests); the default one follows no redirects and keeps no cookies.</param>
        public HttpAnchorTransport(string baseUrl, MapContext context, Func<CancellationToken, Task<string>> getToken, HttpMessageHandler handler = null, int timeoutMs = 10000)
        {
            _http = new AnchorHttp(baseUrl, context, getToken, handler, timeoutMs);
            _c = context;
            _path = _http.MapRoot + "/anchors";
        }

        public void Dispose() => _http.Dispose();

        public async Task<AnchorReceipt> CreateAsync(string idempotencyKey, RigidPose p, CancellationToken ct)
        {
            if (!Ids.Valid(idempotencyKey) || !AnchorWire.Pose(p)) throw AnchorHttp.Fail(SdkErrorCode.InvalidArgument);
            var body = "{\"schema\":2,\"convention\":\"RH_Y_UP\",\"frameId\":\"" + _c.FrameId + "\",\"mapRevision\":\"" + _c.MapRevision + "\",\"generation\":"
                + _c.Generation.ToString(CultureInfo.InvariantCulture) + "," + AnchorWire.PoseJson(p) + "}";
            var d = await Send(HttpMethod.Post, _path, body, idempotencyKey, ct).ConfigureAwait(false) as Dictionary<string, object>;
            if (d == null || !(d.TryGetValue("anchorId", out var id) && id is string s && Ids.Valid(s)) || !(d.TryGetValue("replayed", out var r) && r is bool rb)) throw AnchorHttp.Fail(SdkErrorCode.Internal);
            return new AnchorReceipt(s, rb);
        }

        public async Task<AnchorRecord> ResolveAsync(string anchorId, CancellationToken ct)
        {
            if (!Ids.Valid(anchorId)) throw AnchorHttp.Fail(SdkErrorCode.InvalidArgument);
            return AnchorWire.Record(await Send(HttpMethod.Get, _path + "/" + anchorId, null, null, ct).ConfigureAwait(false), _c, anchorId);
        }

        public Task<AnchorMutation> UpdateAsync(string anchorId, string anchorVersion, RigidPose mapFromAnchor, CancellationToken ct)
        {
            if (!Ids.Valid(anchorId) || !AnchorWire.Version(anchorVersion) || !AnchorWire.Pose(mapFromAnchor)) throw AnchorHttp.Fail(SdkErrorCode.InvalidArgument);
            return Mutate(anchorId, anchorVersion, Patch, Head(anchorVersion) + "," + AnchorWire.PoseJson(mapFromAnchor) + "}", false, ct);
        }

        public Task<AnchorMutation> DeleteAsync(string anchorId, string anchorVersion, CancellationToken ct)
        {
            if (!Ids.Valid(anchorId) || !AnchorWire.Version(anchorVersion)) throw AnchorHttp.Fail(SdkErrorCode.InvalidArgument);
            return Mutate(anchorId, anchorVersion, HttpMethod.Delete, Head(anchorVersion) + "}", true, ct);
        }

        private string Head(string anchorVersion) =>
            "{\"mapRevision\":\"" + _c.MapRevision + "\",\"generation\":" + _c.Generation.ToString(CultureInfo.InvariantCulture) + ",\"anchorVersion\":\"" + anchorVersion + "\"";

        private async Task<AnchorMutation> Mutate(string anchorId, string submittedVersion, HttpMethod method, string body, bool deleted, CancellationToken ct)
        {
            var d = await Send(method, _path + "/" + anchorId, body, null, ct).ConfigureAwait(false) as Dictionary<string, object>;
            var v = d == null ? null : AnchorWire.S(d, "anchorVersion");
            if (d == null || AnchorWire.S(d, "anchorId") != anchorId || !AnchorWire.IsNextVersion(submittedVersion, v) || !(d.TryGetValue("deleted", out var del) && del is bool db && db == deleted))
                throw AnchorHttp.Fail(SdkErrorCode.Internal);
            return new AnchorMutation(anchorId, v, deleted);
        }

        // One token per request, like the reference client.
        private async Task<object> Send(HttpMethod method, string url, string body, string idempotencyKey, CancellationToken ct)
        {
            var token = await _http.TokenAsync(ct).ConfigureAwait(false);
            return await _http.RequestAsync(method, url, body, idempotencyKey, token, MaxResponseBytes, ct).ConfigureAwait(false);
        }
    }
}
