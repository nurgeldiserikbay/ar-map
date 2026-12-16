using System.Collections;
using ArMap.Sdk;
using ArMap.Sdk.ARFoundation;
using ArMap.Sdk.Unity;
using Unity.XR.CoreUtils;
using UnityEngine;
using UnityEngine.XR.ARFoundation;
using UnityEngine.XR.Management;

namespace ArMapSample
{
    /// <summary>
    /// The smallest game-side use of AR Map in Unity, to copy into a game: one component on an empty object in an
    /// otherwise empty scene. On a phone with ARCore it uses ARCore's tracking plus the printed AR Map marker
    /// (<see cref="ArMapArCoreMarkerSession"/>); without ARCore, AR Map's own tracker on the plain camera
    /// (<see cref="ArMapNativeCamera"/>). Either way the game puts its objects under <see cref="Content"/> in map
    /// coordinates (metres, marker centre at the origin, floor at y = 0, Unity axes) and they stay in the room;
    /// they are hidden while tracking is lost. Here: a 10 cm cube standing on the marker.
    /// Needs the same player settings as the phone test (Editor/PhoneTestBuild.cs: ARCore Optional, IL2CPP ARM64).
    /// </summary>
    public sealed class MinimalArGame : MonoBehaviour
    {
        [Tooltip("Id of the printed marker (ARUCO_MIP_36h12) and the side of its black square, metres.")]
        public int markerId;
        public float markerSizeM = 0.15f;
        [Tooltip("Use ARCore where the phone has it (off: always AR Map's own tracker).")]
        public bool preferArCore = true;

        /// <summary>Parent for the game's objects, in map coordinates.</summary>
        public Transform Content { get; private set; }
        /// <summary>The session the game listens to (pose, tracking state, anchors).</summary>
        public ISpatialSession Session { get; private set; }
        public ArMapContentRoot Root { get; private set; }
        /// <summary>"arcore", "native", or why AR could not start.</summary>
        public string Mode { get; private set; } = "starting";

        private IEnumerator Start()
        {
            if (preferArCore) yield return TryArCore();
            if (Session == null) StartNative();
            if (Session == null) yield break;
            var cube = GameObject.CreatePrimitive(PrimitiveType.Cube);
            cube.transform.SetParent(Content, false);
            cube.transform.localScale = Vector3.one * 0.1f;
            cube.transform.localPosition = new Vector3(0, 0.05f, 0);
            Root.TrackingChanged += s => Debug.Log("AR Map tracking: " + s);
        }

        private IEnumerator TryArCore()
        {
            var manager = XRGeneralSettings.Instance != null ? XRGeneralSettings.Instance.Manager : null;
            if (manager == null) yield break;
            if (manager.activeLoader == null) yield return manager.InitializeLoader();
            if (manager.activeLoader == null) yield break;
            yield return ARSession.CheckAvailability();
            if (ARSession.state == ARSessionState.Unsupported || ARSession.state == ARSessionState.None)
            {
                manager.DeinitializeLoader();
                yield break;
            }
            manager.StartSubsystems();
            new GameObject("AR Session").AddComponent<ARSession>();

            // XR Origin → Camera Offset → AR Camera, as AR Foundation's own prefab; the camera follows ARCore's pose.
            var originGo = new GameObject("XR Origin");
            originGo.SetActive(false);
            var origin = originGo.AddComponent<XROrigin>();
            var offset = new GameObject("Camera Offset").transform;
            offset.SetParent(originGo.transform, false);
            var camGo = new GameObject("AR Camera");
            camGo.transform.SetParent(offset, false);
            var cam = camGo.AddComponent<Camera>();
            cam.clearFlags = CameraClearFlags.SolidColor;
            cam.backgroundColor = Color.black;
            cam.nearClipPlane = 0.02f;
            cam.tag = "MainCamera";
            var camManager = camGo.AddComponent<ARCameraManager>();
            camGo.AddComponent<ARCameraBackground>();
            PhoneTest.AddTrackedPoseDriver(camGo);
            origin.Camera = cam;
            origin.CameraFloorOffsetObject = offset.gameObject;

            // Content lives in session space: under the origin's trackables parent (the origin itself here).
            Root = new GameObject("AR Map content").AddComponent<ArMapContentRoot>();
            Root.transform.SetParent(origin.TrackablesParent != null ? origin.TrackablesParent : originGo.transform, false);
            Content = Root.transform;
            var s = originGo.AddComponent<ArMapArCoreMarkerSession>();
            s.origin = origin;
            s.cameraManager = camManager;
            s.markerId = markerId;
            s.markerSizeM = markerSizeM;
            s.contentRoot = Root;
            originGo.SetActive(true);
            Session = s.Session;
            Mode = "arcore";
        }

        private void StartNative()
        {
            var cam = Camera.main != null ? Camera.main : new GameObject("Camera").AddComponent<Camera>();
            var go = new GameObject("AR Map camera");
            go.SetActive(false);
            var native = go.AddComponent<ArMapNativeCamera>();
            native.markerId = markerId;
            native.markerSizeM = markerSizeM;
            native.targetCamera = cam;
            Root = new GameObject("AR Map content").AddComponent<ArMapContentRoot>();
            Content = Root.transform;
            native.contentRoot = Root;
            go.SetActive(true);
            if (!native.Available)
            {
                Mode = "AR is not available: " + native.UnavailableReason;
                return;
            }
            Session = native.Session;
            Mode = "native";
        }
    }
}
