using System.Collections.Generic;
using ArMap.Sdk;
using ArMap.Sdk.Unity;
using UnityEngine;

namespace ArMapSample
{
    /// <summary>
    /// «Игра: светлячки» in the phone test app: <see cref="FireflyGame"/> in the room the tracker has found so far.
    /// Tap the floor on the screen: the pet runs there on a path around real furniture, walls and the arranged items
    /// (room-nav). Fireflies hover clear of real furniture (colliders); one behind a real wall or sofa is hidden (a
    /// line from the camera to it hits the room's box colliders). The robot vacuum chases the pet when it sees it.
    /// The room keeps growing while you play: the game takes each new room build.
    /// </summary>
    public sealed partial class PhoneTest
    {
        private FireflyGame _game;
        private RoomGeometry _gameRoom;
        private int _gameSeed = 1;
        private RoomArrange.Result _arranged;
        private GameObject _gameRootGo, _petGo, _robotGo, _robotLed;
        private readonly List<GameObject> _flyGos = new List<GameObject>();
        private readonly List<GameObject> _gameColliders = new List<GameObject>();
        private string _gameText = "";
        private string _gameMsg;
        private float _gameMsgUntil;

        /// <summary>Map frame (x, y, z) → Unity axes under the map frame transform.</summary>
        private static Vector3 MapToLocal(V3 p) => new Vector3((float)p.X, (float)p.Y, (float)-p.Z);

        private Camera GameCamera() => Camera.main != null ? Camera.main : _view;

        /// <summary>Arranged items as solids for the game (their footprints come in Unity axes: z flipped back).</summary>
        private List<FireflyGame.Solid> GameSolids()
        {
            var l = new List<FireflyGame.Solid>();
            if (_arranged == null) return l;
            foreach (var p in _arranged.Placed)
            {
                double h = 1;
                foreach (var d in DecorItems) if (d.Id == p.Id) h = d.H;
                var fp = new (double X, double Z)[p.Footprint.Length];
                for (int i = 0; i < fp.Length; i++) fp[i] = (p.Footprint[i].X, -p.Footprint[i].Z);
                l.Add(new FireflyGame.Solid { Footprint = fp, Height = h });
            }
            return l;
        }

        private void StartGame()
        {
            StopGame();
            var g = CurrentRoom();
            if (g == null || g.Grid == null) { _gameText = "Игра: комнаты ещё нет, походите с камерой по комнате"; return; }
            var me = _world.InverseTransformPoint(GameCamera().transform.position);
            _game = new FireflyGame(g, GameSolids(), new FireflyGame.Options { Seed = _gameSeed++, StartX = me.x, StartZ = -me.z });
            _gameRoom = g;
            _gameRootGo = new GameObject("firefly game");
            _gameRootGo.transform.SetParent(_world, false);
            BuildGameColliders(g);
            _petGo = MakePet();
            _robotGo = _game.HasRobot ? MakeRobot() : null;
            foreach (var f in _game.Fireflies())
            {
                var fly = GameObject.CreatePrimitive(PrimitiveType.Sphere);
                fly.name = "firefly-" + f.Id;
                fly.transform.SetParent(_gameRootGo.transform, false);
                fly.transform.localScale = Vector3.one * 0.07f;
                Paint(fly, new Color(0.85f, 1f, 0.35f));
                _flyGos.Add(fly);
            }
            Say("Нажмите на пол на экране: питомец побежит туда", 4);
        }

        private void StopGame()
        {
            _game = null;
            _gameRoom = null;
            if (_gameRootGo != null) Destroy(_gameRootGo);
            _gameRootGo = _petGo = _robotGo = _robotLed = null;
            _flyGos.Clear();
            foreach (var c in _gameColliders) if (c != null) Destroy(c);
            _gameColliders.Clear();
            _gameText = "";
        }

        /// <summary>The room's box colliders, only for hiding what is behind real walls and furniture.</summary>
        private void BuildGameColliders(RoomGeometry g)
        {
            foreach (var c in _gameColliders) if (c != null) Destroy(c);
            _gameColliders.Clear();
            _gameColliders.AddRange(ArMapRoomObjects.BuildColliders(_world, g));
        }

        private GameObject MakePet()
        {
            var root = new GameObject("pet");
            root.transform.SetParent(_gameRootGo.transform, false);
            var body = GameObject.CreatePrimitive(PrimitiveType.Sphere);
            body.transform.SetParent(root.transform, false);
            body.transform.localScale = new Vector3(0.22f, 0.2f, 0.28f);
            body.transform.localPosition = new Vector3(0, 0.11f, 0);
            Paint(body, new Color(0.98f, 0.45f, 0.09f));
            var head = GameObject.CreatePrimitive(PrimitiveType.Sphere);
            head.transform.SetParent(root.transform, false);
            head.transform.localScale = Vector3.one * 0.15f;
            head.transform.localPosition = new Vector3(0, 0.2f, 0.13f);
            Paint(head, new Color(0.98f, 0.45f, 0.09f));
            for (int s = -1; s <= 1; s += 2)
            {
                var ear = GameObject.CreatePrimitive(PrimitiveType.Cube);
                ear.transform.SetParent(root.transform, false);
                ear.transform.localScale = new Vector3(0.04f, 0.06f, 0.02f);
                ear.transform.localPosition = new Vector3(0.045f * s, 0.285f, 0.13f);
                ear.transform.localRotation = Quaternion.Euler(0, 0, -20 * s);
                Paint(ear, new Color(0.9f, 0.35f, 0.05f));
            }
            return root;
        }

        private GameObject MakeRobot()
        {
            var root = GameObject.CreatePrimitive(PrimitiveType.Cylinder);
            root.name = "robot vacuum";
            root.transform.SetParent(_gameRootGo.transform, false);
            root.transform.localScale = new Vector3(0.34f, 0.04f, 0.34f);
            Paint(root, new Color(0.22f, 0.25f, 0.3f));
            _robotLed = GameObject.CreatePrimitive(PrimitiveType.Sphere);
            _robotLed.transform.SetParent(root.transform, false);
            _robotLed.transform.localScale = new Vector3(0.15f, 1.2f, 0.15f);
            _robotLed.transform.localPosition = new Vector3(0, 1f, 0.25f);
            Paint(_robotLed, Color.green);
            return root;
        }

        private void Say(string msg, float seconds)
        {
            _gameMsg = msg;
            _gameMsgUntil = Time.unscaledTime + seconds;
        }

        /// <summary>Hidden when a line from the camera to it hits a real wall or piece of furniture.</summary>
        private bool Hidden(Vector3 world) => Physics.Linecast(GameCamera().transform.position, world, Physics.AllLayers, QueryTriggerInteraction.Ignore);

        private static void Show(GameObject go, bool visible)
        {
            foreach (var r in go.GetComponentsInChildren<Renderer>()) r.enabled = visible;
        }

        private void UpdateGame()
        {
            if (_game == null) return;
            // The room grew (a new build): new paths and colliders, the game goes on.
            var g = CurrentRoom();
            if (g != null && g.Grid != null && !ReferenceEquals(g, _gameRoom))
            {
                _gameRoom = g;
                _game.SetRoom(g, GameSolids());
                BuildGameColliders(g);
            }
            foreach (var e in _game.Step(Time.deltaTime))
            {
                if (e == FireflyGame.EventType.Caught) Say("Пойман!", 1.5f);
                else if (e == FireflyGame.EventType.Fled) Say("Светлячок испугался и улетел", 1.5f);
                else if (e == FireflyGame.EventType.Bump) Say("Робот-пылесос толкнул питомца, минус жизнь", 2f);
            }
            var flies = _game.Fireflies();
            for (int i = 0; i < flies.Count && i < _flyGos.Count; i++)
            {
                var go = _flyGos[i];
                if (flies[i].Caught) { go.SetActive(false); continue; }
                go.transform.localPosition = MapToLocal(flies[i].Position);
                go.transform.localScale = Vector3.one * (0.06f + 0.015f * Mathf.Sin(Time.time * 6 + i));
                Show(go, !Hidden(go.transform.position));
            }
            _petGo.transform.localPosition = MapToLocal(_game.PetPosition);
            // Heading in the map frame is atan2(dx, dz); in Unity axes z is flipped.
            _petGo.transform.localRotation = Quaternion.Euler(0, 180f - (float)_game.PetHeading * Mathf.Rad2Deg, 0);
            Show(_petGo, !Hidden(_petGo.transform.TransformPoint(0, 0.15f, 0)) && (_game.StunnedS <= 0 || Mathf.Sin(Time.time * 20) > 0));
            if (_robotGo != null)
            {
                _robotGo.transform.localPosition = MapToLocal(_game.RobotPosition) + new Vector3(0, 0.04f, 0);
                _robotLed.GetComponent<Renderer>().material.color = _game.RobotChasing ? Color.red : Color.green;
                Show(_robotGo, !Hidden(_robotGo.transform.position + Vector3.up * 0.05f));
            }
            string head = _game.State == FireflyGame.Status.Won ? $"Победа! Все {_game.Total} светлячков пойманы" :
                _game.State == FireflyGame.Status.Lost ? $"Игра окончена ({(_game.Lives <= 0 ? "робот забрал все жизни" : "время вышло")}): поймано {_game.Score} из {_game.Total}" :
                $"Светлячки: {_game.Score} из {_game.Total} · жизни {Mathf.Max(0, _game.Lives)} · осталось {_game.TimeLeftS:F0} с" + (_game.RobotChasing ? " · робот гонится!" : "");
            _gameText = head + (_gameMsg != null && Time.unscaledTime < _gameMsgUntil ? "\n" + _gameMsg : "");
        }

        /// <summary>A tap on the screen (GUI coordinates): the ray through it down to the floor (map y = 0), the pet runs there.</summary>
        private void GameTap(Vector2 guiPos)
        {
            if (_game == null || _game.State != FireflyGame.Status.Playing || !_world.gameObject.activeInHierarchy) return;
            var ray = GameCamera().ScreenPointToRay(new Vector3(guiPos.x, Screen.height - guiPos.y, 0));
            var floor = new Plane(_world.up, _world.position);
            if (!floor.Raycast(ray, out float t)) return;
            var local = _world.InverseTransformPoint(ray.GetPoint(t));
            if (!_game.GoTo(local.x, -local.z)) Say("Туда не пройти", 1.2f);
        }
    }
}
