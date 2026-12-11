using UnityEngine;

namespace ArMap.Integration.Unity
{
    /// <summary>
    /// Keeps this transform (the content root: pet, tree, decorations authored in place coordinates) where the
    /// ar-map room is, and hides its children when there is no trusted pose. Put it on a child of the XR Origin's
    /// session space (AR Foundation: under XROrigin/TrackablesParent or any transform that shares session space).
    /// Not compiled in ar-map CI (needs a Unity licence); the engine-free logic it calls is tested with dotnet.
    /// </summary>
    public sealed class ArMapContentRoot : MonoBehaviour
    {
        [Tooltip("Keep content visible while a LIGHT pose is briefly held (Limited).")]
        public bool showWhileLimited = true;

        private MarkerSpatialSession _session;

        public void Bind(MarkerSpatialSession session)
        {
            Unbind();
            _session = session;
            _session.PoseUpdated += OnPose;
            _session.StateChanged += OnState;
            SetVisible(false);
        }

        public void Unbind()
        {
            if (_session == null) return;
            _session.PoseUpdated -= OnPose;
            _session.StateChanged -= OnState;
            _session = null;
        }

        private void Update() => _session?.Pump();

        private void OnDestroy() => Unbind();

        private bool Visible(TrackingState s) => s == TrackingState.Tracking || (s == TrackingState.Limited && showWhileLimited);

        private void OnPose(PoseEstimate e)
        {
            if (!Visible(e.Tracking)) { SetVisible(false); return; }
            UnityConvert.MapPoseInUnity(e, out var p, out var r);
            transform.SetLocalPositionAndRotation(p, r);
            SetVisible(true);
        }

        private void OnState(TrackingState s)
        {
            if (!Visible(s)) SetVisible(false);
        }

        private void SetVisible(bool v)
        {
            for (int i = 0; i < transform.childCount; i++) transform.GetChild(i).gameObject.SetActive(v);
        }
    }
}
