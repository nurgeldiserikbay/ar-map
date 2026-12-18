using System.Collections.Generic;
using System.Linq;
using ArMap.Sdk;
using ArMap.Sdk.Unity;
using NUnit.Framework;
using UnityEngine;

namespace ArMap.Sdk.Tests.Editor
{
    /// <summary>Room colliders and occluder as real Unity objects; checked with Unity's own physics queries.</summary>
    public class RoomObjectsTests
    {
        // Room x ±3, z −4..3 in ar-map (right-handed); a sofa at x 1..2, z −2..−1, 0.8 m high.
        private const string Json = "{\"version\":\"room-geometry-v0\",\"floor\":{\"y\":0},\"ceiling\":null," +
            "\"walls\":[{\"normal\":[-1,0],\"d\":-3,\"from\":[3,-4],\"to\":[3,3]},{\"normal\":[0,1],\"d\":-4,\"from\":[-3,-4],\"to\":[3,-4]}]," +
            "\"obstacles\":[{\"min\":[1,0,-2],\"max\":[2,0.8,-1]}]," +
            "\"grid\":{\"cellM\":0.5,\"x0\":-3,\"z0\":-4,\"cols\":2,\"rows\":2,\"cells\":[1,1,1,2]}}";

        private GameObject _root;

        [SetUp] public void Make() => _root = new GameObject("room");
        [TearDown] public void Clean() => Object.DestroyImmediate(_root);

        private static bool Solid(List<GameObject> objs, Vector3 p) =>
            objs.Any(o => { var c = o.GetComponent<BoxCollider>(); Physics.SyncTransforms(); return (c.ClosestPoint(p) - p).sqrMagnitude < 1e-8f; });

        [Test]
        public void CollidersStandWhereTheRealRoomIsInUnityAxes()
        {
            var g = RoomGeometry.FromJson(Json);
            var objs = ArMapRoomObjects.BuildColliders(_root.transform, g);
            Assert.That(objs.Count, Is.EqualTo(4)); // floor, 2 walls, sofa
            Assert.That(objs.All(o => o.transform.parent == _root.transform));
            // ar-map z → Unity −z.
            Assert.That(Solid(objs, new Vector3(1.5f, 0.4f, 1.5f)), Is.True, "sofa");
            Assert.That(Solid(objs, new Vector3(1.5f, 0.4f, -1.5f)), Is.False, "mirror of the sofa is empty");
            Assert.That(Solid(objs, new Vector3(3.05f, 1f, 0f)), Is.True, "behind the right wall");
            Assert.That(Solid(objs, new Vector3(2.95f, 1f, 0f)), Is.False, "in front of it");
            Assert.That(Solid(objs, new Vector3(0f, 1f, 4.05f)), Is.True, "behind the back wall (ar-map z = −4)");
            Assert.That(Solid(objs, new Vector3(0f, -0.05f, 0f)), Is.True, "floor slab");
            Assert.That(Solid(objs, new Vector3(0f, 0.05f, 0f)), Is.False, "just above the floor");
        }

        [Test]
        public void CollidersMoveWithTheirParent()
        {
            var objs = ArMapRoomObjects.BuildColliders(_root.transform, RoomGeometry.FromJson(Json));
            _root.transform.position = new Vector3(10, 0, 0);
            Assert.That(Solid(objs, new Vector3(11.5f, 0.4f, 1.5f)), Is.True);
        }

        [Test]
        public void OccluderMeshCoversWallsAndFurniture()
        {
            var mesh = ArMapRoomObjects.BuildOccluderMesh(RoomGeometry.FromJson(Json));
            try
            {
                Assert.That(mesh.triangles.Length, Is.EqualTo(3 * (2 * 2 + 1 * 10))); // 2 wall quads, 1 box (5 quads)
                var b = mesh.bounds;
                Assert.That(b.max.x, Is.EqualTo(3.06f).Within(1e-4f), "right wall pushed back 6 cm");
                Assert.That(b.max.z, Is.EqualTo(4.06f).Within(1e-4f), "back wall at Unity z = +4, pushed back");
                Assert.That(b.max.y, Is.EqualTo(2.5f).Within(1e-4f), "default wall top without a ceiling");
            }
            finally { Object.DestroyImmediate(mesh); }
        }

        [Test]
        public void FloorSpotTakesUnityPositions()
        {
            var g = RoomGeometry.FromJson(Json);
            // Grid cells: ar-map x −3..−2, z −4..−3 (Unity z 3..4); the furniture cell is x −2.5..−2, z −3.5..−3.
            Assert.That(ArMapRoomObjects.FloorSpotAt(g, new Vector3(0f, 0f, 0f), 0.2f), Is.EqualTo(FloorSpot.Unknown));
            Assert.That(ArMapRoomObjects.FloorSpotAt(g, new Vector3(-2.3f, 0f, 3.3f), 0.1f), Is.EqualTo(FloorSpot.Blocked));
            Assert.That(ArMapRoomObjects.FloorSpotAt(g, new Vector3(-2.75f, 0f, 3.25f), 0.1f), Is.EqualTo(FloorSpot.Free));
        }

        [Test]
        public void PathGoesAroundTheSofaInUnityAxes()
        {
            // 4 x 4 m floor, all seen free, with the sofa cells blocked (ar-map x 1..2, z −2..−1 → Unity z 1..2).
            var cells = new System.Text.StringBuilder();
            for (int j = 0; j < 16; j++)
                for (int i = 0; i < 16; i++)
                {
                    double x = -2 + (i + 0.5) * 0.25, z = -2 + (j + 0.5) * 0.25;
                    if (cells.Length > 0) cells.Append(',');
                    cells.Append(x > 0 && x < 1 && z > -1.5 && z < 0.5 ? 2 : 1);
                }
            var json = "{\"version\":\"room-geometry-v0\",\"floor\":{\"y\":0},\"ceiling\":null,\"walls\":[],\"obstacles\":[]," +
                "\"grid\":{\"cellM\":0.25,\"x0\":-2,\"z0\":-2,\"cols\":16,\"rows\":16,\"cells\":[" + cells + "]}}";
            var nav = RoomNavGrid.Build(RoomGeometry.FromJson(json));
            var from = new Vector3(0.5f, 0f, -1.5f); // ar-map z 1.5: in front of the sofa
            var to = new Vector3(0.5f, 0f, 1.75f);   // ar-map z −1.75: behind it
            Assert.That(ArMapRoomObjects.CanStand(nav, from), Is.True);
            Assert.That(ArMapRoomObjects.CanStand(nav, new Vector3(0.5f, 0f, 0.5f)), Is.False, "on the sofa");
            var path = ArMapRoomObjects.FindPath(nav, from, to, 0.02f);
            Assert.That(path, Is.Not.Null);
            Assert.That(path.Count, Is.GreaterThanOrEqualTo(3), "a detour, not a straight line");
            Assert.That(path.All(p => p.y == 0.02f));
            Assert.That(Vector3.Distance(path[path.Count - 1], new Vector3(0.625f, 0.02f, 1.875f)), Is.LessThan(0.05f), "ends at the nearest walkable cell to the goal (snapped off the sofa's margin)");
            for (int i = 1; i < path.Count; i++)
                for (int s = 0; s <= 20; s++)
                    Assert.That(ArMapRoomObjects.CanStand(nav, Vector3.Lerp(path[i - 1], path[i], s / 20f)), Is.True, "every step on walkable floor");
        }
        [Test]
        public void ArrangedItemsStandInTheRoomInUnityAxes()
        {
            // Room x −2..2, z −2.5..2.5 (ar-map), four walls, 0.1 m cells, all floor seen.
            var cells = new System.Text.StringBuilder();
            for (int j = 0; j < 54; j++)
                for (int i = 0; i < 44; i++)
                {
                    double x = -2.2 + (i + 0.5) * 0.1, z = -2.7 + (j + 0.5) * 0.1;
                    if (cells.Length > 0) cells.Append(',');
                    cells.Append(System.Math.Abs(x) > 2 || System.Math.Abs(z) > 2.5 ? 3 : 1);
                }
            var json = "{\"version\":\"room-geometry-v0\",\"floor\":{\"y\":0},\"ceiling\":null,\"walls\":[" +
                "{\"normal\":[1,0],\"d\":-2,\"from\":[-2,-2.5],\"to\":[-2,2.5]},{\"normal\":[-1,0],\"d\":-2,\"from\":[2,-2.5],\"to\":[2,2.5]}," +
                "{\"normal\":[0,1],\"d\":-2.5,\"from\":[-2,-2.5],\"to\":[2,-2.5]},{\"normal\":[0,-1],\"d\":-2.5,\"from\":[-2,2.5],\"to\":[2,2.5]}],\"obstacles\":[]," +
                "\"grid\":{\"cellM\":0.1,\"x0\":-2.2,\"z0\":-2.7,\"cols\":44,\"rows\":54,\"cells\":[" + cells + "]}}";
            var g = RoomGeometry.FromJson(json);
            var items = new List<RoomArrange.Item>
            {
                new RoomArrange.Item { Id = "wardrobe", Width = 1.2, Height = 2, Depth = 0.6, Kind = RoomArrange.Kind.Wall },
                new RoomArrange.Item { Id = "table", Width = 0.8, Height = 0.75, Depth = 0.8, Kind = RoomArrange.Kind.Center },
            };
            var options = new RoomArrange.Options { Hints = new List<RoomArrange.Hint> { new RoomArrange.Hint { Id = "wardrobe", Wall = 3 } } };
            var r = ArMapRoomObjects.Arrange(g, items, options, new[] { new Vector3(0, 0, 2.2f), new Vector3(0, 0, -2.2f) });
            Assert.That(r.Skipped, Is.Empty);
            var objs = ArMapRoomObjects.PlaceArranged(_root.transform, r, id => id == "table" ? null : new GameObject(id));
            Assert.That(objs.Count, Is.EqualTo(1), "null from make() leaves the item out");
            var w = objs[0].transform;
            Assert.That(w.parent, Is.EqualTo(_root.transform));
            // Wall 3 is ar-map z = 2.5 → Unity z = −2.5: the wardrobe's back is there, its front (+Z) faces into the room.
            Assert.That(w.localPosition.z, Is.EqualTo(-2.5f + 0.02f + 0.3f).Within(1e-4f));
            Assert.That(Vector3.Dot(w.forward, Vector3.forward), Is.EqualTo(1f).Within(1e-4f));
        }
    }
}
