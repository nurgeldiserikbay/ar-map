using System;

namespace ArMap.Integration
{
    /// <summary>
    /// ar-map local frames (right-handed, +Y up) ↔ Unity (left-handed, +Y up, +Z forward). spatial-frames-v1:
    /// S = diag(1,1,-1) for both bases, t' = S t, R' = S R S, q' = (-qx, -qy, qz, qw) up to sign. S itself is a
    /// reflection and is never a quaternion. The same S maps to Babylon.js (virtual-world), so a pose has the same
    /// numbers in both games. Vectors: tests/contracts/frame-vectors.json, integrations/vectors/engine-interop-v1.json.
    /// </summary>
    public static class EngineFrames
    {
        public static V3 ToUnity(V3 v) => new V3(v.X, v.Y, -v.Z);
        public static V3 FromUnity(V3 v) => ToUnity(v);
        public static Q4 ToUnity(Q4 q) => new Q4(-q.X, -q.Y, q.Z, q.W);
        public static Q4 FromUnity(Q4 q) => ToUnity(q);

        /// <summary>Converts a pose whose parent AND child are ar-map frames. Throws on a non-rigid pose.</summary>
        public static RigidPose ToUnity(RigidPose p)
        {
            if (!p.IsRigid) throw new ArgumentException("pose is not rigid (non-finite or non-unit quaternion)");
            return new RigidPose(ToUnity(p.T), ToUnity(p.Q));
        }
        public static RigidPose FromUnity(RigidPose p) => ToUnity(p);
    }
}
