using System;
using System.Collections.Generic;

namespace ArMap.Sdk
{
    /// <summary>
    /// Collects feature points of another tracker (e.g. ARCore's point cloud on an AR Foundation phone) into map
    /// points for <see cref="RoomBuilder"/>, so a phone with ARCore gets the same room (floor, walls, furniture boxes,
    /// colliders, occluder, nav) as the native tracker builds from its own landmarks. Points arrive with the
    /// other tracker's ids, already in the map frame (right-handed, +Y up, metres): a point seen again replaces its
    /// position (those trackers refine it) and counts one more sighting; <see cref="RoomBuilder.Options.MinSeen"/>
    /// then drops the ones seen too rarely. Beyond <see cref="MaxPoints"/> the least recently seen go first.
    /// Engine-free; not thread-safe (one thread adds, the snapshot is handed to a builder task).
    /// </summary>
    public sealed class PointCloudMap
    {
        private struct Entry
        {
            public V3 X;
            public int Seen;
            public long LastStep;
        }

        private readonly Dictionary<ulong, Entry> _points = new Dictionary<ulong, Entry>();
        private long _step;
        private int _maxPoints = 20000;

        /// <summary>Most points kept (room-sized maps hold a few thousand). At least 16.</summary>
        public int MaxPoints
        {
            get => _maxPoints;
            set
            {
                if (value < 16) throw new ArgumentOutOfRangeException(nameof(value), "at least 16");
                _maxPoints = value;
                Trim();
            }
        }

        public int Count => _points.Count;

        /// <summary>Start a new batch of sightings (one call per point-cloud update): a point counts once per batch.</summary>
        public void BeginBatch() => _step++;

        /// <summary>A point with its tracker id, in the map frame. Non-finite positions are ignored (false).</summary>
        public bool Add(ulong id, V3 mapPosition)
        {
            if (!mapPosition.IsFinite) return false;
            if (_points.TryGetValue(id, out var e))
            {
                if (e.LastStep != _step) e.Seen++;
                e.X = mapPosition;
                e.LastStep = _step;
                _points[id] = e;
            }
            else
            {
                _points[id] = new Entry { X = mapPosition, Seen = 1, LastStep = _step };
                if (_points.Count > _maxPoints) Trim();
            }
            return true;
        }

        /// <summary>Forget everything (e.g. the map frame changed: a new marker placement or session).</summary>
        public void Clear() => _points.Clear();

        /// <summary>Copies the points into <paramref name="into"/> (cleared first), in id order (deterministic builds).</summary>
        public int Snapshot(List<RoomBuilder.MapPoint> into)
        {
            if (into == null) throw new ArgumentNullException(nameof(into));
            into.Clear();
            var ids = new List<ulong>(_points.Keys);
            ids.Sort();
            foreach (var id in ids)
            {
                var e = _points[id];
                into.Add(new RoomBuilder.MapPoint(e.X, e.Seen));
            }
            return into.Count;
        }

        private void Trim()
        {
            int excess = _points.Count - _maxPoints;
            if (excess <= 0) return;
            var order = new List<KeyValuePair<ulong, Entry>>(_points);
            // Oldest sighting first; ties by id, so trimming is deterministic.
            order.Sort((a, b) => a.Value.LastStep != b.Value.LastStep ? a.Value.LastStep.CompareTo(b.Value.LastStep) : a.Key.CompareTo(b.Key));
            for (int i = 0; i < excess; i++) _points.Remove(order[i].Key);
        }
    }
}
