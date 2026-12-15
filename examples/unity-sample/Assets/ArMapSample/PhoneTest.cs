using System.Collections;
using System.Text;
using ArMap.Sdk;
using ArMap.Sdk.Unity;
using UnityEngine;

namespace ArMapSample
{
    /// <summary>
    /// Phone test app for AR Map without ARCore (the native tracker): asks for the camera, tracks the printed marker
    /// (ARUCO_MIP_36h12 id 0, 15 cm black square, lying on the floor) and then the room, and shows what it does:
    /// tracking state, where the pose comes from, frame time, the room built so far, and a 3D view (a cube on the
    /// marker, a 1 m floor grid) seen from the tracked camera. Buttons: start/stop a recording for replay on a
    /// computer, gyroscope on/off, reset. Everything is created from code so the APK build needs no scene asset
    /// (Editor/PhoneTestBuild.cs makes one with this component). Not a game: a measuring tool.
    /// </summary>
    public sealed class PhoneTest : MonoBehaviour
    {
        public int markerId = 0;
        public float markerSizeM = 0.15f;
        public float horizontalFovDeg = 65f;

        private ArMapNativeCamera _cam;
        private ArMapNativeRoom _room;
        private Camera _view;
        private string _status = "Запуск…";
        private float _fps;
        private int _frames;
        private float _fpsT;
        private bool _gyro;
        private GUIStyle _text, _button;

        private IEnumerator Start()
        {
            Application.targetFrameRate = 30;
            Screen.sleepTimeout = SleepTimeout.NeverSleep;
            _view = Camera.main != null ? Camera.main : new GameObject("Camera").AddComponent<Camera>();
            _view.clearFlags = CameraClearFlags.SolidColor;
            _view.backgroundColor = new Color(0.08f, 0.09f, 0.12f);
            _view.nearClipPlane = 0.02f;
            BuildWorld();
#if UNITY_ANDROID && !UNITY_EDITOR
            if (!UnityEngine.Android.Permission.HasUserAuthorizedPermission(UnityEngine.Android.Permission.Camera))
            {
                UnityEngine.Android.Permission.RequestUserPermission(UnityEngine.Android.Permission.Camera);
                _status = "Разрешите доступ к камере";
                while (!UnityEngine.Android.Permission.HasUserAuthorizedPermission(UnityEngine.Android.Permission.Camera)) yield return new WaitForSeconds(0.5f);
            }
#endif
            yield return null;
            StartTracking(_gyro);
        }

        private void StartTracking(bool gyro)
        {
            if (_cam != null) Destroy(_cam.gameObject);
            var go = new GameObject("ArMap native camera");
            go.SetActive(false);  // fields first, then Awake/Start
            _cam = go.AddComponent<ArMapNativeCamera>();
            _cam.markerId = markerId;
            _cam.markerSizeM = markerSizeM;
            _cam.horizontalFovDeg = horizontalFovDeg;
            _cam.targetCamera = _view;
            _cam.useGyro = gyro;
            _room = go.AddComponent<ArMapNativeRoom>();
            _room.nativeCamera = _cam;
            go.SetActive(true);
        }

        private void BuildWorld()
        {
            // Marker: a flat cube on the map origin; a 10 cm cube above it; a 1 m grid on the floor (Unity axes).
            var marker = GameObject.CreatePrimitive(PrimitiveType.Cube);
            marker.transform.localScale = new Vector3(markerSizeM, 0.002f, markerSizeM);
            Paint(marker, Color.white);
            var cube = GameObject.CreatePrimitive(PrimitiveType.Cube);
            cube.transform.localScale = Vector3.one * 0.1f;
            cube.transform.position = new Vector3(0, 0.05f, 0);
            Paint(cube, new Color(1f, 0.55f, 0.1f));
            for (int i = -3; i <= 3; i++)
            {
                Line(new Vector3(i, 0, -3), new Vector3(i, 0, 3));
                Line(new Vector3(-3, 0, i), new Vector3(3, 0, i));
            }
            var light = new GameObject("Light").AddComponent<Light>();
            light.type = LightType.Directional;
            light.transform.rotation = Quaternion.Euler(50, -30, 0);
        }

        private static void Paint(GameObject go, Color c)
        {
            go.GetComponent<Renderer>().material.color = c;  // the primitive's default material, always in the build
            Destroy(go.GetComponent<Collider>());
        }

        private static void Line(Vector3 a, Vector3 b)
        {
            var go = new GameObject("grid");
            var l = go.AddComponent<LineRenderer>();
            l.positionCount = 2;
            l.SetPosition(0, a);
            l.SetPosition(1, b);
            l.startWidth = l.endWidth = 0.005f;
            l.material = new Material(Shader.Find("Sprites/Default"));
            l.startColor = l.endColor = new Color(0.4f, 0.8f, 1f, 0.6f);
        }

        private void Update()
        {
            _frames++;
            _fpsT += Time.unscaledDeltaTime;
            if (_fpsT >= 1f) { _fps = _frames / _fpsT; _frames = 0; _fpsT = 0; }
            if (_cam == null) return;
            if (!_cam.Available && _cam.UnavailableReason != null) { _status = "Трекер недоступен: " + _cam.UnavailableReason; return; }
            var src = _cam.Source;
            if (src == null) { _status = _cam.Texture == null ? "Нет камеры" : "Ждём кадр камеры…"; return; }
            var r = src.Last;
            var s = new StringBuilder();
            s.Append(State(r.State)).Append(", ").Append(Source(r.Source));
            if (r.HasPose) s.AppendFormat(" — {0:F2} {1:F2} {2:F2} м", r.MapFromCamera.T.X, r.MapFromCamera.T.Y, r.MapFromCamera.T.Z);
            s.AppendFormat("\nточек в кадре {0}, {1:F0} кадр/с", r.Inliers, _fps);
            if (_cam.Texture != null) s.AppendFormat(", камера {0}×{1}", _cam.Texture.width, _cam.Texture.height);
            var room = _room != null ? _room.Summary : null;
            if (room != null)
            {
                s.AppendFormat("\nкомната: стен {0}, предметов {1}, точек {2}", room.Walls.Count, room.Obstacles.Count, room.PointsUsed);
                if (room.SpansM.Count > 0) s.Append(", между стенами ").Append(string.Join(" × ", room.SpansM.ConvertAll(x => x.ToString("F2")))).Append(" м");
                if (room.HasGrid) s.AppendFormat(", пол свободен {0:P0}", room.Free);
            }
            if (_cam.Recording) s.AppendFormat("\nзапись: {0} кадров, {1:F0} МБ{2}", src.Recorder.Frames, src.Recorder.Bytes / 1048576.0, src.Recorder.Full ? " (место кончилось)" : "");
            else if (_cam.RecordingPath != null) s.Append("\nзапись сохранена: ").Append(_cam.RecordingPath);
            _status = s.ToString();
        }

        private static string State(NativeTrackState s) => s switch
        {
            NativeTrackState.Tracking => "Слежение",
            NativeTrackState.Limited => "Слежение (неуверенно)",
            NativeTrackState.Lost => "Потеряно",
            _ => "Наведите на маркер",
        };

        private static string Source(NativePoseSource s) => s switch
        {
            NativePoseSource.Marker => "по маркеру",
            NativePoseSource.MarkerMap => "маркер + карта",
            NativePoseSource.Map => "по карте комнаты",
            NativePoseSource.Reloc => "нашёл себя заново",
            _ => "нет позы",
        };

        private void OnGUI()
        {
            float u = Screen.height / 60f;
            if (_text == null)
            {
                _text = new GUIStyle(GUI.skin.label) { fontSize = Mathf.RoundToInt(u * 1.4f), wordWrap = true };
                _text.normal.textColor = Color.white;
                _button = new GUIStyle(GUI.skin.button) { fontSize = Mathf.RoundToInt(u * 1.5f) };
            }
            // Camera preview (small, top right) so the user sees what the tracker sees.
            var tex = _cam != null ? _cam.Texture : null;
            if (tex != null && tex.width > 16)
            {
                float w = Screen.width * 0.35f, h = w * tex.height / tex.width;
                var rect = new Rect(Screen.width - w - u, u, w, h);
                var m = GUI.matrix;
                GUIUtility.RotateAroundPivot(-tex.videoRotationAngle, rect.center);
                GUI.DrawTexture(rect, tex, ScaleMode.ScaleToFit);
                GUI.matrix = m;
            }
            GUI.Label(new Rect(u, u, Screen.width * 0.6f, u * 14), _status, _text);
            float bw = (Screen.width - 4 * u) / 3, bh = u * 4, y = Screen.height - bh - u;
            bool rec = _cam != null && _cam.Recording;
            if (GUI.Button(new Rect(u, y, bw, bh), rec ? "Стоп записи" : "Запись", _button) && _cam != null)
            {
                if (rec) _cam.StopRecording();
                else _cam.StartRecording();
            }
            if (GUI.Button(new Rect(2 * u + bw, y, bw, bh), _gyro ? "Гироскоп: вкл" : "Гироскоп: выкл", _button))
            {
                _gyro = !_gyro;
                StartTracking(_gyro);  // the gyroscope is set up when the tracker is made
            }
            if (GUI.Button(new Rect(3 * u + 2 * bw, y, bw, bh), "Сначала", _button) && _cam != null) _cam.ResetTracking();
        }
    }
}
