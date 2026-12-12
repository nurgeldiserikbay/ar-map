using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;

namespace ArMap.Sdk
{
    /// <summary>
    /// C# port of the reference sync client contracts/spatial-sync-client.mjs (docs/contracts/spatial-sync-client-v1.md),
    /// same state machine and bounds: one bearer token per refresh; bootstrap = reset baseline of the change feed,
    /// then the anchor list in strictly increasing id order, then a replay of the feed from the baseline; each later
    /// refresh replays the feed from the committed cursor and reads the current record once per affected anchor; a
    /// final generation/authorization recheck before the commit. Nothing partial is exposed: during a refresh and
    /// after a failure the snapshot has no anchors. Transient failures keep the checkpoint in memory only; a map
    /// generation change (RevisionMismatch), lost authorization or a capacity failure clear it. 50 records a page,
    /// maxPages pages a phase, maxAnchors anchors, 256 KiB a response. Not persisted; Close on stop or account change.
    /// </summary>
    public sealed class HttpSpatialSyncClient : ISpatialSyncTransport, IDisposable
    {
        private const int Page = 50, MaxResponseBytes = 262144;
        private readonly AnchorHttp _http;
        private readonly MapContext _c;
        private readonly string _generation;
        private readonly int _maxAnchors, _maxPages;
        private readonly object _lock = new object();
        private AnchorSyncStatus _status = AnchorSyncStatus.Idle;
        private SortedDictionary<string, AnchorRecord> _records = new SortedDictionary<string, AnchorRecord>(StringComparer.Ordinal);
        private string _cursor;
        private int _busy;
        private bool _closed;
        private CancellationTokenSource _op;

        public HttpSpatialSyncClient(string baseUrl, MapContext context, Func<CancellationToken, Task<string>> getToken, HttpMessageHandler handler = null, int timeoutMs = 10000, int maxAnchors = 10000, int maxPages = 256)
        {
            if (maxAnchors < 1 || maxAnchors > 10000 || maxPages < 1 || maxPages > 256) throw AnchorHttp.Fail(SdkErrorCode.InvalidArgument);
            _http = new AnchorHttp(baseUrl, context, getToken, handler, timeoutMs);
            _c = context;
            _generation = context.Generation.ToString(CultureInfo.InvariantCulture);
            _maxAnchors = maxAnchors;
            _maxPages = maxPages;
        }

        public void Dispose() { Close(); _http.Dispose(); }

        public AnchorSyncSnapshot Snapshot()
        {
            lock (_lock)
            {
                bool ready = _status == AnchorSyncStatus.Ready;
                return new AnchorSyncSnapshot { Status = _status, Cursor = ready ? _cursor : null, Anchors = ready ? _records.Values.ToArray() : Array.Empty<AnchorRecord>() };
            }
        }

        public void Close()
        {
            lock (_lock)
            {
                _closed = true;
                _op?.Cancel();
                _records = new SortedDictionary<string, AnchorRecord>(StringComparer.Ordinal);
                _cursor = null;
                _status = AnchorSyncStatus.Closed;
            }
        }

        public async Task<AnchorSyncSnapshot> RefreshAsync(CancellationToken ct)
        {
            if (_closed || ct.IsCancellationRequested) throw AnchorHttp.Fail(SdkErrorCode.Cancelled);
            // Concurrent refresh is a caller error (the session serializes); report it as a transient conflict.
            if (Interlocked.Exchange(ref _busy, 1) == 1) throw new SdkException(SdkErrorCode.Conflict, "sync transport busy", true);
            CancellationTokenSource op;
            string next;
            SortedDictionary<string, AnchorRecord> work;
            lock (_lock)
            {
                _status = AnchorSyncStatus.Syncing;
                op = _op = CancellationTokenSource.CreateLinkedTokenSource(ct);
                next = _cursor;
                work = new SortedDictionary<string, AnchorRecord>(_records, StringComparer.Ordinal);
            }
            var active = op.Token;
            try
            {
                var token = await _http.TokenAsync(active).ConfigureAwait(false);
                if (next == null)
                {
                    work.Clear();
                    next = Feed(await Get("/changes", token, active).ConfigureAwait(false), null).Cursor;
                    string after = null;
                    bool finished = false;
                    for (int page = 0; page < _maxPages; page++)
                    {
                        var p = await Get("/anchors?limit=" + Page + (after == null ? "" : "&cursor=" + after), token, active).ConfigureAwait(false) as Dictionary<string, object>;
                        if (p == null || !(p.TryGetValue("anchors", out var ao) && ao is List<object> items) || items.Count > Page || !p.TryGetValue("cursor", out var co) || !(co == null || (co is string cs0 && Ids.Valid(cs0))))
                            throw AnchorHttp.Fail(SdkErrorCode.Internal);
                        var pageCursor = co as string;
                        var last = after;
                        foreach (var item in items)
                        {
                            var a = AnchorWire.Record(item, _c, null);
                            if ((last != null && string.CompareOrdinal(a.Id, last) <= 0) || work.ContainsKey(a.Id)) throw AnchorHttp.Fail(SdkErrorCode.Internal);
                            work[a.Id] = a;
                            last = a.Id;
                            if (work.Count > _maxAnchors) throw Capacity();
                        }
                        if (pageCursor == null) { finished = true; break; }
                        if (items.Count != Page || pageCursor != last || pageCursor == after) throw AnchorHttp.Fail(SdkErrorCode.Internal);
                        after = pageCursor;
                    }
                    if (!finished) throw Capacity();
                }
                bool caughtUp = false;
                for (int i = 0; i < _maxPages; i++)
                {
                    var p = Feed(await Get(ChangesFrom(next), token, active).ConfigureAwait(false), next);
                    // Latest record once per affected id, not historical poses.
                    var affected = new Dictionary<string, FeedEvent>(StringComparer.Ordinal);
                    var order = new List<string>();
                    foreach (var e in p.Events) { if (!affected.ContainsKey(e.AnchorId)) order.Add(e.AnchorId); affected[e.AnchorId] = e; }
                    foreach (var anchorId in order)
                    {
                        var ev = affected[anchorId];
                        if (ev.Kind == "delete") { work.Remove(anchorId); continue; }
                        try
                        {
                            var a = AnchorWire.Record(await Get("/anchors/" + anchorId, token, active).ConfigureAwait(false), _c, anchorId);
                            if (long.Parse(a.AnchorVersion, CultureInfo.InvariantCulture) < ev.AnchorVersion) throw AnchorHttp.Fail(SdkErrorCode.Internal);
                            work[anchorId] = a;
                            if (work.Count > _maxAnchors) throw Capacity();
                        }
                        catch (SdkException e) when (e.Code == SdkErrorCode.NotFound) { work.Remove(anchorId); }
                    }
                    next = p.Cursor;
                    if (!p.HasMore) { caughtUp = true; break; }
                }
                if (!caughtUp) throw Capacity();
                // Final generation/auth recheck; later events stay for the next refresh, the cursor never passes them.
                Feed(await Get(ChangesFrom(next), token, active).ConfigureAwait(false), next);
                lock (_lock)
                {
                    if (_closed || active.IsCancellationRequested) throw AnchorHttp.Fail(SdkErrorCode.Cancelled);
                    _records = work;
                    _cursor = next;
                    _status = AnchorSyncStatus.Ready;
                }
                return Snapshot();
            }
            catch (Exception e)
            {
                lock (_lock)
                {
                    if (_closed || active.IsCancellationRequested)
                    {
                        _status = _closed ? AnchorSyncStatus.Closed : AnchorSyncStatus.Stale;
                        throw AnchorHttp.Fail(SdkErrorCode.Cancelled);
                    }
                    var err = e as SdkException ?? AnchorHttp.Fail(SdkErrorCode.Network, true);
                    if (!err.Retryable) { _records = new SortedDictionary<string, AnchorRecord>(StringComparer.Ordinal); _cursor = null; }
                    _status = err.Code == SdkErrorCode.Unauthorized ? AnchorSyncStatus.Unauthorized : err.Code == SdkErrorCode.RevisionMismatch ? AnchorSyncStatus.Reset : AnchorSyncStatus.Stale;
                    throw err;
                }
            }
            finally
            {
                lock (_lock) { if (_op == op) _op = null; }
                op.Dispose();
                Interlocked.Exchange(ref _busy, 0);
            }
        }

        private string ChangesFrom(string cursor) => "/changes?generation=" + _generation + "&cursor=" + cursor + "&limit=" + Page;

        private Task<object> Get(string path, string token, CancellationToken ct) => _http.RequestAsync(HttpMethod.Get, _http.MapRoot + path, null, null, token, MaxResponseBytes, ct);

        /// <summary>Capacity of the client exceeded: needs an operator or application change, not a retry.</summary>
        private static SdkException Capacity() => new SdkException(SdkErrorCode.Internal, "sync transport: map exceeds the client capacity");

        private struct FeedEvent { public string AnchorId, Kind; public long AnchorVersion; }
        private sealed class FeedPage { public string Cursor; public bool HasMore; public List<FeedEvent> Events; }

        private FeedPage Feed(object o, string after)
        {
            if (!(o is Dictionary<string, object> d)) throw AnchorHttp.Fail(SdkErrorCode.Internal);
            var status = AnchorWire.S(d, "status");
            bool revOk = d.TryGetValue("mapRevision", out var mr) && (mr == null || (mr is string mrs && Ids.Valid(mrs)));
            if ((status != "ok" && status != "reset") || !Ids.Valid(AnchorWire.S(d, "frameId")) || !revOk || !AnchorWire.Decimal(AnchorWire.S(d, "generation"), out _)
                || !AnchorWire.Decimal(AnchorWire.S(d, "cursor"), out var cursor) || !(d.TryGetValue("events", out var eo) && eo is List<object> events) || events.Count > Page
                || !(d.TryGetValue("hasMore", out var hm) && hm is bool hasMore)) throw AnchorHttp.Fail(SdkErrorCode.Internal);
            if (AnchorWire.S(d, "frameId") != _c.FrameId || mr as string != _c.MapRevision || AnchorWire.S(d, "generation") != _generation) throw AnchorHttp.Fail(SdkErrorCode.RevisionMismatch);
            var page = new FeedPage { Cursor = AnchorWire.S(d, "cursor"), HasMore = hasMore, Events = new List<FeedEvent>() };
            if (status == "reset")
            {
                if (events.Count != 0 || hasMore || after != null) throw AnchorHttp.Fail(SdkErrorCode.RevisionMismatch);
                return page;
            }
            if (after == null) throw AnchorHttp.Fail(SdkErrorCode.Internal);
            long seq = long.Parse(after, CultureInfo.InvariantCulture);
            foreach (var x in events)
            {
                if (!(x is Dictionary<string, object> e) || !AnchorWire.Decimal(AnchorWire.S(e, "cursor"), out var ec) || seq == long.MaxValue || ec != ++seq
                    || !Ids.Valid(AnchorWire.S(e, "anchorId")) || !AnchorWire.Version(AnchorWire.S(e, "anchorVersion")))
                    throw AnchorHttp.Fail(SdkErrorCode.Internal);
                var kind = AnchorWire.S(e, "kind");
                if (kind != "create" && kind != "update" && kind != "delete") throw AnchorHttp.Fail(SdkErrorCode.Internal);
                page.Events.Add(new FeedEvent { AnchorId = AnchorWire.S(e, "anchorId"), Kind = kind, AnchorVersion = long.Parse(AnchorWire.S(e, "anchorVersion"), CultureInfo.InvariantCulture) });
            }
            if (cursor != seq || (hasMore && events.Count == 0)) throw AnchorHttp.Fail(SdkErrorCode.Internal);
            return page;
        }
    }
}
