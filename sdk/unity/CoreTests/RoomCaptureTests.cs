using System;
using System.Collections.Generic;
using ArMap.Sdk;
using NUnit.Framework;

namespace ArMap.Sdk.CoreTests
{
    public class RoomCaptureTests
    {
        // A 4 × 4 m room: points on the four walls (heights 0.3–2.1 m), seen 5 times; a few weak points (seen once).
        private static List<MapLandmark> Room()
        {
            var r = new Random(7);
            var l = new List<MapLandmark>();
            for (int i = 0; i < 400; i++)
            {
                double s = r.NextDouble() * 4 - 2, y = 0.3 + r.NextDouble() * 1.8;
                var X = (i % 4) switch { 0 => new V3(s, y, -2), 1 => new V3(s, y, 2), 2 => new V3(-2, y, s), _ => new V3(2, y, s) };
                var d = new uint[8];
                for (int k = 0; k < 8; k++) d[k] = (uint)r.Next();
                l.Add(new MapLandmark(X, i < 380 ? 5 : 1, i < 50, d));
            }
            return l;
        }

        // Camera turning about +Y (graphics axes, looking along −Z at yaw 0), at height 1.4 m.
        private static NativeTrackerResult Posed(double tMs, V3 c, double yaw, bool marker) =>
            new NativeTrackerResult((long)(tMs * 1000), NativeTrackState.Tracking, marker ? NativePoseSource.Marker : NativePoseSource.Map, true, marker,
                new RigidPose(c, new Q4(0, Math.Sin(yaw / 2), 0, Math.Cos(yaw / 2))), 0.5, null, null, 60);

        private static NativeTrackerResult Lost(double tMs) =>
            new NativeTrackerResult((long)(tMs * 1000), NativeTrackState.Lost, NativePoseSource.None, false, false, default, null, null, null, 0);

        private static void Walk(RoomCapture cap, double t0, int frames, bool markerFirst)
        {
            for (int i = 0; i < frames; i++)
            {
                double t = t0 + i * 1000.0 / 30, a = 2 * Math.PI * i / frames;
                // Around a 0.6 m circle while turning once: near and far views of every wall.
                var c = new V3(0.6 * Math.Cos(a), 1.4, 0.6 * Math.Sin(a));
                cap.Observe(t, Posed(t, c, a, markerFirst && i < 10));
            }
        }

        [Test]
        public void EmptyCaptureHasEveryIssue()
        {
            var q = new RoomCapture().Quality();
            Assert.That(q.Ready, Is.False);
            Assert.That(q.Issues, Is.EqualTo(RoomCaptureIssue.NoMarker | RoomCaptureIssue.FewPoints | RoomCaptureIssue.LowCoverage |
                                              RoomCaptureIssue.OftenLost | RoomCaptureIssue.ShortPath));
            Assert.That(q.Hint, Is.Null);
            Assert.Throws<InvalidOperationException>(() => new RoomCapture().DraftJson("s", "m", "f"));
        }

        [Test]
        public void TurnAroundTheRoomIsReadyAndMakesADraft()
        {
            var cap = new RoomCapture();
            Walk(cap, 0, 30 * 40, markerFirst: true);
            var map = Room();
            cap.SetMap(map);
            var q = cap.Quality();
            TestContext.WriteLine($"coverage {q.Coverage:F2}, points {q.KeptPoints}, path {q.PathM:F2} m, {q.DurationS:F1} s, hint {q.Hint?.Kind}");
            Assert.That(q.KeptPoints, Is.EqualTo(380));
            Assert.That(q.PosedFraction, Is.EqualTo(1));
            Assert.That(q.PathM, Is.EqualTo(2 * Math.PI * 0.6).Within(0.01));
            Assert.That(q.Coverage, Is.GreaterThanOrEqualTo(0.5));
            Assert.That(q.Issues, Is.EqualTo(RoomCaptureIssue.None));
            Assert.That(q.Ready, Is.True);
            Assert.That(q.Hint, Is.Not.Null);
            var json = cap.DraftJson("space-1", "room-1", "frame-1", "synthetic");
            var prior = MapDraft.PriorFromJson(json);
            Assert.That(prior.Count, Is.EqualTo(380), "weak points stay out of the draft");
            Assert.That(json, Does.Not.Contain("image"));
        }

        [Test]
        public void IssuesAreNamed()
        {
            // Without the marker, standing still and looking one way: no marker, short path, low coverage.
            var cap = new RoomCapture();
            for (int i = 0; i < 300; i++) cap.Observe(i * 33.3, Posed(i * 33.3, new V3(0, 1.4, 0), 0, false));
            cap.SetMap(Room());
            var q = cap.Quality();
            Assert.That(q.Issues, Is.EqualTo(RoomCaptureIssue.NoMarker | RoomCaptureIssue.ShortPath | RoomCaptureIssue.LowCoverage));
            Assert.That(q.Hint.Value.Kind, Is.Not.EqualTo(ScanHintKind.Done));
            // Lost for most of the time.
            var lost = new RoomCapture();
            Walk(lost, 0, 600, markerFirst: true);
            for (int i = 0; i < 600; i++) lost.Observe(20000 + i * 33.3, Lost(20000 + i * 33.3));
            lost.SetMap(Room());
            Assert.That(lost.Quality().Issues & RoomCaptureIssue.OftenLost, Is.EqualTo(RoomCaptureIssue.OftenLost));
            Assert.That(lost.Quality().PosedFraction, Is.EqualTo(0.5));
            Assert.That((lost.Quality().Frames, lost.Quality().PosedFrames), Is.EqualTo((1200, 600)));
            // Too few points.
            var few = new RoomCapture();
            Walk(few, 0, 600, markerFirst: true);
            few.SetMap(Room().GetRange(0, 100));
            Assert.That(few.Quality().Issues & RoomCaptureIssue.FewPoints, Is.EqualTo(RoomCaptureIssue.FewPoints));
            Assert.That(few.Quality().Issues & (RoomCaptureIssue.NoMarker | RoomCaptureIssue.OftenLost | RoomCaptureIssue.ShortPath), Is.EqualTo(RoomCaptureIssue.None));
            // Clear starts over.
            few.Clear();
            Assert.That(few.Quality().DurationS, Is.EqualTo(0));
            Assert.That(few.Map, Is.Empty);
            Assert.Throws<ArgumentNullException>(() => few.SetMap(null));
        }
    }
}
