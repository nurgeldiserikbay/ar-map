using System.Collections.Generic;
using UnityEngine;

namespace ArMap.Sdk.Unity
{
    /// <summary>
    /// Unity objects for a real room (room-geometry-v0): static box colliders for the floor, walls and
    /// furniture, and an invisible occluder mesh. Build them under the same parent as the content that is
    /// laid out in room coordinates (e.g. under an <see cref="ArMapContentRoot"/>), so they move with it.
    /// Game agnostic: layers, physics materials and the depth-only material are the game's choice.
    /// </summary>
    public static class ArMapRoomObjects
    {
        /// <summary>One child GameObject with a BoxCollider per room box (Unity axes). Returns the created objects.</summary>
        public static List<GameObject> BuildColliders(Transform parent, RoomGeometry g, RoomColliderOptions options = null)
        {
            options = options ?? new RoomColliderOptions();
            options.Handedness = Handedness.Left;
            var made = new List<GameObject>();
            int i = 0;
            foreach (var b in RoomShapes.Colliders(g, options))
            {
                var go = new GameObject("armap-" + b.Kind.ToString().ToLowerInvariant() + "-" + i++);
                go.transform.SetParent(parent, false);
                go.transform.SetLocalPositionAndRotation(UnityConvert.ToVector3(b.Center), UnityConvert.ToQuaternion(b.Rotation));
                var c = go.AddComponent<BoxCollider>();
                c.size = 2f * UnityConvert.ToVector3(b.HalfExtents);
                made.Add(go);
            }
            return made;
        }

        /// <summary>The occluder as a Unity mesh (Unity axes). Draw it with a depth-only, double-sided material before other geometry.</summary>
        public static Mesh BuildOccluderMesh(RoomGeometry g, RoomOccluderOptions options = null)
        {
            options = options ?? new RoomOccluderOptions();
            options.Handedness = Handedness.Left;
            var m = RoomShapes.Occluder(g, options);
            var verts = new Vector3[m.Positions.Length / 3];
            for (int i = 0; i < verts.Length; i++) verts[i] = new Vector3(m.Positions[3 * i], m.Positions[3 * i + 1], m.Positions[3 * i + 2]);
            var mesh = new Mesh { name = "armap-room-occluder" };
            if (verts.Length > 65535) mesh.indexFormat = UnityEngine.Rendering.IndexFormat.UInt32;
            mesh.vertices = verts;
            mesh.triangles = m.Indices;
            mesh.RecalculateBounds();
            return mesh;
        }

        /// <summary>Is the spot at a Unity-axes position (y ignored) free floor, blocked or not seen yet?</summary>
        public static FloorSpot FloorSpotAt(RoomGeometry g, Vector3 unityPosition, float radiusM) =>
            g.FloorSpotAt(unityPosition.x, -unityPosition.z, radiusM);

        /// <summary>Can an agent stand at this Unity-axes position (y ignored)?</summary>
        public static bool CanStand(RoomNavGrid nav, Vector3 unityPosition) => nav.CanStand(unityPosition.x, -unityPosition.z);

        /// <summary>
        /// A walking path on the real floor between two Unity-axes positions, as Unity points at height y
        /// (e.g. the floor height), or null when there is no way. Use RoomNavGrid.Build(geometry) once per room.
        /// </summary>
        public static List<Vector3> FindPath(RoomNavGrid nav, Vector3 from, Vector3 to, float y, float snapM = 0.5f)
        {
            var p = nav.FindPath(from.x, -from.z, to.x, -to.z, snapM);
            if (p == null) return null;
            var pts = new List<Vector3>(p.Points.Count);
            foreach (var q in p.Points) pts.Add(new Vector3((float)q.X, y, (float)-q.Z));
            return pts;
        }
    }
}
