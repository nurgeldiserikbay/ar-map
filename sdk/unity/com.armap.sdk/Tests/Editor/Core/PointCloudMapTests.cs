using System;
using System.Collections.Generic;
using ArMap.Sdk;
using NUnit.Framework;

namespace ArMap.Sdk.Tests
{
    /// <summary>Another tracker's feature points (ARCore's point cloud) collected into map points for the room builder.</summary>
    public class PointCloudMapTests
    {
        [Test]
        public void CountsSightingsPerBatchAndKeepsTheLatestPosition()
        {
            var m = new PointCloudMap();
            var list = new List<RoomBuilder.MapPoint>();
            m.BeginBatch();
            Assert.That(m.Add(7, new V3(1, 0, 0)), Is.True);
            Assert.That(m.Add(7, new V3(1.1, 0, 0)), Is.True, "same batch: no extra sighting");
            Assert.That(m.Add(3, new V3(0, 2, 0)), Is.True);
            Assert.That(m.Add(9, new V3(double.NaN, 0, 0)), Is.False);
            m.BeginBatch();
            m.Add(7, new V3(1.2, 0, 0));
            Assert.That(m.Snapshot(list), Is.EqualTo(2));
            Assert.That(list[0].X.Y, Is.EqualTo(2), "id order: 3 first");
            Assert.That(list[0].Seen, Is.EqualTo(1));
            Assert.That(list[1].X.X, Is.EqualTo(1.2), "the refined position");
            Assert.That(list[1].Seen, Is.EqualTo(2));
            m.Clear();
            Assert.That(m.Snapshot(list), Is.EqualTo(0));
            Assert.That(list, Is.Empty);
        }

        [Test]
        public void DropsTheLeastRecentlySeenBeyondTheLimit()
        {
            var m = new PointCloudMap();
            Assert.Throws<ArgumentOutOfRangeException>(() => m.MaxPoints = 8);
            m.MaxPoints = 16;
            for (ulong id = 0; id < 20; id++)
            {
                m.BeginBatch();
                m.Add(id, new V3(id, 0, 0));
                if (id >= 4) m.Add(0, new V3(0, 0, 0));  // point 0 stays in view
            }
            Assert.That(m.Count, Is.EqualTo(16));
            var list = new List<RoomBuilder.MapPoint>();
            m.Snapshot(list);
            var xs = list.ConvertAll(p => (int)p.X.X);
            Assert.That(xs.Contains(0), Is.True, "seen recently");
            Assert.That(xs.Contains(1) || xs.Contains(4), Is.False, "oldest sightings go first");
            Assert.That(xs.Contains(19), Is.True);
        }

        /// <summary>A box room of points with ARCore-like ids builds walls and the floor like the native tracker's map.</summary>
        [Test]
        public void BuildsARoomFromCollectedPoints()
        {
            var m = new PointCloudMap();
            var rnd = new Random(3);
            ulong id = 1;
            for (int batch = 0; batch < 4; batch++)
            {
                m.BeginBatch();
                id = 1;
                for (int i = 0; i < 400; i++)
                {
                    double a = rnd.NextDouble() * 4 - 2, h = rnd.NextDouble() * 2.4;
                    double n = (rnd.NextDouble() - 0.5) * 0.01;
                    m.Add(id++, new V3(a, h, -2 + n));      // wall z = −2
                    m.Add(id++, new V3(2 + n, h, a));       // wall x = 2
                    m.Add(id++, new V3(a, n, rnd.NextDouble() * 4 - 2));  // floor
                }
            }
            var list = new List<RoomBuilder.MapPoint>();
            m.Snapshot(list);
            var g = RoomBuilder.Build(list, new RoomBuilder.Options { FloorY = 0 });
            Assert.That(g.Walls.Count, Is.GreaterThanOrEqualTo(2));
            Assert.That(g.FloorY.HasValue, Is.True);
            Assert.That(g.FloorY.Value, Is.EqualTo(0).Within(0.02));
        }
    }
}
