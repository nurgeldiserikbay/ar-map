using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Text;
using ArMap.Sdk;
using ArMap.Sdk.ARFoundation;
using ArMap.Sdk.Unity;
using Unity.XR.CoreUtils;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.XR.ARFoundation;
using UnityEngine.XR.Management;

namespace ArMapSample
{
    /// <summary>
    /// Phone test app for AR Map without ARCore (the native tracker): asks for the camera, tracks the printed marker
    /// (ARUCO_MIP_36h12 id 0, 15 cm black square, lying on the floor) and then the room, and shows what it does:
    /// tracking state, where the pose comes from, frame time, the room built so far, and a 3D view (a cube on the
    /// marker, a 1 m floor grid) seen from the tracked camera. Buttons: start/stop a recording for replay on a
    /// computer, gyroscope on/off, reset. Everything is created from code so the APK build needs no scene asset
    /// (Editor/PhoneTestBuild.cs makes one with this component). Not a game: a measuring tool.
    ///
    /// On a phone with ARCore (Galaxy A51) the «Сравнить с ARCore» button switches to ARCore's camera: the same images
    /// go through our tracker (<see cref="ArMapArCoreReference"/>) and the screen shows how far it is from ARCore
    /// (after fitting the two worlds onto each other) and its scale; the marker, cube and grid are drawn where our map
    /// puts them, over ARCore's camera image, so they should sit on the printed marker. «Запись» then also stores
    /// ARCore's poses. ARCore is optional in the APK: phones without it keep the plain-camera mode.
    ///
    /// «Съёмка комнаты» (room capture, AR Map Studio #251): starts a new map at the marker and shows how the capture
    /// goes (<see cref="RoomCapture"/>: coverage, points, path, lost time, where to look next). «Сохранить карту» writes
    /// a map draft (map points with descriptors, no camera images) to persistentDataPath/maps on the phone; nothing is
    /// sent anywhere. «Найти себя по карте» starts a session in the last saved map: the tracker finds itself in it
    /// without the marker, which is how another visit (or, later, another phone) relocalises.
    ///
    /// «Улица» (street walk): the tracker in outdoor mode (marker on the ground, far points, the ground holds the scale;
    /// <see cref="NativeTracker.SupportsOutdoor"/>), GPS and compass on; «Запись» then writes armap-street-*.arfr
    /// (or armap-arcore-street-*.arfr with ARCore's poses) and the GPS/compass log beside it (*.geo.jsonl), up to
    /// <see cref="StreetRecordingMb"/> MB, for tuning the outdoor tracking on a computer. Both stay on the phone unless
    /// the user shares them («Поделиться записью»): they show the street and where the user walked.
    ///
    /// «Расставить предметы» (room arrangement, room-arrange-v0): a sample set of the player's items (wardrobe, shelf,
    /// armchair, plant, lamp, pet bed) is arranged in the room the tracker has found so far (<see cref="RoomArrange"/>:
    /// on the floor, off walls and real furniture, the way from the marker to the phone kept free) and shown as
    /// coloured boxes in the 3D view. Press again after walking more: a fuller room gives a better arrangement.
    ///
    /// «Игра: светлячки» (PhoneTest.Game.cs, <see cref="FireflyGame"/>): a small game in the room found so far. Tap
    /// the floor on the screen and the pet runs there around real furniture and the arranged items; catch the
    /// fireflies, keep away from the robot vacuum. Fireflies behind real walls and furniture are hidden.
    /// </summary>
    public sealed partial class PhoneTest : MonoBehaviour
    {
        public int markerId = 0;
        public float markerSizeM = 0.15f;
        public float horizontalFovDeg = 65f;

        private ArMapNativeCamera _cam;
        private ArMapNativeRoom _room;
        private Camera _view;
        private string _status = "Запуск…";
        private readonly List<GameObject> _decor = new List<GameObject>();
        private string _decorText = "";
        private float _fps;
        private int _frames;
        private float _fpsT;
        private readonly RecordingShare _share = new RecordingShare();
        private bool _hasRecordings;
        private float _recCheckT;
        private bool _gyro;
        private GUIStyle _text, _button;
        private Transform _world;  // marker, cube and grid: the tracker's map frame
        // ARCore comparison mode
        private bool _arMode, _arStarting;
        private GameObject _arSession, _arOrigin;
        private ArMapArCoreReference _arRef;
        private ArMapArCoreRoom _arRoom;
        private readonly TrackingAdvisor _advisor = new TrackingAdvisor();
        private ArMapArCoreMarkerSession _arMarker;
        private ArMapContentRoot _arMarkerRoot;
        private string _arMessage;
        // Room capture mode («Съёмка комнаты»): quality and hints while the room is mapped, map draft saved on the phone.
        private bool _capturing;
        private readonly RoomCapture _capture = new RoomCapture();
        private readonly List<MapLandmark> _exportBuf = new List<MapLandmark>();
        private long _lastObservedUs = long.MinValue;
        private float _mapExportT;
        private string _captureMessage;
        private bool _priorMode;  // a saved map was loaded: the tracker searches for it, no marker needed
        // Street walk («Улица»): outdoor tracker, GPS and compass, longer recordings.
        public const int StreetRecordingMb = 1024;
        private bool _outdoor;
        private bool _locationAsked;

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
            _cam.outdoor = _outdoor;
            _room = go.AddComponent<ArMapNativeRoom>();
            _room.nativeCamera = _cam;
            go.SetActive(true);
        }

        private void BuildWorld()
        {
            _world = new GameObject("map frame").transform;
            // Marker: a flat cube on the map origin; a 10 cm cube above it; a 1 m grid on the floor (Unity axes).
            var marker = GameObject.CreatePrimitive(PrimitiveType.Cube);
            marker.transform.localScale = new Vector3(markerSizeM, 0.002f, markerSizeM);
            Paint(marker, Color.white);
            marker.transform.SetParent(_world, false);
            var cube = GameObject.CreatePrimitive(PrimitiveType.Cube);
            cube.transform.localScale = Vector3.one * 0.1f;
            cube.transform.position = new Vector3(0, 0.05f, 0);
            Paint(cube, new Color(1f, 0.55f, 0.1f));
            cube.transform.SetParent(_world, false);
            for (int i = -3; i <= 3; i++)
            {
                Line(new Vector3(i, 0, -3), new Vector3(i, 0, 3)).SetParent(_world, false);
                Line(new Vector3(-3, 0, i), new Vector3(3, 0, i)).SetParent(_world, false);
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

        private static Transform Line(Vector3 a, Vector3 b)
        {
            var go = new GameObject("grid");
            var l = go.AddComponent<LineRenderer>();
            l.useWorldSpace = false;
            l.positionCount = 2;
            l.SetPosition(0, a);
            l.SetPosition(1, b);
            l.startWidth = l.endWidth = 0.005f;
            l.material = new Material(Shader.Find("Sprites/Default"));
            l.startColor = l.endColor = new Color(0.4f, 0.8f, 1f, 0.6f);
            return go.transform;
        }

        /// <summary>Whether the APK carries an XR loader (ARCore); phones without ARCore find out when it starts.</summary>
        private static bool HasArLoader()
        {
            var m = XRGeneralSettings.Instance != null ? XRGeneralSettings.Instance.Manager : null;
            return m != null && m.activeLoaders != null && m.activeLoaders.Count > 0;
        }

        private IEnumerator StartArCore()
        {
            _arStarting = true;
            _arMessage = "Запуск ARCore…";
            var manager = XRGeneralSettings.Instance.Manager;
            if (manager.activeLoader == null) yield return manager.InitializeLoader();
            if (manager.activeLoader == null)
            {
                _arMessage = "ARCore не запустился на этом телефоне";
                _arStarting = false;
                yield break;
            }
            yield return ARSession.CheckAvailability();
            if (ARSession.state == ARSessionState.Unsupported || ARSession.state == ARSessionState.None)
            {
                _arMessage = "На этом телефоне нет ARCore";
                manager.DeinitializeLoader();
                _arStarting = false;
                yield break;
            }
            // The plain camera must be free for ARCore.
            if (_cam != null) { _cam.StopRecording(); Destroy(_cam.gameObject); _cam = null; _room = null; }
            yield return null;
            manager.StartSubsystems();

            _arSession = new GameObject("AR Session");
            _arSession.AddComponent<ARSession>();
            _arOrigin = new GameObject("XR Origin");
            _arOrigin.SetActive(false);
            var origin = _arOrigin.AddComponent<XROrigin>();
            var offset = new GameObject("Camera Offset").transform;
            offset.SetParent(_arOrigin.transform, false);
            var camGo = new GameObject("AR Camera");
            camGo.transform.SetParent(offset, false);
            var cam = camGo.AddComponent<Camera>();
            cam.clearFlags = CameraClearFlags.SolidColor;
            cam.backgroundColor = Color.black;
            cam.nearClipPlane = 0.02f;
            cam.tag = "MainCamera";
            var camManager = camGo.AddComponent<ARCameraManager>();
            camGo.AddComponent<ARCameraBackground>();
            // ARCore's camera pose. The Input System's TrackedPoseDriver is what AR Foundation's own XR Origin uses;
            // XrPoseDriver (the older XR input API) alone left the camera standing still on a Galaxy A51.
            AddTrackedPoseDriver(camGo);
            camGo.AddComponent<XrPoseDriver>();
            origin.Camera = cam;
            origin.CameraFloorOffsetObject = offset.gameObject;
            _arRef = _arOrigin.AddComponent<ArMapArCoreReference>();
            _arRef.origin = origin;
            _arRef.cameraManager = camManager;
            _arRef.markerId = markerId;
            _arRef.markerSizeM = markerSizeM;
            _arRef.outdoor = _outdoor;
            // The room from ARCore's own feature points, in our tracker's map frame (once the two worlds are fitted).
            var clouds = _arOrigin.AddComponent<ARPointCloudManager>();
            var roomGo = new GameObject("Room from ARCore points");
            var room = roomGo.AddComponent<ArMapNativeRoom>();
            room.roomParent = _world;
            _arRoom = roomGo.AddComponent<ArMapArCoreRoom>();
            _arRoom.pointClouds = clouds;
            _arRoom.sessionSpace = _arOrigin.transform;
            var arRef = _arRef;
            _arRoom.MapFromSession = () => arRef.FitKnown ? arRef.MapFromWorld : (RigidPose?)null;
            // What a game uses on ARCore phones: ARCore's tracking + the AR Map marker, no tracker of ours. A green cube
            // on the marker from it (the white one is from our tracker's fit to ARCore).
            _arMarkerRoot = new GameObject("map frame (ARCore + marker)").AddComponent<ArMapContentRoot>();
            _arMarkerRoot.transform.SetParent(origin.TrackablesParent != null ? origin.TrackablesParent : _arOrigin.transform, false);
            var green = GameObject.CreatePrimitive(PrimitiveType.Cube);
            Destroy(green.GetComponent<Collider>());
            green.transform.SetParent(_arMarkerRoot.transform, false);
            green.transform.localScale = new Vector3(0.06f, 0.06f, 0.06f);
            green.transform.localPosition = new Vector3(0, 0.03f, 0);
            green.GetComponent<Renderer>().material.color = new Color(0.2f, 0.85f, 0.3f);
            _arMarker = _arOrigin.AddComponent<ArMapArCoreMarkerSession>();
            _arMarker.origin = origin;
            _arMarker.cameraManager = camManager;
            _arMarker.markerId = markerId;
            _arMarker.markerSizeM = markerSizeM;
            _arMarker.contentRoot = _arMarkerRoot;
            _arOrigin.SetActive(true);
            _view.gameObject.SetActive(false);
            _world.gameObject.SetActive(false);  // shown once the two worlds are fitted
            _arMode = true;
            _arStarting = false;
            _arMessage = null;
        }

        /// <summary>Moves the AR camera to ARCore's pose (Input System TrackedPoseDriver, as AR Foundation's XR Origin).</summary>
        public static void AddTrackedPoseDriver(GameObject camGo)
        {
            var pos = new UnityEngine.InputSystem.InputAction("ARCore camera position", UnityEngine.InputSystem.InputActionType.Value, expectedControlType: "Vector3");
            pos.AddBinding("<XRHMD>/centerEyePosition");
            pos.AddBinding("<HandheldARInputDevice>/devicePosition");
            var rot = new UnityEngine.InputSystem.InputAction("ARCore camera rotation", UnityEngine.InputSystem.InputActionType.Value, expectedControlType: "Quaternion");
            rot.AddBinding("<XRHMD>/centerEyeRotation");
            rot.AddBinding("<HandheldARInputDevice>/deviceRotation");
            var tpd = camGo.AddComponent<UnityEngine.InputSystem.XR.TrackedPoseDriver>();
            tpd.trackingType = UnityEngine.InputSystem.XR.TrackedPoseDriver.TrackingType.RotationAndPosition;
            tpd.updateType = UnityEngine.InputSystem.XR.TrackedPoseDriver.UpdateType.UpdateAndBeforeRender;
            tpd.ignoreTrackingState = true;
            tpd.positionInput = new UnityEngine.InputSystem.InputActionProperty(pos);
            tpd.rotationInput = new UnityEngine.InputSystem.InputActionProperty(rot);
            pos.Enable();
            rot.Enable();
        }

        private void UpdateArCore()
        {
            var s = new StringBuilder();
            s.Append("ARCore: ").Append(ArState(ARSession.state));
            if (_arRef.UnavailableReason != null) { _status = s.Append("\nнаш трекер недоступен: ").Append(_arRef.UnavailableReason).ToString(); return; }
            var src = _arRef.Source;
            if (src == null) { _status = s.Append("\nждём кадр ARCore…").ToString(); return; }
            if (_arRef.ReferenceKnown)
            {
                var cp = _arRef.origin.Camera.transform.localPosition;
                s.AppendFormat("\nARCore камера: {0:F2} {1:F2} {2:F2} м", cp.x, cp.y, cp.z);
            }
            if (_arMarker != null)
                s.AppendFormat("\nметка через ARCore: {0}, поворот кадра {1}°{2}, поиск {3:F1} мс", _arMarkerRoot.ContentVisible ? "карта есть (зелёный кубик)" : _arMarker.MarkerSeen ? "видна" : "не видна",
                    _arMarker.Roll.RollDeg, _arMarker.Roll.Locked ? (_arMarker.Roll.Corrected ? " (исправлен по метке)" : " (проверен по метке)") : "", _arMarker.LastDetectMs);
            if (_arRef.ReferenceFrozen) s.Append("\nВНИМАНИЕ: положение от ARCore не меняется, сравнения не будет");
            var r = _arRef.Last;
            if (_capturing)
            {
                var cs = new StringBuilder();
                UpdateCapture(r, cs);
                s.Append('\n').Append(cs.ToString().TrimEnd('\n'));
            }
            if (_priorMode && !r.HasPose && r.State == NativeTrackState.Initializing)
                s.Append("\n>> Ищу себя по сохранённой карте: медленно осмотрите места, которые снимали");
            s.Append("\nнаш трекер: ").Append(State(r.State)).Append(", ").Append(Source(r.Source));
            s.AppendFormat("\nкадр {0}×{1}, {2:F1} мс, {3:F0} кадр/с", _arRef.ImageWidth, _arRef.ImageHeight, _arRef.LastStepMs, _fps);
            var c = _arRef;
            if (c.FitKnown)
            {
                s.AppendFormat("\nрасхождение с ARCore: сейчас {0:F1} см, в среднем {1:F1} см", c.FitLastErrorM * 100, c.FitRmsM * 100);
                s.AppendFormat("\nмасштаб нашего трекера: {0:F3} (1 = точно), кадров для сравнения {1}", c.FitScale, c.FitPairs);
                // Draw the map frame (marker, cube, grid) where our tracker puts it in ARCore's world.
                var worldFromMap = EngineFrames.ToUnity(Inverse(c.MapFromWorld));
                _world.SetPositionAndRotation(UnityConvert.ToVector3(worldFromMap.T), UnityConvert.ToQuaternion(worldFromMap.Q));
                _world.gameObject.SetActive(true);
            }
            else s.AppendFormat("\nпройдитесь немного: сравнение начнётся после ~5 см движения ({0} кадров)", c.FitPairs);
            if (c.DroppedFrames > 0) s.AppendFormat("\nпропущено кадров (трекер не успевал): {0}", c.DroppedFrames);
            var arRoom = _arRoom != null ? _arRoom.Room.Summary : null;
            if (arRoom != null)
            {
                s.AppendFormat("\nкомната по точкам ARCore: стен {0}, предметов {1}, точек {2}", arRoom.Walls.Count, arRoom.Obstacles.Count, arRoom.PointsUsed);
                if (arRoom.SpansM.Count > 0) s.Append(", между стенами ").Append(string.Join(" × ", arRoom.SpansM.ConvertAll(x => x.ToString("F2")))).Append(" м");
            }
            else if (_arRoom != null) s.AppendFormat("\nточек ARCore для комнаты: {0}", _arRoom.Points.Count);
            if (_outdoor) s.Append('\n').Append(StreetLine(_arRef.GeoLog));
            if (_arRef.Recording) s.AppendFormat("\nзапись: {0} кадров, {1:F0} МБ{2}", src.Recorder.Frames, src.Recorder.Bytes / 1048576.0, src.Recorder.Full ? " (место кончилось)" : "");
            else if (_arRef.RecordingPath != null) s.Append("\nзапись сохранена: ").Append(_arRef.RecordingPath);
            if (_captureMessage != null) s.Append('\n').Append(_captureMessage);
            if (_share.Status != null) s.Append('\n').Append(_share.Status);
            _status = s.ToString();
        }

        private static RigidPose Inverse(RigidPose p)
        {
            var qi = new Q4(-p.Q.X, -p.Q.Y, -p.Q.Z, p.Q.W);
            var t = qi.Rotate(p.T);
            return new RigidPose(new V3(-t.X, -t.Y, -t.Z), qi);
        }

        private static string ArState(ARSessionState s) => s switch
        {
            ARSessionState.SessionTracking => "следит",
            ARSessionState.SessionInitializing => "запускается (поводите телефоном)",
            ARSessionState.NeedsInstall => "нужно установить «Сервисы Google Play для AR»",
            ARSessionState.Installing => "устанавливается",
            ARSessionState.Ready => "готов",
            ARSessionState.CheckingAvailability => "проверка",
            _ => "недоступен",
        };

        private void Update()
        {
            UpdateGame();
            if ((_recCheckT -= Time.unscaledDeltaTime) <= 0) { _recCheckT = 1f; _hasRecordings = RecordingShare.Recordings().Count > 0; }
            _frames++;
            _fpsT += Time.unscaledDeltaTime;
            if (_fpsT >= 1f) { _fps = _frames / _fpsT; _frames = 0; _fpsT = 0; }
            if (_arMode) { UpdateArCore(); return; }
            if (_arMessage != null) { _status = _arMessage; if (_arStarting) return; }
            if (_cam == null) return;
            if (!_cam.Available && _cam.UnavailableReason != null) { _status = "Трекер недоступен: " + _cam.UnavailableReason; return; }
            var src = _cam.Source;
            if (src == null) { _status = _cam.Texture == null ? "Нет камеры" : "Ждём кадр камеры…"; return; }
            var r = _cam.Last;
            var s = new StringBuilder();
            if (_capturing) UpdateCapture(r, s);
            if (_priorMode && !r.HasPose && r.State == NativeTrackState.Initializing)
                s.Append(">> Ищу себя по сохранённой карте: медленно осмотрите места, которые снимали\n");
            else switch (_advisor.Step(r, Time.realtimeSinceStartupAsDouble))
            {
                case TrackingAdvice.FindMarker: s.Append(_outdoor ? ">> Положите метку на землю и наведите на неё камеру\n" : ">> Наведите камеру на метку\n"); break;
                case TrackingAdvice.MoveSideways: s.Append(">> Медленно сдвиньте телефон на 20–30 см в сторону, не теряя метку из кадра\n"); break;
                case TrackingAdvice.ReturnToMarker: s.Append(">> Потеряно: вернитесь к метке\n"); break;
            }
            s.Append(State(r.State)).Append(", ").Append(Source(r.Source));
            if (r.HasPose) s.AppendFormat(" — {0:F2} {1:F2} {2:F2} м", r.MapFromCamera.T.X, r.MapFromCamera.T.Y, r.MapFromCamera.T.Z);
            s.AppendFormat("\nточек в кадре {0}, {1:F0} кадр/с, трекер {2:F0} мс на кадр", r.Inliers, _fps, _cam.LastWorkMs);
            if (_cam.DroppedFrames > 0) s.AppendFormat(", пропущено кадров {0}", _cam.DroppedFrames);
            if (_cam.Texture != null) s.AppendFormat(", камера {0}×{1}", _cam.Texture.width, _cam.Texture.height);
            var room = _room != null ? _room.Summary : null;
            if (room != null)
            {
                s.AppendFormat("\nкомната: стен {0}, предметов {1}, точек {2}", room.Walls.Count, room.Obstacles.Count, room.PointsUsed);
                if (room.SpansM.Count > 0) s.Append(", между стенами ").Append(string.Join(" × ", room.SpansM.ConvertAll(x => x.ToString("F2")))).Append(" м");
                if (room.HasGrid) s.AppendFormat(", пол свободен {0:P0}", room.Free);
            }
            if (_outdoor) s.Append('\n').Append(StreetLine(_cam.GeoLog));
            if (_cam.Recording) s.AppendFormat("\nзапись: {0} кадров, {1:F0} МБ{2}", src.Recorder.Frames, src.Recorder.Bytes / 1048576.0, src.Recorder.Full ? " (место кончилось)" : "");
            else if (_cam.RecordingPath != null) s.Append("\nзапись сохранена: ").Append(_cam.RecordingPath);
            if (_arMessage != null) s.Append('\n').Append(_arMessage);
            if (_captureMessage != null) s.Append('\n').Append(_captureMessage);
            if (_share.Status != null) s.Append('\n').Append(_share.Status);
            _status = s.ToString();
        }

        // ---- Room capture («Съёмка комнаты») -------------------------------------------------------------------------

        private static string MapsDir => Path.Combine(Application.persistentDataPath, "maps");

        /// <summary>Saved map drafts on the phone, newest first.</summary>
        private static List<string> SavedMaps()
        {
            var files = Directory.Exists(MapsDir) ? new List<string>(Directory.GetFiles(MapsDir, "armap-map-*.json")) : new List<string>();
            files.Sort((a, b) => File.GetLastWriteTimeUtc(b).CompareTo(File.GetLastWriteTimeUtc(a)));
            return files;
        }

        /// <summary>The tracker in use: ours on the plain camera, or ours on ARCore's images («Сравнить с ARCore»).</summary>
        private NativeTrackingSource ActiveSource => _arMode ? _arRef?.Source : _cam?.Source;
        private object ActiveGate => _arMode ? _arRef.SourceGate : _cam.SourceGate;

        private void ExportMap()
        {
            lock (ActiveGate) ActiveSource.Tracker.MapExport(_exportBuf);
            _capture.SetMap(_exportBuf);
        }

        private void UpdateCapture(NativeTrackerResult r, StringBuilder s)
        {
            if (r.TimestampUs != _lastObservedUs)
            {
                _lastObservedUs = r.TimestampUs;
                _capture.Observe(r.TimestampUs / 1000.0, r);
            }
            if ((_mapExportT -= Time.unscaledDeltaTime) <= 0)
            {
                _mapExportT = 1f;
                ExportMap();
            }
            var q = _capture.Quality();
            s.AppendFormat("СЪЁМКА КОМНАТЫ: {0:F0} с, обзор {1:P0}, точек {2}, путь {3:F1} м, с позой {4:P0}\n",
                q.DurationS, q.Coverage, q.KeptPoints, q.PathM, q.PosedFraction);
            if (q.Hint.HasValue)
            {
                var h = q.Hint.Value;
                s.Append(h.Kind switch
                {
                    ScanHintKind.TurnLeft => $">> Повернитесь налево на {System.Math.Abs(h.TurnDeg):F0}°",
                    ScanHintKind.TurnRight => $">> Повернитесь направо на {System.Math.Abs(h.TurnDeg):F0}°",
                    ScanHintKind.StepBack => ">> Отойдите на шаг назад",
                    ScanHintKind.StepCloser => ">> Подойдите на шаг ближе",
                    ScanHintKind.KeepLooking => ">> Медленно ведите телефон вдоль этой стены",
                    _ => ">> Комната осмотрена со всех сторон",
                }).Append('\n');
            }
            if (q.Ready) s.Append("Можно сохранять карту\n");
            else
            {
                var need = new List<string>();
                if ((q.Issues & RoomCaptureIssue.NoMarker) != 0) need.Add("начните у метки");
                if ((q.Issues & RoomCaptureIssue.ShortPath) != 0) need.Add("пройдите по комнате");
                if ((q.Issues & RoomCaptureIssue.LowCoverage) != 0) need.Add("осмотрите все стены");
                if ((q.Issues & RoomCaptureIssue.FewPoints) != 0) need.Add("мало точек");
                if ((q.Issues & RoomCaptureIssue.OftenLost) != 0) need.Add("часто терялось, двигайтесь медленнее");
                s.Append("Ещё: ").Append(string.Join(", ", need)).Append('\n');
            }
        }

        private void StartCapture()
        {
            if (_arMode) ResetArCore();
            else _cam.ResetTracking();
            _advisor.Reset();
            _capture.Clear();
            _lastObservedUs = long.MinValue;
            _mapExportT = 0;
            _priorMode = false;
            _capturing = true;
            _captureMessage = null;
        }

        private void SaveCapture()
        {
            ExportMap();
            try
            {
                // Only map points with descriptors: no camera images leave the tracker.
                string stamp = System.DateTime.Now.ToString("yyyyMMdd-HHmmss");
                string json = _capture.DraftJson("phone-test", "room-" + stamp, "frame-" + stamp);
                Directory.CreateDirectory(MapsDir);
                string path = Path.Combine(MapsDir, "armap-map-" + stamp + ".json");
                File.WriteAllText(path, json);
                _captureMessage = $"Карта сохранена на телефоне ({json.Length / 1024} КБ, без фото): {Path.GetFileName(path)}";
                if (_arMode && _arRef.FitKnown)
                    _captureMessage += $"\nво время съёмки расхождение с ARCore в среднем {_arRef.FitRmsM * 100:F1} см, масштаб {_arRef.FitScale:F3}";
                _capturing = false;
            }
            catch (System.Exception e) { _captureMessage = "Не удалось сохранить карту: " + e.Message; }
        }

        private void FindInSavedMap()
        {
            var maps = SavedMaps();
            if (maps.Count == 0) { _captureMessage = "Сохранённых карт нет"; return; }
            try
            {
                var prior = MapDraft.PriorFromJson(File.ReadAllText(maps[0]));
                int n;
                lock (ActiveGate)
                {
                    n = ActiveSource.LoadPriorMap(prior);
                    // The map frame changes: compare with ARCore afresh (shows how well the saved map was found).
                    if (_arMode) _arRef.Comparison.Clear();
                }
                if (_arMode) _world.gameObject.SetActive(false);  // the fit snapshot refreshes with the next frame
                _advisor.Reset();
                _capturing = false;
                _priorMode = true;
                _captureMessage = $"Загружена карта {Path.GetFileName(maps[0])} ({n} точек). Метка не нужна.";
            }
            catch (System.Exception e) { _captureMessage = "Не удалось загрузить карту: " + e.Message; }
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

        // ---- Street walk («Улица») ---------------------------------------------------------------------------------

        /// <summary>Switches the outdoor mode: a new tracker (the mode is set when it is made), GPS and compass on.</summary>
        private void SetOutdoor(bool on)
        {
            _outdoor = on;
            _capturing = false;
            _priorMode = false;
            _advisor.Reset();
            if (on) StartCoroutine(StartLocation());
            StartTracking(_gyro);
        }

        private IEnumerator StartLocation()
        {
#if UNITY_ANDROID && !UNITY_EDITOR
            if (!UnityEngine.Android.Permission.HasUserAuthorizedPermission(UnityEngine.Android.Permission.FineLocation))
            {
                if (_locationAsked) yield break;  // asked once; the user said no
                _locationAsked = true;
                UnityEngine.Android.Permission.RequestUserPermission(UnityEngine.Android.Permission.FineLocation);
                for (int i = 0; i < 60 && !UnityEngine.Android.Permission.HasUserAuthorizedPermission(UnityEngine.Android.Permission.FineLocation); i++)
                    yield return new WaitForSeconds(0.5f);
            }
#endif
            DeviceGeoLog.StartDeviceSensors();
            yield break;
        }

        private static string StreetLine(DeviceGeoLog log)
        {
            var s = new StringBuilder("УЛИЦА: ").Append(DeviceGeoLog.Describe());
            if (log != null) s.AppendFormat(", записано точек GPS {0}, компаса {1}", log.Writer.Fixes, log.Writer.CompassReadings);
            else s.Append("\n>> Метка на земле. Начните у неё, сдвиньтесь на 20–30 см вбок, потом «Запись» и идите по улице (до 7 минут), в конце вернитесь к метке");
            return s.ToString();
        }

        private void ResetArCore()
        {
            _arRef.ResetTracking();
            if (_arRoom != null) _arRoom.Clear();
            _world.gameObject.SetActive(false);
        }

        // ---- Room arrangement («Расставить предметы») ----------------------------------------------------------------

        /// <summary>A sample of what a player owns: width, height, depth (m), where it goes, free space in front, colour.</summary>
        private static readonly (string Id, string Name, float W, float H, float D, RoomArrange.Kind Kind, float Clear, Color Color)[] DecorItems =
        {
            ("wardrobe", "шкаф", 1.0f, 1.9f, 0.55f, RoomArrange.Kind.Wall, 0.6f, new Color(0.57f, 0.4f, 0.24f)),
            ("shelf", "полка", 0.8f, 1.6f, 0.3f, RoomArrange.Kind.Wall, 0f, new Color(0.7f, 0.55f, 0.35f)),
            ("armchair", "кресло", 0.8f, 0.85f, 0.8f, RoomArrange.Kind.Floor, 0f, new Color(0.23f, 0.51f, 0.96f)),
            ("plant", "растение", 0.4f, 1.1f, 0.4f, RoomArrange.Kind.Corner, 0f, new Color(0.13f, 0.77f, 0.37f)),
            ("lamp", "торшер", 0.35f, 1.5f, 0.35f, RoomArrange.Kind.Corner, 0f, new Color(0.98f, 0.8f, 0.08f)),
            ("petbed", "лежанка", 0.7f, 0.25f, 0.55f, RoomArrange.Kind.Floor, 0f, new Color(0.66f, 0.33f, 0.97f)),
        };

        private RoomGeometry CurrentRoom() =>
            _arMode ? (_arRoom != null && _arRoom.Room != null ? _arRoom.Room.Room : null) : (_room != null ? _room.Room : null);

        private void ClearDecor()
        {
            foreach (var go in _decor) if (go != null) Destroy(go);
            _decor.Clear();
            _arranged = null;
            _decorText = "";
        }

        private void ArrangeDecor()
        {
            ClearDecor();
            var g = CurrentRoom();
            if (g == null || g.Grid == null) { _decorText = "Расстановка: комнаты ещё нет, походите с камерой по комнате"; return; }
            var items = new List<RoomArrange.Item>();
            foreach (var d in DecorItems)
                items.Add(new RoomArrange.Item { Id = d.Id, Width = d.W, Height = d.H, Depth = d.D, Kind = d.Kind, FrontClearM = d.Clear });
            // Keep the way from the marker to where the phone is now free (map frame, Unity axes).
            var cam = Camera.main != null ? Camera.main : _view;
            var me = _world.InverseTransformPoint(cam.transform.position);
            var r = ArMapRoomObjects.Arrange(g, items, null, new[] { Vector3.zero, new Vector3(me.x, 0, me.z) });
            _decor.AddRange(ArMapRoomObjects.PlaceArranged(_world, r, MakeDecor));
            _arranged = r;
            if (_game != null) _game.SetRoom(g, GameSolids());
            string Name(string id) { foreach (var d in DecorItems) if (d.Id == id) return d.Name; return id; }
            var s = new StringBuilder("Расставлено: ");
            s.Append(r.Placed.Count == 0 ? "ничего" : string.Join(", ", r.Placed.ConvertAll(p => Name(p.Id))));
            if (r.Skipped.Count > 0)
            {
                s.Append("; не поместилось: ");
                s.Append(string.Join(", ", r.Skipped.ConvertAll(q => Name(q.Id) + (q.Reason == RoomArrange.SkipReason.Walkway ? " (перекрыло бы проход)" : " (нет места)"))));
            }
            s.AppendFormat("; пола для прохода {0:F1} из {1:F1} м²", r.WalkableAfterM2, r.WalkableBeforeM2);
            _decorText = s.ToString();
        }

        /// <summary>A coloured box for an item: pivot at the bottom centre, front = +Z (a darker strip marks the front).</summary>
        private static GameObject MakeDecor(string id)
        {
            foreach (var d in DecorItems)
            {
                if (d.Id != id) continue;
                var root = new GameObject("decor-" + id);
                var box = GameObject.CreatePrimitive(PrimitiveType.Cube);
                box.transform.SetParent(root.transform, false);
                box.transform.localScale = new Vector3(d.W, d.H, d.D);
                box.transform.localPosition = new Vector3(0, d.H / 2, 0);
                Paint(box, d.Color);
                var front = GameObject.CreatePrimitive(PrimitiveType.Cube);
                front.transform.SetParent(root.transform, false);
                front.transform.localScale = new Vector3(d.W * 0.9f, 0.04f, 0.01f);
                front.transform.localPosition = new Vector3(0, d.H * 0.8f, d.D / 2 + 0.005f);
                Paint(front, Color.white);
                return root;
            }
            return null;
        }

        /// <summary>Room capture row: start / save, and find yourself in the last saved map.</summary>
        private void CaptureButtons(float u, float y, float bh)
        {
            if (ActiveSource == null) return;
            float y3 = y - 3 * (bh + u), hw = (Screen.width - 3 * u) / 2;
            if (!_capturing && GUI.Button(new Rect(u, y3, hw, bh), "Съёмка комнаты", _button)) StartCapture();
            if (_capturing && GUI.Button(new Rect(u, y3, hw, bh), "Сохранить карту", _button)) SaveCapture();
            if (NativeTracker.SupportsPriorMap && GUI.Button(new Rect(2 * u + hw, y3, hw, bh), "Найти себя по карте", _button)) FindInSavedMap();
            float y4 = y - 4 * (bh + u);
            if (GUI.Button(new Rect(u, y4, hw, bh), _decor.Count > 0 ? "Расставить заново" : "Расставить предметы", _button)) ArrangeDecor();
            if (GUI.Button(new Rect(2 * u + hw, y4, hw, bh), _game != null ? "Новая игра" : "Игра: светлячки", _button)) StartGame();
            string info = _gameText.Length > 0 ? (_decorText.Length > 0 ? _gameText + "\n" + _decorText : _gameText) : _decorText;
            if (info.Length > 0) GUI.Label(new Rect(u, y4 - u * 7, Screen.width - 2 * u, u * 6.5f), info, _text);
        }

        private void OnGUI()
        {
            float u = Screen.height / 60f;
            // A tap that no button took (no button holds the pointer): the pet runs there.
            if (_game != null && Event.current.type == EventType.MouseUp && GUIUtility.hotControl == 0) GameTap(Event.current.mousePosition);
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
            GUI.Label(new Rect(u, u, Screen.width * 0.6f, u * 16), _status, _text);
            float bw = (Screen.width - 4 * u) / 3, bh = u * 4, y = Screen.height - bh - u;
            if (_arMode)
            {
                bool arRec = _arRef != null && _arRef.Recording;
                if (GUI.Button(new Rect(u, y, bw, bh), arRec ? "Стоп записи" : "Запись", _button) && _arRef != null)
                {
                    if (arRec) _arRef.StopRecording();
                    else _arRef.StartRecording(_outdoor ? StreetRecordingMb : 512);
                }
                if (!arRec && _hasRecordings && !_share.Busy && GUI.Button(new Rect(2 * u + bw, y, bw, bh), "Поделиться записью", _button))
                    StartCoroutine(_share.ExportAndShare());
                if (GUI.Button(new Rect(3 * u + 2 * bw, y, bw, bh), "Сначала", _button) && _arRef != null)
                {
                    ResetArCore();
                    ClearDecor();
                    StopGame();
                    _capturing = false;
                    _priorMode = false;
                }
                CaptureButtons(u, y, bh);
                return;
            }
            bool rec = _cam != null && _cam.Recording;
            if (GUI.Button(new Rect(u, y, bw, bh), rec ? "Стоп записи" : "Запись", _button) && _cam != null)
            {
                if (rec) _cam.StopRecording();
                else _cam.StartRecording(_outdoor ? StreetRecordingMb : 512);
            }
            if (GUI.Button(new Rect(2 * u + bw, y, bw, bh), _gyro ? "Гироскоп: вкл" : "Гироскоп: выкл", _button))
            {
                _gyro = !_gyro;
                StartTracking(_gyro);  // the gyroscope is set up when the tracker is made
            }
            if (GUI.Button(new Rect(3 * u + 2 * bw, y, bw, bh), "Сначала", _button) && _cam != null) { _cam.ResetTracking(); ClearDecor(); StopGame(); _advisor.Reset(); _capturing = false; _priorMode = false; }
            CaptureButtons(u, y, bh);
            float half = (Screen.width - 3 * u) / 2;
            bool arButton = HasArLoader() && !_arStarting;
            if (arButton && GUI.Button(new Rect(u, y - bh - u, half, bh), "Сравнить с ARCore", _button))
                StartCoroutine(StartArCore());
            if (NativeTracker.SupportsOutdoor && !rec && GUI.Button(new Rect(arButton ? 2 * u + half : u, y - bh - u, arButton ? half : Screen.width - 2 * u, bh),
                    _outdoor ? "Улица: вкл" : "Улица: выкл", _button))
                SetOutdoor(!_outdoor);
            if (!rec && _hasRecordings && !_share.Busy && GUI.Button(new Rect(u, y - 2 * (bh + u), Screen.width - 2 * u, bh), "Поделиться записью (Telegram, Диск…)", _button))
                StartCoroutine(_share.ExportAndShare());
        }
    }
}
