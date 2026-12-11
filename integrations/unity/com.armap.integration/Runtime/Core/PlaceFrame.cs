using System;

namespace ArMap.Integration
{
    public enum MarkerSurface { Floor, Wall }

    /// <summary>
    /// Place frame of petfriend-docs SPATIAL_PRINT_FORMAT, in Unity session coordinates: origin + yaw, place +z in
    /// session = (sin Yaw, 0, cos Yaw). Same numbers as PetFriend.Core.Spatial.PlaceFrame
    /// (<c>new PlaceFrame(new Vec3(o.X, o.Y, o.Z), f.Yaw)</c>) and as virtual-world's RootFix { pos, yaw }.
    /// </summary>
    public readonly struct ArMapPlaceFrame
    {
        public readonly V3 Origin;
        /// <summary>Radians in (-π, π].</summary>
        public readonly double Yaw;

        public ArMapPlaceFrame(V3 origin, double yaw)
        {
            if (!origin.IsFinite || !V3.Fin(yaw)) throw new ArgumentException("non-finite place frame");
            Origin = origin;
            Yaw = Angles.Normalize(yaw);
        }

        public static V3 RotateYaw(double yaw, V3 v)
        {
            double s = Math.Sin(yaw), c = Math.Cos(yaw);
            return new V3(c * v.X + s * v.Z, v.Y, -s * v.X + c * v.Z);
        }
        public static double YawOf(V3 dir) => Math.Atan2(dir.X, dir.Z);

        public V3 ToSession(V3 place) => RotateYaw(Yaw, place) + Origin;
        public V3 ToPlace(V3 session) => RotateYaw(-Yaw, session - Origin);
        public double YawToSession(double placeYaw) => Angles.Normalize(placeYaw + Yaw);
        public double YawToPlace(double sessionYaw) => Angles.Normalize(sessionYaw - Yaw);
        /// <summary>Unity rotation of the frame (about +Y) as [x, y, z, w].</summary>
        public Q4 UnityRotation => new Q4(0, Math.Sin(Yaw / 2), 0, Math.Cos(Yaw / 2));

        /// <summary>Place of an ar-map room: sessionFromRoom is right-handed and gravity-aligned (marker-core relocalize).</summary>
        public static ArMapPlaceFrame FromRoom(RigidPose sessionFromRoom)
        {
            if (!sessionFromRoom.IsRigid) throw new ArgumentException("sessionFromRoom is not rigid");
            return FromForward(sessionFromRoom.T, -sessionFromRoom.Q.Rotate(new V3(0, 0, 1)));
        }

        /// <summary>
        /// Place of one printed marker, matching PetFriend's MarkerFrame rule (floor: forward = top of the picture;
        /// wall: forward = out of the wall). Input: marker-core's gravity-aligned marker frame, right-handed
        /// (+X = marker right, +Y up, +Z = X × Y; on the floor the picture's top is −Z, on a wall +Z is the normal).
        /// </summary>
        public static ArMapPlaceFrame FromMarker(RigidPose sessionFromMarker, MarkerSurface surface)
        {
            if (!sessionFromMarker.IsRigid) throw new ArgumentException("sessionFromMarker is not rigid");
            var z = sessionFromMarker.Q.Rotate(new V3(0, 0, 1));
            return FromForward(sessionFromMarker.T, surface == MarkerSurface.Wall ? z : -z);
        }

        private static ArMapPlaceFrame FromForward(V3 originRh, V3 forwardRh)
        {
            var f = EngineFrames.ToUnity(forwardRh);
            if (Math.Sqrt(f.X * f.X + f.Z * f.Z) < 0.2) throw new ArgumentException("frame is not gravity-aligned (forward is near vertical)");
            return new ArMapPlaceFrame(EngineFrames.ToUnity(originRh), YawOf(f));
        }
    }
}
