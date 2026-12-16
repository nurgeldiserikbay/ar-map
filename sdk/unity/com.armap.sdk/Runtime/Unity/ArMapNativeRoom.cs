using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using UnityEngine;

namespace ArMap.Sdk.Unity
{
    /// <summary>
    /// The real room for phones without ARCore: every few seconds copies the sparse map of the native tracker
    /// (<see cref="ArMapNativeCamera"/>), builds room geometry from it off the main thread (<see cref="RoomBuilder"/>:
    /// floor, walls, furniture boxes, free floor) and, when asked, keeps box colliders and an occluder mesh up to date
    /// under <see cref="roomParent"/> (put it under the <see cref="ArMapContentRoot"/> so it moves with the content).
    /// Sparse map points exist only where the picture has texture: plain walls and floors stay unknown until seen.
    /// Another source of map points (e.g. ARCore's point cloud, ArMapArCoreRoom) can take the native tracker's place:
    /// <see cref="PointSource"/>.
    /// </summary>
    [DisallowMultipleComponent]
    public sealed class ArMapNativeRoom : MonoBehaviour
    {
        [Tooltip("The native tracker camera. Empty: the one on this GameObject.")]
        public ArMapNativeCamera nativeCamera;

        [Tooltip("Rebuild the room this often while tracking, seconds.")]
        [Min(0.5f)] public float rebuildEverySeconds = 2f;

        [Tooltip("The marker lies on the floor: the floor is at map height 0 (refined from the points).")]
        public bool markerOnFloor = true;

        [Tooltip("Points used in fewer frames are ignored.")]
        [Min(1)] public int minSeen = 3;

        [Tooltip("Parent of the colliders and the occluder (Unity axes = map axes with z flipped). Empty: no objects, only events.")]
        public Transform roomParent;

        public bool buildColliders = true;

        [Tooltip("Depth-only material for the occluder mesh. Empty: no occluder.")]
        public Material occluderMaterial;

        /// <summary>Latest room (map frame), null before the first build.</summary>
        public RoomGeometry Room { get; private set; }
        public RoomSummary Summary { get; private set; }
        /// <summary>Raised on the main thread after each rebuild.</summary>
        public event Action<RoomGeometry> RoomChanged;

        /// <summary>
        /// Map points from elsewhere instead of <see cref="nativeCamera"/>: fills the list (map frame) and returns false
        /// when there is nothing to build from now (e.g. not tracking). Called on the main thread.
        /// </summary>
        public Func<List<RoomBuilder.MapPoint>, bool> PointSource;

        private readonly List<RoomBuilder.MapPoint> _points = new List<RoomBuilder.MapPoint>();
        private readonly List<GameObject> _colliders = new List<GameObject>();
        private Task<RoomGeometry> _build;
        private float _next;
        private GameObject _occluder;
        private Mesh _occluderMesh;

        private void Awake()
        {
            if (nativeCamera == null) nativeCamera = GetComponent<ArMapNativeCamera>();
        }

        private void Update()
        {
            if (_build != null)
            {
                if (!_build.IsCompleted) return;
                var t = _build;
                _build = null;
                if (t.Status == TaskStatus.RanToCompletion) Apply(t.Result);
                else Debug.LogWarning("ArMapNativeRoom: room build failed: " + t.Exception?.GetBaseException().Message);
            }
            if (Time.unscaledTime < _next) return;
            if (PointSource != null)
            {
                _next = Time.unscaledTime + rebuildEverySeconds;
                if (!PointSource(_points) || _points.Count == 0) return;
            }
            else
            {
                if (nativeCamera == null || !nativeCamera.Available) return;
                _next = Time.unscaledTime + rebuildEverySeconds;
                if (!nativeCamera.Last.HasPose || !NativeTracker.SupportsMapPoints) return;
                lock (nativeCamera.SourceGate) nativeCamera.Source.MapPoints(_points);  // between frames of the tracking thread
            }
            var pts = _points.ToArray();
            var o = new RoomBuilder.Options { FloorY = markerOnFloor ? 0 : (double?)null, MinSeen = minSeen };
            _build = Task.Run(() => RoomBuilder.Build(pts, o));
        }

        /// <summary>Use a room built elsewhere (e.g. loaded with the map) as if it had just been built.</summary>
        public void Apply(RoomGeometry g)
        {
            Room = g ?? throw new ArgumentNullException(nameof(g));
            Summary = RoomSummary.Of(g);
            if (roomParent != null)
            {
                foreach (var go in _colliders) Destroy(go);
                _colliders.Clear();
                if (buildColliders) _colliders.AddRange(ArMapRoomObjects.BuildColliders(roomParent, g));
                if (occluderMaterial != null)
                {
                    if (_occluder == null)
                    {
                        _occluder = new GameObject("armap-room-occluder");
                        _occluder.transform.SetParent(roomParent, false);
                        _occluder.AddComponent<MeshFilter>();
                        _occluder.AddComponent<MeshRenderer>().sharedMaterial = occluderMaterial;
                    }
                    if (_occluderMesh != null) Destroy(_occluderMesh);
                    _occluderMesh = ArMapRoomObjects.BuildOccluderMesh(g);
                    _occluder.GetComponent<MeshFilter>().sharedMesh = _occluderMesh;
                }
            }
            RoomChanged?.Invoke(g);
        }

        /// <summary>Is the spot at a Unity-axes position free floor, blocked or not seen yet? Unknown before the first build.</summary>
        public FloorSpot FloorSpotAt(Vector3 roomLocalPosition, float radiusM) =>
            Room == null ? FloorSpot.Unknown : ArMapRoomObjects.FloorSpotAt(Room, roomLocalPosition, radiusM);

        private void OnDestroy()
        {
            foreach (var go in _colliders) if (go != null) Destroy(go);
            if (_occluder != null) Destroy(_occluder);
            if (_occluderMesh != null) Destroy(_occluderMesh);
        }
    }
}
