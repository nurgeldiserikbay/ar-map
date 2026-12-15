using System;
using System.Collections.Generic;
using System.Linq;

namespace ArMap.Sdk
{
    /// <summary>
    /// Plain camera (no ARCore) + printed ArUco markers → the frames <see cref="MarkerSpatialSession"/> takes
    /// in LIGHT mode (worldTracking: false). The session frame is gravity-aligned and centred on the camera;
    /// the caller gives the camera's orientation in it (gyroscope attitude, or identity when the phone is
    /// held upright). Each detected, bound marker (binding name = its id as text, e.g. "0") gives
    /// session_from_room; several are checked for agreement as in <see cref="WorldMarkerFusion"/>.
    /// Engine-free: the Unity component ArMapMarkerCamera only feeds it pixels and the gyroscope.
    /// </summary>
    public sealed class CameraMarkerFusion
    {
        /// <summary>Corners further than this from the solved pose (RMS, pixels) are a bad detection.</summary>
        public double MaxReprojRmsPx = 3;
        /// <summary>Printed side of the black square, metres.</summary>
        public double MarkerSizeM;
        public WorldMarkerFusion Agreement { get; }

        private static readonly Q4 XrFromCv = new Q4(1, 0, 0, 0); // 180° about X: CV (y down, z forward) → camera (y up, −z forward)

        public CameraMarkerFusion(MarkerBindings bindings, double markerSizeM)
        {
            if (!(markerSizeM > 0)) throw new ArgumentException("markerSizeM must be > 0");
            Agreement = new WorldMarkerFusion(bindings);
            MarkerSizeM = markerSizeM;
        }

        /// <summary>
        /// Gravity-aligned marker frame from a full marker pose (ar-map marker axes: +X right, +Y up the page,
        /// +Z out of the paper): origin at the centre, yaw from the marker's +X (its normal when +X is vertical).
        /// </summary>
        public static RigidPose GravityMarker(RigidPose sessionFromMarker)
        {
            var right = sessionFromMarker.Q.Rotate(new V3(1, 0, 0));
            var heading = Math.Sqrt(right.X * right.X + right.Z * right.Z) > 0.3 ? right : sessionFromMarker.Q.Rotate(new V3(0, 0, 1));
            if (Math.Sqrt(heading.X * heading.X + heading.Z * heading.Z) < 1e-6) throw new ArgumentException("heading is vertical");
            double yaw = Math.Atan2(-heading.Z, heading.X);
            return new RigidPose(sessionFromMarker.T, new Q4(0, Math.Sin(yaw / 2), 0, Math.Cos(yaw / 2)));
        }

        /// <summary>session ← camera (ar-map camera: +Y up, looking along −Z) ∘ CV camera ← marker.</summary>
        public static RigidPose SessionFromMarker(RigidPose sessionFromCamera, RigidPose cvFromMarker)
        {
            var camFromMarker = new RigidPose(XrFromCv.Rotate(cvFromMarker.T), RoomFix.Mul(XrFromCv, cvFromMarker.Q));
            return new RigidPose(sessionFromCamera.Apply(camFromMarker.T), RoomFix.Mul(sessionFromCamera.Q, camFromMarker.Q));
        }

        /// <summary>The room fix from this frame's detections. Markers with an unbound id or a bad pose are skipped.</summary>
        public RoomFix Fix(IEnumerable<ArucoMarker> markers, CameraIntrinsics k, RigidPose sessionFromCamera)
        {
            var fixes = new List<RigidPose>();
            foreach (var m in (markers ?? Enumerable.Empty<ArucoMarker>()).OrderBy(m => m.Id))
            {
                if (!Agreement.Bindings.TryGet(m.Id.ToString(System.Globalization.CultureInfo.InvariantCulture), out var roomFromMarker)) continue;
                MarkerPoseResult p;
                try { p = MarkerPoseSolver.FromCorners(k, m.Corners, MarkerSizeM); }
                catch (ArgumentException) { continue; }
                if (!(p.ReprojRmsPx <= MaxReprojRmsPx) || !p.CvFromMarker.IsRigid) continue;
                RigidPose flat;
                try { flat = GravityMarker(SessionFromMarker(sessionFromCamera, p.CvFromMarker)); }
                catch (ArgumentException) { continue; }
                var f = RoomFix.FromSingleMarker(flat, roomFromMarker);
                if (f.Kind == FixKind.Ok) fixes.Add(f.SessionFromRoom);
            }
            return Agreement.Combine(fixes);
        }

        /// <summary>One frame for MarkerSpatialSession.Push (LIGHT: world tracking is None).</summary>
        public FrameSample Sample(double captureMonotonicMs, IEnumerable<ArucoMarker> markers, CameraIntrinsics k, RigidPose sessionFromCamera) =>
            new FrameSample(captureMonotonicMs, WorldTracking.None, Fix(markers, k, sessionFromCamera));
    }
}
