using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using NUnit.Framework;

namespace ArMap.Sdk.CoreTests
{
    /// <summary>
    /// The Unity Studio client (task list, capture, outbox, HTTP) against a real map server with the Studio routes on.
    /// Skipped unless ARMAP_STUDIO_LIVE holds {url, token, spaceId, mapId, taskId}: a worker session and a task
    /// assigned to it. tests/studio-client/web-client-postgres.mjs starts the server on PostgreSQL 16 and runs this
    /// test (ARMAP_STUDIO_UNITY=1); everything it writes is rolled back there.
    /// </summary>
    public class StudioLiveTests
    {
        [Test]
        public async Task CaptureGoesInOnceAgainstTheRealServer()
        {
            var raw = Environment.GetEnvironmentVariable("ARMAP_STUDIO_LIVE");
            if (string.IsNullOrEmpty(raw)) Assert.Ignore("ARMAP_STUDIO_LIVE not set");
            var f = (Dictionary<string, object>)StrictJson.Parse(raw);
            string S(string k) => (string)f[k];
            using (var http = new HttpStudioCaptureTransport(S("url"), _ => Task.FromResult(S("token")), null, 15000))
            {
                var tasks = await http.ListTasksAsync(S("spaceId"), S("mapId"), CancellationToken.None);
                var task = tasks.Find(t => t.TaskId == S("taskId"));
                Assert.That(task, Is.Not.Null, "the assigned task is listed");
                Assert.That(task.CanCapture, Is.True);

                // A map draft as the phone app saves it (RoomCapture.DraftJson → MapDraft.ToJson), for this task's scope.
                var lms = new List<MapLandmark>();
                for (int i = 0; i < 60; i++)
                    lms.Add(new MapLandmark(new V3(0.05 * i, 0.4 + 0.01 * i, -2), 3 + i % 5, i < 10, new uint[] { (uint)i * 2654435761u, 1, 2, 3, 4, 5, 6, (uint)i }));
                var map = new UTF8Encoding(false).GetBytes(MapDraft.ToJson(lms, new MapDraft.Options
                    { SpaceId = task.SpaceId, MapId = task.MapId, FrameId = task.FrameId, BaseRevision = task.BaseRevision, Producer = "device", MinSeen = 3 }));
                var info = task.NewCapture();
                info.BuildId = "unity-core-e2e"; info.DurationMs = 61000; info.Frames = 1800; info.TrackingFrames = 1650; info.Coverage = 0.55;

                var dirA = Path.Combine(Path.GetTempPath(), "armap-studio-live-" + Guid.NewGuid().ToString("N"));
                var dirB = dirA + "-b";
                try
                {
                    var box = new StudioOutbox(dirA);
                    box.Add(info, map);
                    Assert.That(await box.SubmitPendingAsync(http, CancellationToken.None), Is.EqualTo(1));
                    var it = box.Items()[0];
                    Assert.That((it.State, it.Replayed), Is.EqualTo((StudioOutboxState.Submitted, false)));

                    // The same capture from another start of the app (fresh outbox, same bytes and id): a replay, same candidate.
                    var again = new StudioOutbox(dirB);
                    again.Add(info, map);
                    var r = await again.SubmitAsync(info.CaptureId, http, CancellationToken.None);
                    Assert.That((r.State, r.Replayed, r.CandidateId), Is.EqualTo((StudioOutboxState.Submitted, true, it.CandidateId)), "replay: " + r.LastError);

                    // A different capture for the same task is final: it needs a new assignment.
                    var other = task.NewCapture();
                    other.BuildId = "unity-core-e2e"; other.DurationMs = 1000; other.Frames = 10; other.TrackingFrames = 10;
                    again.Add(other, map);
                    var c = await again.SubmitAsync(other.CaptureId, http, CancellationToken.None);
                    Assert.That((c.State, c.LastError), Is.EqualTo((StudioOutboxState.Rejected, "Conflict")));

                    var after = (await http.ListTasksAsync(S("spaceId"), S("mapId"), CancellationToken.None)).Find(t => t.TaskId == S("taskId"));
                    Assert.That((after.Status, after.CandidateId, after.CanCapture), Is.EqualTo(("quarantined", it.CandidateId, false)));
                }
                finally
                {
                    if (Directory.Exists(dirA)) Directory.Delete(dirA, true);
                    if (Directory.Exists(dirB)) Directory.Delete(dirB, true);
                }
            }
        }
    }
}
