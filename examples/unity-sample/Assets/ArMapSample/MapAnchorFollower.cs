using ArMap.Sdk;
using ArMap.Sdk.Unity;
using UnityEngine;

namespace ArMapSample
{
    /// <summary>
    /// Minimal use of the AR Map Unity SDK: keeps this object on a map anchor.
    /// A game feeds pose estimates from its ISpatialSession (marker, VO source
    /// or the anchor service); here one fixed estimate stands in for them so
    /// the sample runs without a camera.
    /// </summary>
    public sealed class MapAnchorFollower : MonoBehaviour
    {
        [Tooltip("Anchor position in the AR Map frame (right-handed, +Y up), metres.")]
        public Vector3 mapPosition = new Vector3(0.5f, 0f, -1.5f);

        [Tooltip("Turn of the anchor about +Y in the AR Map frame, degrees.")]
        public float mapYawDeg = 90f;

        private void Update()
        {
            var h = mapYawDeg * Mathf.Deg2Rad / 2f;
            var estimate = new PoseEstimate
            {
                Pose = new SdkPose(
                    new FrameRef(FrameKind.Map, "sample-map", "r1", MarkerSpatialSession.LocalConvention),
                    new FrameRef(FrameKind.Anchor, "sample-anchor", "r1", MarkerSpatialSession.LocalConvention),
                    new RigidPose(new V3(mapPosition.x, mapPosition.y, mapPosition.z), new Q4(0, Mathf.Sin(h), 0, Mathf.Cos(h)))),
                Source = "sample",
            };
            UnityConvert.MapPoseInUnity(estimate, out var p, out var r);
            transform.SetPositionAndRotation(p, r);
        }
    }
}
