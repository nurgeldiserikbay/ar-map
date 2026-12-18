using System;
using System.Collections.Generic;
using ArMap.Sdk;

namespace ArMapSample
{
    /// <summary>
    /// «Светлячки», a small demo game on the AR Map room features, engine-free (port of
    /// prototypes/visual-tracking/src/room-game.ts, same rules and the same random numbers for a seed).
    ///
    /// The pet walks on the real floor (<see cref="RoomNavGrid"/> paths around real furniture, walls and the items
    /// placed by <see cref="RoomArrange"/>) and catches fireflies that hover in the room, never inside real furniture
    /// (<see cref="RoomShapes.Colliders"/>). A shy firefly flies off once when the pet comes close. A robot vacuum
    /// wanders the free floor and chases the pet when it sees it; a bump costs a life. Catch them all in time.
    ///
    /// Map frame (right-handed, +Y up), metres, floor (x, z). Draws nothing: <see cref="PhoneTest"/> shows the state
    /// (Unity axes = map axes with z flipped). Deterministic for a seed.
    /// </summary>
    public sealed class FireflyGame
    {
        public sealed class Options
        {
            public int Seed = 1;
            public int Fireflies = 8;
            public double DurationS = 90;
            public int Lives = 3;
            public double StartX, StartZ;
            public double PetSpeed = 1.2, RobotSpeed = 0.5, RobotChaseSpeed = 0.8, RobotSightM = 2.5;
            public double CatchM = 0.4, BumpM = 0.35;
            public bool NoRobot;
        }

        /// <summary>An extra solid thing on the floor (e.g. an arranged item): footprint corners (x, z) and height, m.</summary>
        public sealed class Solid
        {
            public (double X, double Z)[] Footprint;
            public double Height;
        }

        public enum Status { Playing, Won, Lost }
        public enum EventType { Caught, Fled, Bump, Won, LostTime, LostLives }

        public sealed class Firefly
        {
            public int Id;
            public V3 Position;
            public bool Caught, Shy, NearFurniture;
        }

        private sealed class Walker
        {
            public double X, Z, Heading;
            public List<(double X, double Z)> Path = new List<(double X, double Z)>();
            public bool Chasing;
            public double ReplanS, RestS;
        }

        private sealed class Fly
        {
            public int Id;
            public double X, Z, Y, Phase;
            public bool Caught, Shy, Near;
            public bool Flying;
            public V3 From, To;
            public double T, Len;
        }

        public readonly Options Opt;
        private RoomNavGrid _nav;
        private List<RoomBox> _boxes = new List<RoomBox>();
        private double _floorY;
        private byte[] _reach;
        private uint _rng;
        private readonly Walker _pet;
        private Walker _robot;
        private List<Fly> _flies = new List<Fly>();
        private double _t, _stunned;
        private readonly List<EventType> _events = new List<EventType>();

        public Status State { get; private set; } = Status.Playing;
        public int Lives { get; private set; }
        public int Score { get { int n = 0; foreach (var f in _flies) if (f.Caught) n++; return n; } }
        public int Total => _flies.Count;
        public double TimeLeftS => Math.Max(0, Opt.DurationS - _t);
        public V3 PetPosition => new V3(_pet.X, _floorY, _pet.Z);
        public double PetHeading => _pet.Heading;
        public double StunnedS => _stunned;
        public IReadOnlyList<(double X, double Z)> PetPath => _pet.Path;
        public bool HasRobot => _robot != null;
        public V3 RobotPosition => _robot == null ? default : new V3(_robot.X, _floorY, _robot.Z);
        public bool RobotChasing => _robot != null && _robot.Chasing;

        public FireflyGame(RoomGeometry g, IReadOnlyList<Solid> solids = null, Options o = null)
        {
            Opt = o ?? new Options();
            _rng = (uint)Opt.Seed;
            Lives = Opt.Lives;
            _pet = new Walker { X = Opt.StartX, Z = Opt.StartZ };
            SetRoom(g, solids);
            Spawn();
        }

        public List<Firefly> Fireflies()
        {
            var l = new List<Firefly>(_flies.Count);
            foreach (var f in _flies) l.Add(new Firefly { Id = f.Id, Position = FlyPos(f), Caught = f.Caught, Shy = f.Shy, NearFurniture = f.Near });
            return l;
        }

        /// <summary>The room with extra solids: their cells become obstacles, their boxes join the obstacles.</summary>
        public static RoomGeometry WithSolids(RoomGeometry g, IReadOnlyList<Solid> solids)
        {
            if (solids == null || solids.Count == 0) return g;
            var r = new RoomGeometry { FloorY = g.FloorY, CeilingY = g.CeilingY, FloorPoints = g.FloorPoints, CeilingPoints = g.CeilingPoints, PointsUsed = g.PointsUsed, PointsTotal = g.PointsTotal };
            r.Walls.AddRange(g.Walls);
            r.Obstacles.AddRange(g.Obstacles);
            double fy = g.FloorY ?? 0;
            if (g.Grid != null)
            {
                var gr = g.Grid;
                var cells = (byte[])gr.Cells.Clone();
                foreach (var s in solids)
                    for (int j = 0; j < gr.Rows; j++)
                        for (int i = 0; i < gr.Cols; i++)
                            if (InPoly(gr.X0 + (i + 0.5) * gr.CellM, gr.Z0 + (j + 0.5) * gr.CellM, s.Footprint)) cells[j * gr.Cols + i] = RoomGeometry.Obstacle;
                r.Grid = new RoomGeometry.FloorGrid { CellM = gr.CellM, X0 = gr.X0, Z0 = gr.Z0, Cols = gr.Cols, Rows = gr.Rows, Cells = cells };
            }
            foreach (var s in solids)
            {
                double x0 = double.MaxValue, x1 = double.MinValue, z0 = double.MaxValue, z1 = double.MinValue;
                foreach (var p in s.Footprint) { x0 = Math.Min(x0, p.X); x1 = Math.Max(x1, p.X); z0 = Math.Min(z0, p.Z); z1 = Math.Max(z1, p.Z); }
                r.Obstacles.Add(new RoomGeometry.Box { Min = new V3(x0, fy, z0), Max = new V3(x1, fy + s.Height, z1) });
            }
            return r;
        }

        /// <summary>The room changed (the map grew, items were rearranged): new paths; fireflies stay unless now unreachable.</summary>
        public void SetRoom(RoomGeometry g, IReadOnlyList<Solid> solids = null)
        {
            var room = WithSolids(g, solids);
            _floorY = room.FloorY ?? 0;
            _nav = RoomNavGrid.Build(room, new RoomNavGrid.Options { AgentRadiusM = 0.15 });
            _boxes = RoomShapes.Colliders(room).FindAll(b => b.Kind == RoomBoxKind.Obstacle);
            _reach = _nav != null ? Reachable(_nav, _pet.X, _pet.Z) : null;
            foreach (var w in new[] { _pet, _robot })
            {
                if (w == null || _nav == null || _nav.CanStand(w.X, w.Z)) continue;
                var p = _nav.FindPath(w.X, w.Z, w.X, w.Z, 1);
                if (p != null) { w.X = p.Points[0].X; w.Z = p.Points[0].Z; }
                w.Path.Clear();
            }
            if (_pet.Path.Count > 0) { var end = _pet.Path[_pet.Path.Count - 1]; GoTo(end.X, end.Z); }
            var cells = ReachableCells();
            foreach (var f in _flies)
            {
                if (f.Caught || cells.Count == 0 || CanReach(f.X, f.Z)) continue;
                var best = cells[0];
                foreach (var c in cells) if (Hyp(c.X - f.X, c.Z - f.Z) < Hyp(best.X - f.X, best.Z - f.Z)) best = c;
                f.X = best.X; f.Z = best.Z;
                f.Y = HoverY(f.X, f.Z);
                f.Near = NearFurniture(f.X, f.Z);
                f.Flying = false;
            }
        }

        /// <summary>Sends the pet to map (x, z). False when there is no way there.</summary>
        public bool GoTo(double x, double z)
        {
            if (_nav == null || State != Status.Playing) return false;
            var p = _nav.FindPath(_pet.X, _pet.Z, x, z, 0.6);
            if (p == null) return false;
            _pet.Path = p.Points.GetRange(1, p.Points.Count - 1);
            return true;
        }

        /// <summary>Advances the game by dt seconds; returns what happened.</summary>
        public IReadOnlyList<EventType> Step(double dt)
        {
            _events.Clear();
            if (State != Status.Playing || dt <= 0) return _events;
            dt = Math.Min(dt, 0.1);
            _t += dt;
            _stunned = Math.Max(0, _stunned - dt);
            if (_stunned <= 0) Walk(_pet, Opt.PetSpeed * dt);
            StepFlies(dt);
            StepRobot(dt);
            int left = _flies.Count - Score;
            if (left == 0) Finish(Status.Won, EventType.Won);
            else if (Lives <= 0) Finish(Status.Lost, EventType.LostLives);
            else if (_t >= Opt.DurationS) Finish(Status.Lost, EventType.LostTime);
            return _events;
        }

        // ------------------------------------------------------------ internals

        private void Finish(Status s, EventType e) { State = s; _events.Add(e); }

        private static double Hyp(double a, double b) => Math.Sqrt(a * a + b * b);

        /// <summary>mulberry32, as the TypeScript game.</summary>
        private double Rand()
        {
            unchecked
            {
                _rng += 0x6d2b79f5;
                uint t = _rng;
                t = (t ^ (t >> 15)) * (t | 1);
                t ^= t + (t ^ (t >> 7)) * (t | 61);
                return (t ^ (t >> 14)) / 4294967296.0;
            }
        }

        private static bool InPoly(double x, double z, (double X, double Z)[] poly)
        {
            bool inside = false;
            for (int i = 0, j = poly.Length - 1; i < poly.Length; j = i++)
            {
                var (xi, zi) = poly[i];
                var (xj, zj) = poly[j];
                if ((zi > z) != (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
            }
            return inside;
        }

        private static byte[] Reachable(RoomNavGrid n, double x, double z)
        {
            var o = new byte[n.Cols * n.Rows];
            var p = n.FindPath(x, z, x, z, 1);
            if (p == null) return o;
            int i0 = (int)Math.Floor((p.Points[0].X - n.X0) / n.CellM), j0 = (int)Math.Floor((p.Points[0].Z - n.Z0) / n.CellM);
            var q = new Stack<int>();
            q.Push(j0 * n.Cols + i0);
            o[j0 * n.Cols + i0] = 1;
            var d = new (int, int)[] { (1, 0), (-1, 0), (0, 1), (0, -1) };
            while (q.Count > 0)
            {
                int k = q.Pop(), i = k % n.Cols, j = k / n.Cols;
                foreach (var (di, dj) in d)
                {
                    int ni = i + di, nj = j + dj;
                    if (ni < 0 || nj < 0 || ni >= n.Cols || nj >= n.Rows) continue;
                    int nk = nj * n.Cols + ni;
                    if (o[nk] != 0 || !(n.Cost[nk] > 0)) continue;
                    o[nk] = 1;
                    q.Push(nk);
                }
            }
            return o;
        }

        private List<(double X, double Z)> ReachableCells()
        {
            var o = new List<(double X, double Z)>();
            var n = _nav;
            if (n == null || _reach == null) return o;
            foreach (bool seenOnly in new[] { true, false })
            {
                for (int k = 0; k < _reach.Length; k++)
                    if (_reach[k] != 0 && (!seenOnly || n.Cost[k] == 1f)) o.Add((n.X0 + (k % n.Cols + 0.5) * n.CellM, n.Z0 + (k / n.Cols + 0.5) * n.CellM));
                if (o.Count >= 40) break;
                o.Clear();
            }
            return o;
        }

        private bool CanReach(double x, double z)
        {
            var n = _nav;
            if (n == null || _reach == null) return false;
            int R = (int)Math.Ceiling(Opt.CatchM / n.CellM);
            int ci = (int)Math.Floor((x - n.X0) / n.CellM), cj = (int)Math.Floor((z - n.Z0) / n.CellM);
            for (int dj = -R; dj <= R; dj++)
                for (int di = -R; di <= R; di++)
                {
                    int i = ci + di, j = cj + dj;
                    if (i < 0 || j < 0 || i >= n.Cols || j >= n.Rows || _reach[j * n.Cols + i] == 0) continue;
                    if (Hyp(n.X0 + (i + 0.5) * n.CellM - x, n.Z0 + (j + 0.5) * n.CellM - z) < Opt.CatchM * 0.9) return true;
                }
            return false;
        }

        private bool NearFurniture(double x, double z)
        {
            foreach (var b in _boxes)
                if (Math.Abs(x - b.Center.X) < b.HalfExtents.X + 0.5 && Math.Abs(z - b.Center.Z) < b.HalfExtents.Z + 0.5) return true;
            return false;
        }

        private double HoverY(double x, double z)
        {
            double y = _floorY + 0.3 + 0.6 * Rand();
            foreach (var b in _boxes)
                if (RoomShapes.Inside(b, new V3(x, y, z)) || RoomShapes.Inside(b, new V3(x, y - 0.12, z))) y = b.Center.Y + b.HalfExtents.Y + 0.15;
            return y;
        }

        private void Spawn()
        {
            var cells = ReachableCells();
            double sx = Opt.StartX, sz = Opt.StartZ;
            var away = cells.FindAll(c => Hyp(c.X - sx, c.Z - sz) > 1.2);
            var pool = away.Count >= Opt.Fireflies ? away : cells;
            var near = pool.FindAll(c => NearFurniture(c.X, c.Z));
            var picked = new List<(double X, double Z)>();
            for (int k = 0; k < Opt.Fireflies; k++)
            {
                var from = k % 2 == 0 && near.Count > 0 ? near : pool;
                for (int tries = 0; tries < 60; tries++)
                {
                    if (from.Count == 0) break;
                    var c = from[(int)Math.Floor(Rand() * from.Count)];
                    double minGap = tries < 40 ? 0.8 : 0.3;
                    if (picked.Exists(p => Hyp(p.X - c.X, p.Z - c.Z) < minGap)) continue;
                    picked.Add(c);
                    break;
                }
            }
            _flies = new List<Fly>();
            for (int id = 0; id < picked.Count; id++)
            {
                var c = picked[id];
                double y = HoverY(c.X, c.Z);
                double phase = Rand() * Math.PI * 2;
                _flies.Add(new Fly { Id = id, X = c.X, Z = c.Z, Y = y, Phase = phase, Shy = id % 3 == 1, Near = NearFurniture(c.X, c.Z) });
            }
            if (Opt.NoRobot || cells.Count == 0) return;
            var far = cells[0];
            foreach (var c in cells) if (Hyp(c.X - sx, c.Z - sz) > Hyp(far.X - sx, far.Z - sz)) far = c;
            if (Hyp(far.X - sx, far.Z - sz) < 1.5) return;
            _robot = new Walker { X = far.X, Z = far.Z, RestS = 1 };
        }

        private V3 FlyPos(Fly f)
        {
            if (f.Flying)
            {
                double arc = Math.Sin(Math.PI * f.T) * 0.4;
                return new V3(f.From.X + (f.To.X - f.From.X) * f.T, f.From.Y + (f.To.Y - f.From.Y) * f.T + arc, f.From.Z + (f.To.Z - f.From.Z) * f.T);
            }
            double w = _t * 1.7 + f.Phase;
            return new V3(f.X + 0.08 * Math.Cos(w), f.Y + 0.05 * Math.Sin(2 * w), f.Z + 0.08 * Math.Sin(w));
        }

        private void StepFlies(double dt)
        {
            foreach (var f in _flies)
            {
                if (f.Caught) continue;
                if (f.Flying)
                {
                    f.T = Math.Min(1, f.T + 1.5 * dt / Math.Max(0.3, f.Len));
                    if (f.T >= 1) f.Flying = false;
                    continue;
                }
                double d = Hyp(f.X - _pet.X, f.Z - _pet.Z);
                if (d < Opt.CatchM && _stunned <= 0)
                {
                    f.Caught = true;
                    _events.Add(EventType.Caught);
                }
                else if (f.Shy && d < 1.0)
                {
                    var cells = ReachableCells().FindAll(c =>
                    {
                        double dp = Hyp(c.X - _pet.X, c.Z - _pet.Z);
                        return dp > 1.5 && dp < 3 && Hyp(c.X - f.X, c.Z - f.Z) < 3;
                    });
                    f.Shy = false;
                    if (cells.Count == 0) continue;
                    var c = cells[(int)Math.Floor(Rand() * cells.Count)];
                    var from = FlyPos(f);
                    f.X = c.X; f.Z = c.Z;
                    f.Y = HoverY(c.X, c.Z);
                    f.Near = NearFurniture(c.X, c.Z);
                    f.From = from;
                    f.To = new V3(f.X, f.Y, f.Z);
                    f.T = 0;
                    f.Len = Hyp(f.To.X - from.X, f.To.Z - from.Z);
                    f.Flying = true;
                    _events.Add(EventType.Fled);
                }
            }
        }

        private void StepRobot(double dt)
        {
            var r = _robot;
            var n = _nav;
            if (r == null || n == null) return;
            if (r.RestS > 0) { r.RestS -= dt; return; }
            double d = Hyp(r.X - _pet.X, r.Z - _pet.Z);
            bool sees = d < Opt.RobotSightM && _stunned <= 0 && n.LineWalkable(r.X, r.Z, _pet.X, _pet.Z);
            r.ReplanS -= dt;
            if (sees && r.ReplanS <= 0)
            {
                r.Chasing = true;
                r.ReplanS = 0.5;
                var p = n.FindPath(r.X, r.Z, _pet.X, _pet.Z, 0.6);
                r.Path = p != null ? p.Points.GetRange(1, p.Points.Count - 1) : new List<(double X, double Z)>();
            }
            else if (r.Path.Count == 0)
            {
                r.Chasing = false;
                var cells = ReachableCells();
                RoomNavGrid.Path p = null;
                if (cells.Count > 0)
                {
                    var c = cells[(int)Math.Floor(Rand() * cells.Count)];
                    p = n.FindPath(r.X, r.Z, c.X, c.Z, 0.6);
                }
                r.Path = p != null ? p.Points.GetRange(1, p.Points.Count - 1) : new List<(double X, double Z)>();
                if (r.Path.Count == 0) r.RestS = 1;
            }
            Walk(r, (r.Chasing ? Opt.RobotChaseSpeed : Opt.RobotSpeed) * dt);
            if (_stunned <= 0 && Hyp(r.X - _pet.X, r.Z - _pet.Z) < Opt.BumpM)
            {
                Lives--;
                _stunned = 1.5;
                _pet.Path.Clear();
                r.Chasing = false;
                r.Path.Clear();
                r.RestS = 2.5;
                _events.Add(EventType.Bump);
            }
        }

        private static void Walk(Walker w, double dist)
        {
            while (dist > 1e-9 && w.Path.Count > 0)
            {
                var (tx, tz) = w.Path[0];
                double dx = tx - w.X, dz = tz - w.Z, len = Hyp(dx, dz);
                if (len > 1e-6) w.Heading = Math.Atan2(dx, dz);
                if (len <= dist) { w.X = tx; w.Z = tz; w.Path.RemoveAt(0); dist -= len; }
                else { w.X += dx / len * dist; w.Z += dz / len * dist; dist = 0; }
            }
        }
    }
}
