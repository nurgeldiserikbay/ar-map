using System;
using System.Collections.Generic;
using UnityEngine;

namespace ArMap.Sdk.Unity
{
    /// <summary>
    /// Guides the first scan of a room: remembers the directions the camera has looked in (and
    /// how far the surfaces were), scores how well the room is covered for finding it again
    /// later, and says what to ask the player next: keep looking here, step back, step closer,
    /// turn left / right (by how much), or done. The game shows the hint its own way.
    ///
    /// Feed it points the camera sees (AR feature points or map points, in Unity world space;
    /// <see cref="SetPoints"/>); views are sampled from <see cref="targetCamera"/> automatically.
    /// Directions are in the room frame of <see cref="mapRoot"/> (empty: world axes).
    /// Built on the engine-free <see cref="ScanCoverage"/> (same numbers as the web SDK).
    /// </summary>
    [DisallowMultipleComponent]
    public sealed class ArMapScanGuide : MonoBehaviour
    {
        [Tooltip("AR camera. Empty: Camera.main.")]
        public Camera targetCamera;

        [Tooltip("Object whose local axes are the room (map) frame, e.g. the ArMapContentRoot. Empty: world axes.")]
        public Transform mapRoot;

        [Tooltip("A new view is remembered after the camera turned this much, degrees…")]
        [Min(1f)] public float newViewTurnDeg = 15f;

        [Tooltip("…or moved this far, metres.")]
        [Min(0.01f)] public float newViewMoveM = 0.25f;

        [Tooltip("At most this many views are kept (oldest dropped).")]
        [Min(8)] public int maxViews = 400;

        [Tooltip("Recompute coverage and hint this often, seconds.")]
        [Min(0.05f)] public float updateEverySeconds = 0.5f;

        public ScanCoverageOptions Options = new ScanCoverageOptions();

        /// <summary>Latest coverage (null before the first update).</summary>
        public ScanCoverageResult Coverage { get; private set; }
        /// <summary>Latest hint (null before the first update).</summary>
        public ScanHint? Hint { get; private set; }
        /// <summary>Raised when the hint's kind or target sector changes.</summary>
        public event Action<ScanHint> HintChanged;
        public int ViewCount => _views.Count;

        private readonly List<CameraView> _views = new List<CameraView>();
        private readonly List<V3> _points = new List<V3>();
        private Vector3 _lastPos;
        private Quaternion _lastRot;
        private bool _hasLast;
        private float _nextUpdate;

        /// <summary>Points the camera sees, Unity world space (replaces the previous set).</summary>
        public void SetPoints(IEnumerable<Vector3> worldPoints)
        {
            _points.Clear();
            foreach (var p in worldPoints) _points.Add(ToMap(mapRoot, p));
        }

        /// <summary>Start a new scan.</summary>
        public void ResetScan()
        {
            _views.Clear();
            _hasLast = false;
            Coverage = null;
            Hint = null;
        }

        private void Update()
        {
            var cam = targetCamera != null ? targetCamera : Camera.main;
            if (cam == null) return;
            Sample(cam.transform);
            if (Time.unscaledTime >= _nextUpdate)
            {
                _nextUpdate = Time.unscaledTime + updateEverySeconds;
                Recompute(cam.transform);
            }
        }

        /// <summary>Remember the camera's view if it turned or moved enough (force: always). Returns true when added.</summary>
        public bool Sample(Transform cam, bool force = false)
        {
            if (!force && _hasLast && Quaternion.Angle(cam.rotation, _lastRot) < newViewTurnDeg && (cam.position - _lastPos).magnitude < newViewMoveM) return false;
            _views.Add(ViewOf(cam, mapRoot));
            if (_views.Count > maxViews) _views.RemoveAt(0);
            _lastPos = cam.position;
            _lastRot = cam.rotation;
            _hasLast = true;
            return true;
        }

        /// <summary>Recompute coverage and the hint for the camera's current view.</summary>
        public ScanHint Recompute(Transform cam)
        {
            Coverage = ScanCoverage.Compute(_views, _points, Options);
            var h = ScanCoverage.Hint(Coverage, ViewOf(cam, mapRoot), Options);
            var old = Hint;
            Hint = h;
            if (old == null || old.Value.Kind != h.Kind || old.Value.Sector != h.Sector) HintChanged?.Invoke(h);
            return h;
        }

        /// <summary>Unity world point → map frame (room root local, z flipped).</summary>
        public static V3 ToMap(Transform root, Vector3 world)
        {
            var l = root != null ? root.InverseTransformPoint(world) : world;
            return new V3(l.x, l.y, -l.z);
        }

        private static V3 DirToMap(Transform root, Vector3 world)
        {
            var l = root != null ? root.InverseTransformDirection(world) : world;
            return new V3(l.x, l.y, -l.z);
        }

        /// <summary>A Unity camera transform as a map-frame camera view (CV axes).</summary>
        public static CameraView ViewOf(Transform cam, Transform root) =>
            new CameraView(LightSh.CamFromMap(DirToMap(root, cam.right), DirToMap(root, cam.up), DirToMap(root, cam.forward)), ToMap(root, cam.position));
    }
}
