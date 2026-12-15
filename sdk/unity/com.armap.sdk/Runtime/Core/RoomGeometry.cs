using System;
using System.Collections.Generic;
using System.Globalization;

namespace ArMap.Sdk
{
    /// <summary>
    /// Room geometry (room-geometry-v0, a draft format, not a contract) as built by the ar-map tracker
    /// from its map: floor and ceiling heights, walls, furniture boxes and a free-floor grid, all in the
    /// ar-map map frame (right-handed, +Y up). Engine-free port of prototypes/visual-tracking
    /// room-geometry.ts / room-colliders.ts / room-occluder.ts, checked against sdk/vectors/room-geometry-v0.json.
    /// </summary>
    public sealed class RoomGeometry
    {
        public const string Version = "room-geometry-v0";
        public const byte Unknown = 0, Free = 1, Obstacle = 2, Outside = 3;

        public sealed class Wall
        {
            /// <summary>Unit horizontal normal (x, z), into the room.</summary>
            public double NormalX, NormalZ;
            /// <summary>Plane: normal · (x, z) = D.</summary>
            public double D;
            /// <summary>Ends of the seen part on the floor, map (x, z).</summary>
            public double FromX, FromZ, ToX, ToZ;
            /// <summary>Heights seen, m (map y); points on it and their RMS distance to the plane, m (0 when parsed from JSON without them).</summary>
            public double YMin, YMax, RmsM;
            public int Points;
        }

        public sealed class Box
        {
            public V3 Min, Max;
            public int Points;
        }

        public sealed class FloorGrid
        {
            public double CellM, X0, Z0;
            public int Cols, Rows;
            /// <summary>Row-major (row = z): Unknown, Free, Obstacle, Outside.</summary>
            public byte[] Cells;
        }

        public double? FloorY;
        public double? CeilingY;
        /// <summary>Map points on the floor / ceiling plane and map points used / given (0 when parsed from JSON without them).</summary>
        public int FloorPoints, CeilingPoints, PointsUsed, PointsTotal;
        public readonly List<Wall> Walls = new List<Wall>();
        public readonly List<Box> Obstacles = new List<Box>();
        public FloorGrid Grid;

        /// <summary>Parse the JSON form (grid.cells as a number array). Throws SdkException(InvalidArgument) on bad input.</summary>
        public static RoomGeometry FromJson(string json)
        {
            try
            {
                var o = Obj(StrictJson.Parse(json));
                if (!(o.TryGetValue("version", out var v) && v as string == Version)) throw Bad("version");
                var g = new RoomGeometry();
                if (o.TryGetValue("floor", out var f) && f != null) g.FloorY = Num(Obj(f), "y");
                if (o.TryGetValue("ceiling", out var c) && c != null) g.CeilingY = Num(Obj(c), "y");
                foreach (var wv in Arr(o, "walls"))
                {
                    var w = Obj(wv);
                    var n = Pair(w, "normal");
                    var a = Pair(w, "from");
                    var b = Pair(w, "to");
                    g.Walls.Add(new Wall { NormalX = n[0], NormalZ = n[1], D = Num(w, "d"), FromX = a[0], FromZ = a[1], ToX = b[0], ToZ = b[1] });
                }
                foreach (var bv in Arr(o, "obstacles"))
                {
                    var b = Obj(bv);
                    g.Obstacles.Add(new Box { Min = Vec(b, "min"), Max = Vec(b, "max") });
                }
                if (o.TryGetValue("grid", out var gv) && gv != null)
                {
                    var gr = Obj(gv);
                    int cols = Int(gr, "cols"), rows = Int(gr, "rows");
                    var cells = Arr(gr, "cells");
                    if (cols <= 0 || rows <= 0 || cells.Count != cols * rows) throw Bad("grid size");
                    var bytes = new byte[cells.Count];
                    for (int i = 0; i < bytes.Length; i++)
                    {
                        double x = cells[i] is double d ? d : -1;
                        if (x != 0 && x != 1 && x != 2 && x != 3) throw Bad("grid cell");
                        bytes[i] = (byte)x;
                    }
                    double cell = Num(gr, "cellM");
                    if (!(cell > 0)) throw Bad("cellM");
                    g.Grid = new FloorGrid { CellM = cell, X0 = Num(gr, "x0"), Z0 = Num(gr, "z0"), Cols = cols, Rows = rows, Cells = bytes };
                }
                return g;
            }
            catch (StrictJson.JsonException e) { throw Bad(e.Message); }
            catch (InvalidCastException) { throw Bad("type"); }
            catch (KeyNotFoundException) { throw Bad("missing field"); }
        }

        private static SdkException Bad(string what) => new SdkException(SdkErrorCode.InvalidArgument, "room geometry: " + what, false);
        private static Dictionary<string, object> Obj(object v) => (Dictionary<string, object>)v;
        private static List<object> Arr(Dictionary<string, object> o, string k) => (List<object>)o[k];
        private static double Num(Dictionary<string, object> o, string k)
        {
            var d = (double)o[k];
            if (double.IsNaN(d) || double.IsInfinity(d)) throw Bad(k);
            return d;
        }
        private static int Int(Dictionary<string, object> o, string k)
        {
            var d = Num(o, k);
            if (d != Math.Floor(d) || d > int.MaxValue) throw Bad(k);
            return (int)d;
        }
        private static double[] Nums(Dictionary<string, object> o, string k, int n)
        {
            var a = Arr(o, k);
            if (a.Count != n) throw Bad(k);
            var r = new double[n];
            for (int i = 0; i < n; i++) { r[i] = (double)a[i]; if (double.IsNaN(r[i]) || double.IsInfinity(r[i])) throw Bad(k); }
            return r;
        }
        private static double[] Pair(Dictionary<string, object> o, string k) => Nums(o, k, 2);
        private static V3 Vec(Dictionary<string, object> o, string k) { var a = Nums(o, k, 3); return new V3(a[0], a[1], a[2]); }

        /// <summary>
        /// Is a disc of radiusM around map (x, z) clear for putting something down? Free: all cells under it are
        /// seen free floor (mostly: sparse floor texture leaves gaps); Blocked: it touches furniture or a wall;
        /// Unknown: part of it was never seen. The game decides what to do with Unknown.
        /// </summary>
        public FloorSpot FloorSpotAt(double x, double z, double radiusM)
        {
            var grid = Grid;
            if (grid == null) return FloorSpot.Unknown;
            foreach (var w in Walls) if (w.NormalX * x + w.NormalZ * z - w.D < radiusM) return FloorSpot.Blocked;
            int r = (int)Math.Ceiling(radiusM / grid.CellM);
            int ci = (int)Math.Floor((x - grid.X0) / grid.CellM);
            int cj = (int)Math.Floor((z - grid.Z0) / grid.CellM);
            int unknown = 0, n = 0;
            for (int dj = -r; dj <= r; dj++)
                for (int di = -r; di <= r; di++)
                {
                    double cx = grid.X0 + (ci + di + 0.5) * grid.CellM;
                    double cz = grid.Z0 + (cj + dj + 0.5) * grid.CellM;
                    if (Hypot(cx - x, cz - z) > radiusM + grid.CellM * 0.5) continue;
                    int i = ci + di, j = cj + dj;
                    n++;
                    byte v = i >= 0 && j >= 0 && i < grid.Cols && j < grid.Rows ? grid.Cells[j * grid.Cols + i] : Unknown;
                    if (v == Obstacle || v == Outside) return FloorSpot.Blocked;
                    if (v != Free) unknown++;
                }
            return n > 0 && (double)unknown / n <= 0.5 ? FloorSpot.Free : FloorSpot.Unknown;
        }

        private static double Hypot(double a, double b) => Math.Sqrt(a * a + b * b);

        public override string ToString() => string.Format(CultureInfo.InvariantCulture, "{0}: {1} walls, {2} obstacles", Version, Walls.Count, Obstacles.Count);
    }

    public enum FloorSpot { Free, Blocked, Unknown }

    public enum Handedness
    {
        /// <summary>ar-map map frame (right-handed).</summary>
        Right,
        /// <summary>Left-handed engine frame (Unity, Babylon default): z flipped.</summary>
        Left,
    }

    public enum RoomBoxKind { Floor, Wall, Obstacle, Ceiling }

    /// <summary>A static box collider. Local +x maps to (cos yaw, 0, −sin yaw) in the output frame (as Unity's rotation about +Y).</summary>
    public sealed class RoomBox
    {
        public RoomBoxKind Kind;
        public V3 Center;
        /// <summary>Half sizes along the box's own x (length), y (height), z (depth).</summary>
        public V3 HalfExtents;
        public double YawRad;
        public Q4 Rotation;
    }

    public sealed class RoomColliderOptions
    {
        /// <summary>Wall and floor slab thickness behind the surface, m.</summary>
        public double ThicknessM = 0.2;
        /// <summary>Walls extend this far past their seen ends, m (corners close).</summary>
        public double WallExtendM = 0.15;
        /// <summary>Obstacle boxes grow this much on each side, m.</summary>
        public double ObstacleGrowM = 0.02;
        /// <summary>Wall height above the floor when no ceiling was seen, m.</summary>
        public double WallTopM = 2.5;
        /// <summary>Floor/ceiling slab margin past what was seen, m.</summary>
        public double FloorMarginM = 1;
        public Handedness Handedness = Handedness.Right;
    }

    public sealed class RoomOccluderOptions
    {
        /// <summary>Walls are pushed back this far, m, so a wall seen too close does not cut an object by it.</summary>
        public double WallBackoffM = 0.06;
        /// <summary>Obstacle boxes shrink this much on each side, m.</summary>
        public double ObstacleShrinkM = 0.03;
        /// <summary>Wall height above the floor when no ceiling was seen, m.</summary>
        public double WallTopM = 2.5;
        public Handedness Handedness = Handedness.Right;
    }

    /// <summary>Depth-only occluder mesh: x, y, z per vertex, three indices per triangle. Draw double-sided, colour off, first.</summary>
    public sealed class RoomOccluderMesh
    {
        public float[] Positions;
        public int[] Indices;
        public int Walls, Boxes;
    }

    public static class RoomShapes
    {
        /// <summary>Physics boxes for the real floor, walls, furniture (and ceiling, if seen).</summary>
        public static List<RoomBox> Colliders(RoomGeometry g, RoomColliderOptions o = null)
        {
            o = o ?? new RoomColliderOptions();
            double th = o.ThicknessM, ext = o.WallExtendM, grow = o.ObstacleGrowM, margin = o.FloorMarginM;
            double zs = o.Handedness == Handedness.Left ? -1 : 1;
            double floorY = g.FloorY ?? 0;
            double topY = g.CeilingY ?? floorY + o.WallTopM;
            var outList = new List<RoomBox>();
            void Add(RoomBoxKind kind, V3 c, V3 h, double yaw)
            {
                double y = zs * yaw;
                outList.Add(new RoomBox { Kind = kind, Center = new V3(c.X, c.Y, zs * c.Z), HalfExtents = h, YawRad = y, Rotation = new Q4(0, Math.Sin(y / 2), 0, Math.Cos(y / 2)) });
            }

            double x0 = double.PositiveInfinity, x1 = double.NegativeInfinity, z0 = double.PositiveInfinity, z1 = double.NegativeInfinity;
            void Take(double x, double z) { x0 = Math.Min(x0, x); x1 = Math.Max(x1, x); z0 = Math.Min(z0, z); z1 = Math.Max(z1, z); }
            foreach (var w in g.Walls) { Take(w.FromX, w.FromZ); Take(w.ToX, w.ToZ); }
            foreach (var b in g.Obstacles) { Take(b.Min.X, b.Min.Z); Take(b.Max.X, b.Max.Z); }
            if (g.Grid != null) { Take(g.Grid.X0, g.Grid.Z0); Take(g.Grid.X0 + g.Grid.Cols * g.Grid.CellM, g.Grid.Z0 + g.Grid.Rows * g.Grid.CellM); }
            if (double.IsInfinity(x0)) { x0 = z0 = -2; x1 = z1 = 2; }
            double cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, hx = (x1 - x0) / 2 + margin, hz = (z1 - z0) / 2 + margin;
            if (g.FloorY.HasValue) Add(RoomBoxKind.Floor, new V3(cx, floorY - th / 2, cz), new V3(hx, th / 2, hz), 0);
            if (g.CeilingY.HasValue) Add(RoomBoxKind.Ceiling, new V3(cx, g.CeilingY.Value + th / 2, cz), new V3(hx, th / 2, hz), 0);

            foreach (var w in g.Walls)
            {
                double dx = w.ToX - w.FromX, dz = w.ToZ - w.FromZ;
                double len = Math.Sqrt(dx * dx + dz * dz);
                if (len < 1e-6) continue;
                double mx = (w.FromX + w.ToX) / 2, mz = (w.FromZ + w.ToZ) / 2;
                double off = w.NormalX * mx + w.NormalZ * mz - w.D;
                double px = mx - off * w.NormalX - th / 2 * w.NormalX;
                double pz = mz - off * w.NormalZ - th / 2 * w.NormalZ;
                double yaw = Math.Atan2(-dz / len, dx / len);
                Add(RoomBoxKind.Wall, new V3(px, (floorY + topY) / 2, pz), new V3(len / 2 + ext, (topY - floorY) / 2, th / 2), yaw);
            }

            foreach (var b in g.Obstacles)
            {
                var lo = new V3(b.Min.X - grow, Math.Max(floorY, b.Min.Y - grow), b.Min.Z - grow);
                var hi = new V3(b.Max.X + grow, b.Max.Y + grow, b.Max.Z + grow);
                Add(RoomBoxKind.Obstacle, new V3((lo.X + hi.X) / 2, (lo.Y + hi.Y) / 2, (lo.Z + hi.Z) / 2), new V3((hi.X - lo.X) / 2, (hi.Y - lo.Y) / 2, (hi.Z - lo.Z) / 2), 0);
            }
            return outList;
        }

        /// <summary>Is a point inside a box (same frame as the box)?</summary>
        public static bool Inside(RoomBox b, V3 p)
        {
            double dx = p.X - b.Center.X, dy = p.Y - b.Center.Y, dz = p.Z - b.Center.Z;
            double c = Math.Cos(b.YawRad), s = Math.Sin(b.YawRad);
            double lx = dx * c - dz * s, lz = dx * s + dz * c;
            return Math.Abs(lx) <= b.HalfExtents.X && Math.Abs(dy) <= b.HalfExtents.Y && Math.Abs(lz) <= b.HalfExtents.Z;
        }

        /// <summary>One invisible mesh of the real walls and furniture for depth-only occlusion.</summary>
        public static RoomOccluderMesh Occluder(RoomGeometry g, RoomOccluderOptions o = null)
        {
            o = o ?? new RoomOccluderOptions();
            double zs = o.Handedness == Handedness.Left ? -1 : 1;
            var pos = new List<float>();
            var idx = new List<int>();
            double floor = g.FloorY ?? 0;
            double top = g.CeilingY ?? floor + o.WallTopM;
            int V(double x, double y, double z) { pos.Add((float)x); pos.Add((float)y); pos.Add((float)(zs * z)); return pos.Count / 3 - 1; }
            void Quad(int a, int b, int c, int d) { idx.Add(a); idx.Add(b); idx.Add(c); idx.Add(a); idx.Add(c); idx.Add(d); }
            int walls = 0, boxes = 0;
            foreach (var w in g.Walls)
            {
                double bx = -w.NormalX * o.WallBackoffM, bz = -w.NormalZ * o.WallBackoffM;
                double ax = w.FromX + bx, az = w.FromZ + bz, cx = w.ToX + bx, cz = w.ToZ + bz;
                int v0 = V(ax, floor, az), v1 = V(cx, floor, cz), v2 = V(cx, top, cz), v3 = V(ax, top, az);
                Quad(v0, v1, v2, v3);
                walls++;
            }
            foreach (var b in g.Obstacles)
            {
                double sh = o.ObstacleShrinkM;
                double x0 = b.Min.X + sh, x1 = b.Max.X - sh, z0 = b.Min.Z + sh, z1 = b.Max.Z - sh, y1 = b.Max.Y - sh;
                if (!(x1 > x0 && z1 > z0 && y1 > floor)) continue;
                int c0 = V(x0, floor, z0), c1 = V(x1, floor, z0), c2 = V(x1, floor, z1), c3 = V(x0, floor, z1);
                int c4 = V(x0, y1, z0), c5 = V(x1, y1, z0), c6 = V(x1, y1, z1), c7 = V(x0, y1, z1);
                Quad(c4, c5, c6, c7);
                Quad(c0, c1, c5, c4);
                Quad(c1, c2, c6, c5);
                Quad(c2, c3, c7, c6);
                Quad(c3, c0, c4, c7);
                boxes++;
            }
            return new RoomOccluderMesh { Positions = pos.ToArray(), Indices = idx.ToArray(), Walls = walls, Boxes = boxes };
        }
    }
}
