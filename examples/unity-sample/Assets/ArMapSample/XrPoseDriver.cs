using System.Collections.Generic;
using UnityEngine;
using UnityEngine.XR;

namespace ArMapSample
{
    /// <summary>
    /// Moves this transform (the XR Origin's camera) to the AR device pose through the engine's built-in XR input API,
    /// so the phone test needs neither the Input System's TrackedPoseDriver nor legacy input helpers. Updated in
    /// Update and again just before rendering.
    /// </summary>
    public sealed class XrPoseDriver : MonoBehaviour
    {
        private readonly List<InputDevice> _devices = new List<InputDevice>();

        private void OnEnable() => Application.onBeforeRender += Apply;
        private void OnDisable() => Application.onBeforeRender -= Apply;
        private void Update() => Apply();

        private void Apply()
        {
            var d = InputDevices.GetDeviceAtXRNode(XRNode.CenterEye);
            if (!d.isValid)
            {
                InputDevices.GetDevicesWithCharacteristics(InputDeviceCharacteristics.TrackedDevice, _devices);
                if (_devices.Count == 0) return;
                d = _devices[0];
            }
            if ((d.TryGetFeatureValue(CommonUsages.centerEyePosition, out Vector3 p) || d.TryGetFeatureValue(CommonUsages.devicePosition, out p)) &&
                (d.TryGetFeatureValue(CommonUsages.centerEyeRotation, out Quaternion q) || d.TryGetFeatureValue(CommonUsages.deviceRotation, out q)))
                transform.SetLocalPositionAndRotation(p, q);
        }
    }
}
