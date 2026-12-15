using System;
using UnityEngine;
using UnityEngine.Rendering;

namespace ArMap.Sdk.Unity
{
    /// <summary>
    /// Lights virtual content like the real room: feed it camera frames (any RGBA8 picture of
    /// what the camera sees, e.g. an AR Foundation CPU image or WebCamTexture.GetPixels32) and
    /// it turns <see cref="mainLight"/> towards the real main light (window, lamp, sun), sets its
    /// colour, intensity and shadow strength, and fills the scene's ambient probe from what the
    /// camera has seen around the room.
    ///
    /// Directions are in the room (map) frame: set <see cref="mapRoot"/> to the object that
    /// carries room content (usually the <see cref="ArMapContentRoot"/>); empty = world axes.
    /// Built on the engine-free <see cref="LightEstimator"/> (same numbers as the web SDK).
    /// The main light is found only after the user has looked around; until then the shadow
    /// falls straight down (a soft contact shadow). Synthetic tests only, not yet on phones.
    /// </summary>
    [DisallowMultipleComponent]
    public sealed class ArMapLight : MonoBehaviour
    {
        [Tooltip("Directional light to steer (shines along its forward axis). Empty: only the ambient probe is set.")]
        public Light mainLight;

        [Tooltip("Object whose local axes are the room (map) frame in Unity axes, e.g. the ArMapContentRoot. Empty: world axes.")]
        public Transform mapRoot;

        [Tooltip("Write RenderSettings.ambientProbe from the estimate.")]
        public bool applyAmbient = true;

        [Tooltip("Multiplier on the ambient probe.")]
        [Min(0f)] public float ambientScale = 1f;

        [Tooltip("Light intensity at an average room picture (estimate intensity 0.5).")]
        [Min(0f)] public float lightIntensityScale = 1f;

        [Tooltip("Set the light's shadow strength and soft/hard shadows from the estimate.")]
        public bool applyShadows = true;

        [Tooltip("Horizontal field of view of the frames, degrees. 0: from the camera passed to PushFrame and the frame's aspect.")]
        [Min(0f)] public float frameHfovDeg = 0f;

        public LightEstimator Estimator { get; private set; } = new LightEstimator();
        /// <summary>The estimate last applied (null before the first <see cref="Apply"/>).</summary>
        public LightEstimate LastEstimate { get; private set; }
        public ShadowSettings LastShadow { get; private set; }

        private byte[] _buf;

        /// <summary>Start over (another room).</summary>
        public void ResetEstimate()
        {
            Estimator = new LightEstimator();
            LastEstimate = null;
        }

        /// <summary>
        /// Add a frame seen by <paramref name="cam"/> (its pose gives the directions; null: only
        /// the ambient level). Unity pixel arrays (GetPixels32) are bottom row first.
        /// </summary>
        public void PushFrame(Color32[] pixels, int width, int height, Camera cam, double timeMs, bool bottomUp = true)
        {
            if (pixels == null) throw new ArgumentNullException(nameof(pixels));
            if (pixels.Length < width * height) throw new ArgumentException("pixels must hold width × height values");
            int n = width * height * 4;
            if (_buf == null || _buf.Length != n) _buf = new byte[n];
            for (int i = 0, j = 0; i < width * height; i++, j += 4)
            {
                var c = pixels[i];
                _buf[j] = c.r; _buf[j + 1] = c.g; _buf[j + 2] = c.b; _buf[j + 3] = c.a;
            }
            PushFrame(_buf, width, height, cam, timeMs, bottomUp);
        }

        /// <summary>Same with raw RGBA8 bytes.</summary>
        public void PushFrame(byte[] rgba, int width, int height, Camera cam, double timeMs, bool bottomUp)
        {
            double[] r = cam != null ? CamFromMap(cam.transform) : null;
            double hfov = frameHfovDeg > 0 ? frameHfovDeg
                : cam != null ? 2 * Math.Atan(Math.Tan(cam.fieldOfView * Math.PI / 360) * width / height) * 180 / Math.PI
                : 65;
            Estimator.Push(rgba, width, height, timeMs, r, hfov, bottomUp);
        }

        /// <summary>Estimate and apply to the light and the ambient probe. Call a few times a second, not every frame.</summary>
        public LightEstimate Apply()
        {
            var e = Estimator.Estimate();
            ApplyEstimate(e);
            return e;
        }

        /// <summary>Apply a given estimate (also for estimates computed elsewhere, e.g. on a worker thread).</summary>
        public void ApplyEstimate(LightEstimate e)
        {
            if (e == null) throw new ArgumentNullException(nameof(e));
            LastEstimate = e;
            var s = LightShadow.Settings(e);
            LastShadow = s;
            if (mainLight != null)
            {
                mainLight.color = new Color((float)e.Color[0], (float)e.Color[1], (float)e.Color[2]);
                mainLight.intensity = (float)(lightIntensityScale * e.Intensity / 0.5);
                var d = MapDirToWorld(s.ShineDir);
                var up = Mathf.Abs(Vector3.Dot(d, Vector3.up)) > 0.99f ? Vector3.forward : Vector3.up;
                mainLight.transform.rotation = Quaternion.LookRotation(d, up);
                if (applyShadows)
                {
                    mainLight.shadowStrength = (float)s.Strength;
                    mainLight.shadows = s.Softness > 0.5 ? LightShadows.Soft : LightShadows.Hard;
                }
            }
            if (applyAmbient) RenderSettings.ambientProbe = AmbientProbe(e, mapRoot, ambientScale);
        }

        /// <summary>Unity ambient probe from the estimate's environment samples (a uniform room gives a flat probe of that radiance).</summary>
        public static SphericalHarmonicsL2 AmbientProbe(LightEstimate e, Transform mapRoot = null, float scale = 1f)
        {
            if (e == null) throw new ArgumentNullException(nameof(e));
            float k = UniformNorm() * scale;
            var sh = new SphericalHarmonicsL2();
            sh.Clear();
            for (int i = 0; i < e.SampleDirs.Length; i++)
            {
                var rad = e.SampleRadiance[i];
                if (rad == null) continue;
                var c = new Color((float)rad[0], (float)rad[1], (float)rad[2]);
                // AddDirectionalLight takes the direction towards the light.
                sh.AddDirectionalLight(ToWorld(mapRoot, e.SampleDirs[i]), c, k);
            }
            return sh;
        }

        private static float _norm = -1f;

        /// <summary>Weight that makes the 32 samples of a uniform white room evaluate to white.</summary>
        private static float UniformNorm()
        {
            if (_norm > 0) return _norm;
            var sh = new SphericalHarmonicsL2();
            sh.Clear();
            foreach (var d in LightEstimator.Dirs) sh.AddDirectionalLight(UnityConvert.ToVector3(d), Color.white, 1f);
            var dirs = new[] { Vector3.up, Vector3.down, Vector3.right, Vector3.left, Vector3.forward, Vector3.back };
            var res = new Color[dirs.Length];
            sh.Evaluate(dirs, res);
            float m = 0;
            foreach (var c in res) m += c.g;
            m /= res.Length;
            _norm = m > 1e-6f ? 1f / m : 1f;
            return _norm;
        }

        private Vector3 MapDirToWorld(V3 d) => ToWorld(mapRoot, d);

        private static Vector3 ToWorld(Transform root, V3 d)
        {
            var local = new Vector3((float)d.X, (float)d.Y, (float)-d.Z);
            return root != null ? root.TransformDirection(local) : local;
        }

        private V3 WorldToMapDir(Vector3 w)
        {
            var l = mapRoot != null ? mapRoot.InverseTransformDirection(w) : w;
            return new V3(l.x, l.y, -l.z);
        }

        /// <summary>cam_from_map rotation (CV axes, row-major) of a Unity camera transform.</summary>
        public double[] CamFromMap(Transform cam) => LightSh.CamFromMap(WorldToMapDir(cam.right), WorldToMapDir(cam.up), WorldToMapDir(cam.forward));
    }
}
