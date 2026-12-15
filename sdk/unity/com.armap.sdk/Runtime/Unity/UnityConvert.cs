using UnityEngine;

namespace ArMap.Sdk.Unity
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

        /// <summary>
        /// Colour pixels → grey (BT.601 luma, rounded), row 0 at the top. Unity textures are bottom-up
        /// (<paramref name="bottomUp"/>). <paramref name="grey"/> is reused when it already holds width*height bytes.
        /// </summary>
        public static byte[] ToGrey(Color32[] pixels, int width, int height, bool bottomUp, byte[] grey = null)
        {
            int n = width * height;
            if (pixels == null || pixels.Length < n) throw new System.ArgumentException("pixels must hold width*height colours");
            if (grey == null || grey.Length != n) grey = new byte[n];
            for (int y = 0; y < height; y++)
            {
                int src = (bottomUp ? height - 1 - y : y) * width, dst = y * width;
                for (int x = 0; x < width; x++)
                {
                    var c = pixels[src + x];
                    grey[dst + x] = (byte)((int)(c.r * 0.299 + c.g * 0.587 + c.b * 0.114 + 0.5) & 0xff);
                }
            }
            return grey;
        }
    }
}
