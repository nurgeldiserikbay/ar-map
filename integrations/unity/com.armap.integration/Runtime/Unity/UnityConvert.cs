using UnityEngine;

namespace ArMap.Integration.Unity
{
    /// <summary>Unity value types ↔ ar-map engine-free types. Values are already in Unity axes on both sides.</summary>
    public static class UnityConvert
    {
        public static V3 ToV3(Vector3 v) => new V3(v.x, v.y, v.z);
        public static Q4 ToQ4(Quaternion q) => new Q4(q.x, q.y, q.z, q.w);
        public static Vector3 ToVector3(V3 v) => new Vector3((float)v.X, (float)v.Y, (float)v.Z);
        public static Quaternion ToQuaternion(Q4 q) => new Quaternion((float)q.X, (float)q.Y, (float)q.Z, (float)q.W);

        /// <summary>The map pose of an estimate (ar-map right-handed) as a Unity position and rotation.</summary>
        public static void MapPoseInUnity(PoseEstimate e, out Vector3 position, out Quaternion rotation)
        {
            var u = EngineFrames.ToUnity(e.Pose.Transform);
            position = ToVector3(u.T);
            rotation = ToQuaternion(u.Q);
        }
    }
}
