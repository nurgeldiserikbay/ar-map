using System;
using System.Collections.Generic;
using UnityEngine;

namespace ArMap.Sdk.Unity
{
    /// <summary>
    /// The player's hand (or a pet, a child leaning in) hides virtual objects behind it.
    /// The game runs any person / hand segmenter on a small camera frame and passes the binary
    /// mask (<see cref="PushMask"/>, rows top to bottom); on phones with a depth map it also passes
    /// depth readings (<see cref="PushDepth"/>). This component keeps a depth-only card in front of
    /// <see cref="targetCamera"/> at the hand's distance, drawn first, writing depth only where the
    /// mask says "hand", so the camera picture of the hand shows through the virtual objects.
    ///
    /// Built on the engine-free <see cref="HandOcclusion"/> (same numbers as the web SDK).
    /// Shader "ArMap/HandOccluder" (Runtime/Shaders): in player builds assign <see cref="occluderShader"/>
    /// (Shader.Find only sees shaders that are included in the build). Synthetic tests only.
    /// </summary>
    [DisallowMultipleComponent]
    public sealed class ArMapHandOccluder : MonoBehaviour
    {
        [Tooltip("Camera that renders the AR view. Empty: Camera.main.")]
        public Camera targetCamera;

        [Tooltip("Depth-only mask shader. Empty: Shader.Find(\"ArMap/HandOccluder\") (editor, or when the shader is included in the build).")]
        public Shader occluderShader;

        [Tooltip("Maps screen UV to mask UV: scale (x, y), offset (z, w). Identity when the mask covers exactly the screen.")]
        public Vector4 screenToMaskUv = new Vector4(1, 1, 0, 0);

        [Tooltip("Nearer than this, metres, a blob with a depth reading counts as in front of the virtual objects.")]
        [Min(0.1f)] public float nearM = 1.3f;

        [Tooltip("Without depth, a hand is assumed this far, metres (arm's length).")]
        [Min(0.05f)] public float handGuessM = 0.45f;

        /// <summary>Clock in milliseconds used by Update (default: realtime since startup). Tests and recordings can replace it.</summary>
        public Func<double> clockMs = () => Time.realtimeSinceStartupAsDouble * 1000.0;

        /// <summary>The frame shown now (null: card hidden).</summary>
        public HandOcclusionFrame Shown { get; private set; }
        /// <summary>The card object (child of the camera), created on first use.</summary>
        public GameObject Card => _card;
        public Texture2D MaskTexture => _tex;

        private HandOcclusion _occ;
        private GameObject _card;
        private MeshRenderer _renderer;
        private Material _mat;
        private Texture2D _tex;
        private HandOcclusionFrame _uploaded;

        private HandOcclusion Occ => _occ ??= new HandOcclusion(new HandOcclusionOptions { NearM = nearM, HandGuessM = handGuessM });

        /// <summary>
        /// A segmenter answer (non-zero = hand / person / pet). sentAtMs (when the camera frame went
        /// to the segmenter) and intervalMs (how often frames are sent) stretch the lifetime on slow phones.
        /// </summary>
        public void PushMask(IReadOnlyList<byte> mask, int width, int height, double? sentAtMs = null, double? intervalMs = null)
            => Occ.PushMask(mask, width, height, clockMs(), sentAtMs, intervalMs);

        /// <summary>A depth reading this frame: (u, v in 0..1, rows top-down) → metres, 0 where unknown.</summary>
        public void PushDepth(Func<double, double, double> depthAt) => Occ.PushDepth(depthAt, clockMs());

        /// <summary>The segmenter found nothing: hide the card.</summary>
        public void Clear() => Occ.Clear();

        private void LateUpdate() => Refresh();

        /// <summary>Place or hide the card for the current time (called every frame from LateUpdate).</summary>
        public void Refresh()
        {
            var cam = targetCamera != null ? targetCamera : Camera.main;
            var f = cam != null ? Occ.Current(clockMs()) : null;
            Shown = f;
            if (f == null)
            {
                if (_renderer != null) _renderer.enabled = false;
                return;
            }
            Ensure(cam);
            if (!ReferenceEquals(f, _uploaded)) Upload(f);
            double tanY = Math.Tan(cam.fieldOfView * Math.PI / 360);
            var card = HandMask.Card(f.DistanceM, tanY * cam.aspect, tanY, cam.nearClipPlane);
            var t = _card.transform;
            t.localPosition = new Vector3(0, 0, (float)card.DistanceM);
            t.localRotation = Quaternion.identity;
            t.localScale = new Vector3((float)card.WidthM, (float)card.HeightM, 1);
            _mat.SetVector("_MaskST", screenToMaskUv);
            _renderer.enabled = true;
        }

        private void Ensure(Camera cam)
        {
            if (_card != null && _card.transform.parent == cam.transform) return;
            if (_card == null)
            {
                _card = new GameObject("ArMapHandCard");
                _card.hideFlags = HideFlags.DontSave;
                var mesh = new Mesh { name = "ArMapHandCard" };
                mesh.vertices = new[] { new Vector3(-0.5f, -0.5f, 0), new Vector3(0.5f, -0.5f, 0), new Vector3(0.5f, 0.5f, 0), new Vector3(-0.5f, 0.5f, 0) };
                mesh.uv = new[] { new Vector2(0, 0), new Vector2(1, 0), new Vector2(1, 1), new Vector2(0, 1) };
                mesh.triangles = new[] { 0, 2, 1, 0, 3, 2 };
                mesh.RecalculateBounds();
                _card.AddComponent<MeshFilter>().sharedMesh = mesh;
                _renderer = _card.AddComponent<MeshRenderer>();
                _renderer.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;
                _renderer.receiveShadows = false;
                var sh = occluderShader != null ? occluderShader : Shader.Find("ArMap/HandOccluder");
                if (sh == null) throw new InvalidOperationException("Shader ArMap/HandOccluder not found: assign occluderShader");
                _mat = new Material(sh) { name = "ArMapHandOccluder", renderQueue = 1990 };
                _renderer.sharedMaterial = _mat;
            }
            _card.transform.SetParent(cam.transform, false);
        }

        private void Upload(HandOcclusionFrame f)
        {
            if (_tex == null || _tex.width != f.W || _tex.height != f.H)
            {
                if (_tex != null) DestroyObj(_tex);
                _tex = new Texture2D(f.W, f.H, TextureFormat.R8, false) { name = "ArMapHandMask", wrapMode = TextureWrapMode.Clamp, filterMode = FilterMode.Bilinear };
            }
            // Mask rows are top to bottom; texture row 0 is the bottom.
            var px = new byte[f.W * f.H];
            for (int y = 0; y < f.H; y++) Array.Copy(f.Mask, y * f.W, px, (f.H - 1 - y) * f.W, f.W);
            _tex.SetPixelData(px, 0);
            _tex.Apply(false, false);
            _mat.SetTexture("_MaskTex", _tex);
            _uploaded = f;
        }

        private void OnDestroy()
        {
            if (_card != null) DestroyObj(_card);
            if (_mat != null) DestroyObj(_mat);
            if (_tex != null) DestroyObj(_tex);
        }

        private static void DestroyObj(UnityEngine.Object o)
        {
            if (Application.isPlaying) Destroy(o); else DestroyImmediate(o);
        }
    }
}
