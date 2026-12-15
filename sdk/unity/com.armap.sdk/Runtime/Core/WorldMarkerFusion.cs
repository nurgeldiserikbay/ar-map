using System;
using System.Collections.Generic;
using System.Linq;

namespace ArMap.Sdk
{
    /// <summary>A printed marker as the platform's image tracking reports it (AR Foundation ARTrackedImage), in Unity session coordinates.</summary>
    public readonly struct ImageObservation
    {
        /// <summary>Reference image name, as bound in <see cref="MarkerBindings"/>.</summary>
        public readonly string Name;
        public readonly V3 PositionUnity;
        public readonly Q4 RotationUnity;
        /// <summary>True only while the platform sees the image now (AR Foundation TrackingState.Tracking); Limited images keep a stale pose and are ignored.</summary>
        public readonly bool FullyTracked;
        public ImageObservation(string name, V3 positionUnity, Q4 rotationUnity, bool fullyTracked)
        {
            Name = name; PositionUnity = positionUnity; RotationUnity = rotationUnity; FullyTracked = fullyTracked;
        }
    }

    /// <summary>Where each printed marker sits in the room (map) frame: room_from_marker, ar-map RH Y-up, gravity-aligned marker frame.</summary>
    public sealed class MarkerBindings
    {
        private readonly Dictionary<string, RigidPose> _roomFromMarker = new Dictionary<string, RigidPose>(StringComparer.Ordinal);
        public int Count => _roomFromMarker.Count;
        public IEnumerable<string> Names => _roomFromMarker.Keys;

        /// <summary>Bind a reference image name to its pose in the room.</summary>
        public MarkerBindings Bind(string name, RigidPose roomFromMarker)
        {
            if (string.IsNullOrEmpty(name)) throw new ArgumentException("name is empty");
            if (!roomFromMarker.IsRigid) throw new ArgumentException("roomFromMarker is not rigid");
            _roomFromMarker[name] = roomFromMarker;
            return this;
        }

        /// <summary>Bind by position (room frame, metres) and yaw about +Y (degrees, counter-clockwise seen from above).</summary>
        public MarkerBindings Bind(string name, V3 position, double yawDeg = 0)
        {
            double h = yawDeg * Math.PI / 360;
            return Bind(name, new RigidPose(position, new Q4(0, Math.Sin(h), 0, Math.Cos(h))));
        }

        public bool TryGet(string name, out RigidPose roomFromMarker) => _roomFromMarker.TryGetValue(name ?? "", out roomFromMarker);
    }

    /// <summary>
    /// Platform world tracking (ARCore / ARKit through AR Foundation) + printed markers → the frames
    /// MarkerSpatialSession (STANDARD) takes. The session frame is the AR session space; each fully
    /// tracked, bound marker gives session_from_room. One marker: Unverified (a moved marker cannot be
    /// told apart). Several that agree: Consistent. Several that disagree: Conflict (the session keeps
    /// the last room pose but reports Limited). Engine-free: the Unity component only collects inputs.
    /// </summary>
    public sealed class WorldMarkerFusion
    {
        private readonly MarkerBindings _bindings;
        /// <summary>Two markers agree when their room poses differ by at most this much, metres…</summary>
        public double AgreeM = 0.05;
        /// <summary>…and degrees.</summary>
        public double AgreeDeg = 3;

        public WorldMarkerFusion(MarkerBindings bindings) { _bindings = bindings ?? throw new ArgumentNullException(nameof(bindings)); }

        /// <summary>The room fix from this frame's images.</summary>
        public RoomFix Fix(IEnumerable<ImageObservation> images)
        {
            var fixes = new List<RigidPose>();
            foreach (var im in (images ?? Enumerable.Empty<ImageObservation>()).Where(i => i.FullyTracked).OrderBy(i => i.Name, StringComparer.Ordinal))
            {
                if (!_bindings.TryGet(im.Name, out var roomFromMarker)) continue;
                RigidPose sessionFromMarker;
                try { sessionFromMarker = UnityMarkerObservation.GravityMarkerFromUnityImage(im.PositionUnity, im.RotationUnity); }
                catch (ArgumentException) { continue; }
                var f = RoomFix.FromSingleMarker(sessionFromMarker, roomFromMarker);
                if (f.Kind == FixKind.Ok) fixes.Add(f.SessionFromRoom);
            }
            return Combine(fixes);
        }

        /// <summary>Room fix from several session_from_room candidates (one per seen, bound marker).</summary>
        public RoomFix Combine(IReadOnlyList<RigidPose> fixes)
        {
            if (fixes == null || fixes.Count == 0) return RoomFix.NoFix;
            if (fixes.Count == 1) return RoomFix.Ok(fixes[0], Consistency.Unverified);
            for (int i = 0; i < fixes.Count; i++)
                for (int j = i + 1; j < fixes.Count; j++)
                    if ((fixes[i].T - fixes[j].T).Length > AgreeM || Q4.AngleBetween(fixes[i].Q, fixes[j].Q) * 180 / Math.PI > AgreeDeg)
                        return RoomFix.ConflictFix;
            return RoomFix.Ok(fixes[0], Consistency.Consistent);
        }

        /// <summary>The bindings this fusion uses.</summary>
        public MarkerBindings Bindings => _bindings;

        /// <summary>One frame for MarkerSpatialSession.Push.</summary>
        public FrameSample Sample(double captureMonotonicMs, WorldTracking world, IEnumerable<ImageObservation> images) =>
            new FrameSample(captureMonotonicMs, world, world == WorldTracking.Lost || world == WorldTracking.None ? RoomFix.NoFix : Fix(images));
    }
}
