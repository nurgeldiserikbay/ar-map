using System;
using System.Collections.Generic;
using ArMap.Sdk;
using ArMapSample;
using NUnit.Framework;

namespace ArMap.Sdk.Tests
{
    /// <summary>The sample app's demo game «Светлячки» (examples/unity-sample FireflyGame.cs), as test/room-game.test.ts.</summary>
    public class FireflyGameTests
    {
        /// <summary>Room x −3..3, z −4..2 (cells 0.1 m), all floor seen; a sofa x −1..1, z −2.2..−1.8, 0.45 m high; walls around.</summary>
        private static RoomGeometry Room()
        {
            const double cellM = 0.1;
            int cols = 60, rows = 60;
            var cells = new byte[cols * rows];
            for (int j = 0; j < rows; j++)
                for (int i = 0; i < cols; i++)
                {
                    double x = -3 + (i + 0.5) * cellM, z = -4 + (j + 0.5) * cellM;
                    cells[j * cols + i] = Math.Abs(z + 2) < 0.2 && x > -1 && x < 1 ? RoomGeometry.Obstacle : RoomGeometry.Free;
                }
            var g = new RoomGeometry { FloorY = 0, Grid = new RoomGeometry.FloorGrid { CellM = cellM, X0 = -3, Z0 = -4, Cols = cols, Rows = rows, Cells = cells } };
            void Wall(double nx, double nz, double d, double fx, double fz, double tx, double tz) =>
                g.Walls.Add(new RoomGeometry.Wall { NormalX = nx, NormalZ = nz, D = d, FromX = fx, FromZ = fz, ToX = tx, ToZ = tz, YMin = 0, YMax = 2.5, Points = 50 });
            Wall(-1, 0, -3, 3, -4, 3, 2);
            Wall(1, 0, -3, -3, -4, -3, 2);
            Wall(0, 1, -4, -3, -4, 3, -4);
            Wall(0, -1, -2, -3, 2, 3, 2);
            g.Obstacles.Add(new RoomGeometry.Box { Min = new V3(-1, 0, -2.2), Max = new V3(1, 0.45, -1.8), Points = 40 });
            return g;
        }

        private static double Flat(V3 a, V3 b) => Math.Sqrt((a.X - b.X) * (a.X - b.X) + (a.Z - b.Z) * (a.Z - b.Z));

        [Test]
        public void FirefliesOnReachableFloorNeverInsideFurniture()
        {
            var game = new FireflyGame(Room(), null, new FireflyGame.Options { Seed = 3 });
            var flies = game.Fireflies();
            Assert.That(flies.Count, Is.EqualTo(8));
            var nav = RoomNavGrid.Build(Room());
            var boxes = RoomShapes.Colliders(Room()).FindAll(b => b.Kind == RoomBoxKind.Obstacle);
            foreach (var f in flies)
            {
                bool near = false;
                foreach (var (dx, dz) in new[] { (0.0, 0.0), (0.1, 0.0), (-0.1, 0.0), (0.0, 0.1), (0.0, -0.1) }) near |= nav.CanStand(f.Position.X + dx, f.Position.Z + dz);
                Assert.That(near, Is.True);
                Assert.That(boxes.Exists(b => RoomShapes.Inside(b, f.Position)), Is.False);
            }
            Assert.That(flies.FindAll(f => f.NearFurniture).Count, Is.GreaterThanOrEqualTo(3));
            Assert.That(game.HasRobot, Is.True);
        }

        [Test]
        public void SimplePlayerCatchesEveryFireflyWithoutTheRobot()
        {
            var game = new FireflyGame(Room(), null, new FireflyGame.Options { Seed = 5, NoRobot = true });
            var events = new List<FireflyGame.EventType>();
            double t = 0;
            while (game.State == FireflyGame.Status.Playing && t < 200)
            {
                if (game.PetPath.Count == 0)
                {
                    FireflyGame.Firefly best = null;
                    foreach (var f in game.Fireflies())
                        if (!f.Caught && (best == null || Flat(f.Position, game.PetPosition) < Flat(best.Position, game.PetPosition))) best = f;
                    if (best != null) game.GoTo(best.Position.X, best.Position.Z);
                }
                events.AddRange(game.Step(0.05));
                t += 0.05;
            }
            Assert.That(game.State, Is.EqualTo(FireflyGame.Status.Won));
            Assert.That(events.FindAll(e => e == FireflyGame.EventType.Caught).Count, Is.EqualTo(8));
            Assert.That(events, Does.Contain(FireflyGame.EventType.Fled));
            Assert.That(t, Is.LessThan(90));
        }

        [Test]
        public void RobotChasesAStillPetAndTakesItsLives()
        {
            var game = new FireflyGame(Room(), null, new FireflyGame.Options { Seed = 2, RobotSightM = 20, DurationS = 300 });
            int bumps = 0;
            for (double t = 0; t < 120 && game.State == FireflyGame.Status.Playing; t += 0.05)
                foreach (var e in game.Step(0.05)) if (e == FireflyGame.EventType.Bump) bumps++;
            Assert.That(bumps, Is.EqualTo(3));
            Assert.That(game.State, Is.EqualTo(FireflyGame.Status.Lost));
        }

        [Test]
        public void ArrangedItemsAreSolid()
        {
            var game = new FireflyGame(Room(), null, new FireflyGame.Options { Seed = 4, NoRobot = true });
            var f = game.Fireflies()[0].Position;
            var solid = new FireflyGame.Solid { Footprint = new[] { (f.X - 0.5, f.Z - 0.3), (f.X + 0.5, f.Z - 0.3), (f.X + 0.5, f.Z + 0.3), (f.X - 0.5, f.Z + 0.3) }, Height = 1.9 };
            var solids = new[] { solid };
            Assert.That(RoomNavGrid.Build(FireflyGame.WithSolids(Room(), solids)).CanStand(f.X, f.Z), Is.False);
            game.SetRoom(Room(), solids);
            var moved = game.Fireflies()[0].Position;
            Assert.That(Flat(moved, f), Is.GreaterThan(0.25));
            Assert.That(game.GoTo(moved.X, moved.Z), Is.True);
        }
    }
}
