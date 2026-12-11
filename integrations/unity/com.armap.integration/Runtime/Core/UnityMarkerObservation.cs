using System;

namespace ArMap.Integration
{
    /// <summary>
    /// A printed marker as AR Foundation reports a tracked image (Unity session coordinates: image in its local x-z
    /// plane, +y = normal, +z = top edge of the picture, +x = right) → marker-core's gravity-aligned marker frame in
    /// ar-map right-handed session coordinates (+X = marker right, +Y up, +Z = X × Y). The result feeds
    /// RoomFix.FromSingleMarker or ArMapPlaceFrame.FromMarker; engine-free so it is tested outside Unity.
    /// </summary>
    public static class UnityMarkerObservation
    {
        public static RigidPose GravityMarkerFromUnityImage(V3 positionUnity, Q4 rotationUnity)
        {
            if (!positionUnity.IsFinite || !rotationUnity.IsFinite || Math.Abs(rotationUnity.Norm - 1) > 1e-3) throw new ArgumentException("non-finite or non-unit image pose");
            var right = EngineFrames.FromUnity(rotationUnity.Rotate(new V3(1, 0, 0)));
            var heading = Math.Sqrt(right.X * right.X + right.Z * right.Z) > 0.3 ? right : EngineFrames.FromUnity(rotationUnity.Rotate(new V3(0, 1, 0))); // marker-core falls back to the normal
            if (Math.Sqrt(heading.X * heading.X + heading.Z * heading.Z) < 1e-6) throw new ArgumentException("heading is vertical");
            double yaw = Math.Atan2(-heading.Z, heading.X); // marker-core math.ts frameFromOriginAndHeading
            return new RigidPose(EngineFrames.FromUnity(positionUnity), new Q4(0, Math.Sin(yaw / 2), 0, Math.Cos(yaw / 2)));
        }
    }
}
