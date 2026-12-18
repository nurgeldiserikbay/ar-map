using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;

namespace ArMap.Sdk
{
    /// <summary>
    /// Automatic arrangement of virtual items (furniture, decor, a pet bed) in a real room (draft room-arrange-v0,
    /// not a contract). Given room geometry and the items the player has, finds a pose for each: on seen floor,
    /// inside the walls, off real furniture, not overlapping other items or the space kept in front of them, and
    /// without cutting the walkway (the floor a person can walk on is not split, keep points stay connected).
    /// Wall items go with the back to a wall, corner items into a corner, center items to the middle, floor items
    /// out of the way. Style is optional: an AI model (called by the game, the SDK holds no keys) gets
    /// <see cref="Prompt"/> and answers with hints, checked by <see cref="ParseHints"/>; hints only steer the
    /// choice, every pose passes the same checks. Walls are segments (seen part + 0.3 m), so L-shaped rooms keep both
    /// wings; items that did not fit get a second chance in another order. Port of prototypes/visual-tracking/src/room-arrange.ts, checked
    /// against sdk/vectors/room-arrange-v0.json. Poses: map frame, or with Handedness.Left z flipped (Unity); in the
    /// output frame the item's front is its local +Z (Unity's forward), position = bottom centre of the footprint.
    /// </summary>
    public static class RoomArrange
    {
        public const string Version = "room-arrange-v0";

        public enum Kind { Wall, Corner, Center, Floor }
        public enum UnknownFloor { Avoid, Allow, Blocked }
        public enum SkipReason { NoFloor, NoSpace, Walkway, Skipped }

        public sealed class Item
        {
            public string Id;
            /// <summary>Width (side to side, item x), height, depth (back to front, item z), m.</summary>
            public double Width, Height, Depth;
            public Kind Kind = Kind.Floor;
            /// <summary>Free floor kept in front of it (wardrobe doors, a seat), m.</summary>
            public double FrontClearM;
            /// <summary>Higher goes first; ties: larger footprint first, then input order.</summary>
            public double Priority;
            /// <summary>Free words for the AI step (e.g. "sofa"); not used by the geometry.</summary>
            public string[] Tags;
        }

        /// <summary>Style hints (from an AI model or the game). Unknown ids are ignored.</summary>
        public sealed class Hint
        {
            public string Id;
            public Kind? Kind;
            /// <summary>Preferred wall (index in RoomGeometry.Walls) for wall and corner items.</summary>
            public int? Wall;
            /// <summary>Put it close to this item / turn its front to this item.</summary>
            public string Near, Face;
            public bool? Skip;
            /// <summary>Lower goes first; before priority.</summary>
            public double? Order;
        }

        public sealed class Options
        {
            public double WalkwayM = 0.6;
            public double WallGapM = 0.02;
            public double SpacingM = 0.05;
            public UnknownFloor Unknown = UnknownFloor.Avoid;
            /// <summary>Points on the floor, map (x, z), that must stay reachable from each other (a door, the player).</summary>
            public List<(double X, double Z)> KeepReachable = new List<(double X, double Z)>();
            public double MinWalkAreaM2 = 0.3;
            public double StepM = 0.1;
            public int MaxWalkChecks = 150;
            public int PickBest = 8;
            public List<Hint> Hints = new List<Hint>();
            public Handedness Handedness = Handedness.Right;
        }

        public sealed class Placement
        {
            public string Id;
            public Kind Kind;
            /// <summary>Centre of the footprint on the floor (y = floor).</summary>
            public V3 Position;
            public double YawRad;
            public Q4 Rotation;
            /// <summary>Footprint corners (x, z) in the output frame.</summary>
            public (double X, double Z)[] Footprint;
            /// <summary>Wall its back is against, or null.</summary>
            public int? Wall;
            /// <summary>Share of the footprint on floor not seen yet.</summary>
            public double UnknownShare;
        }

        public sealed class Result
        {
            public readonly List<Placement> Placed = new List<Placement>();
            public readonly List<(string Id, SkipReason Reason)> Skipped = new List<(string Id, SkipReason Reason)>();
            /// <summary>Walkable floor for a person (WalkwayM wide), m², before and after.</summary>
            public double WalkableBeforeM2, WalkableAfterM2;
        }

        private struct Rect { public double X, Z, Yaw, Hx, Hz; }

        private sealed class Candidate
        {
            public Rect R;
            public int? Wall;
            public double Score;
            public int Idx;
            public List<int> Cells;
            public double Unknown;
        }

        private struct WalkState { public int Big; public double Area; public bool KeepOk; }

        private static double Hyp(double a, double b) => Math.Sqrt(a * a + b * b);
        private static double Q6(double x) => Math.Floor(x * 1e6 + 0.5);
        private static double WrapPi(double a)
        {
            double x = a;
            while (x > Math.PI) x -= 2 * Math.PI;
            while (x <= -Math.PI) x += 2 * Math.PI;
            return x + 0.0;
        }

        private static void Axes(Rect r, out double ux, out double uz, out double vx, out double vz)
        {
            double c = Math.Cos(r.Yaw), s = Math.Sin(r.Yaw);
            ux = c; uz = -s; vx = s; vz = c;
        }

        private static bool RectsHit(Rect a, Rect b, double gap)
        {
            Axes(a, out var aux, out var auz, out var avx, out var avz);
            Axes(b, out var bux, out var buz, out var bvx, out var bvz);
            double dx = b.X - a.X, dz = b.Z - a.Z;
            var list = new[] { aux, auz, avx, avz, bux, buz, bvx, bvz };
            for (int k = 0; k < 8; k += 2)
            {
                double ax = list[k], az = list[k + 1];
                double ra = (a.Hx + gap / 2) * Math.Abs(aux * ax + auz * az) + (a.Hz + gap / 2) * Math.Abs(avx * ax + avz * az);
                double rb = (b.Hx + gap / 2) * Math.Abs(bux * ax + buz * az) + (b.Hz + gap / 2) * Math.Abs(bvx * ax + bvz * az);
                if (Math.Abs(dx * ax + dz * az) >= ra + rb) return false;
            }
            return true;
        }

        private static (double X, double Z)[] Corners(Rect r)
        {
            Axes(r, out var ux, out var uz, out var vx, out var vz);
            var s = new[] { (-1, -1), (1, -1), (1, 1), (-1, 1) };
            var o = new (double X, double Z)[4];
            for (int k = 0; k < 4; k++) o[k] = (r.X + s[k].Item1 * r.Hx * ux + s[k].Item2 * r.Hz * vx, r.Z + s[k].Item1 * r.Hx * uz + s[k].Item2 * r.Hz * vz);
            return o;
        }

        private static Rect FrontRect(Rect r, double clear)
        {
            Axes(r, out _, out _, out var vx, out var vz);
            return new Rect { X = r.X + vx * (r.Hz + clear / 2), Z = r.Z + vz * (r.Hz + clear / 2), Yaw = r.Yaw, Hx = r.Hx, Hz = clear / 2 };
        }

        private static List<int> CellsIn(RoomGeometry g, Rect r)
        {
            var grid = g.Grid;
            double cellM = grid.CellM, x0 = grid.X0, z0 = grid.Z0;
            int cols = grid.Cols, rows = grid.Rows;
            Axes(r, out var ux, out var uz, out var vx, out var vz);
            double ext = Math.Abs(ux) * r.Hx + Math.Abs(vx) * r.Hz;
            double ezt = Math.Abs(uz) * r.Hx + Math.Abs(vz) * r.Hz;
            int i0 = Math.Max(0, (int)Math.Floor((r.X - ext - x0) / cellM));
            int i1 = Math.Min(cols - 1, (int)Math.Floor((r.X + ext - x0) / cellM));
            int j0 = Math.Max(0, (int)Math.Floor((r.Z - ezt - z0) / cellM));
            int j1 = Math.Min(rows - 1, (int)Math.Floor((r.Z + ezt - z0) / cellM));
            var o = new List<int>();
            int ci = (int)Math.Floor((r.X - x0) / cellM), cj = (int)Math.Floor((r.Z - z0) / cellM);
            bool centreIn = false;
            for (int j = j0; j <= j1; j++)
                for (int i = i0; i <= i1; i++)
                {
                    double dx = x0 + (i + 0.5) * cellM - r.X, dz = z0 + (j + 0.5) * cellM - r.Z;
                    if (Math.Abs(dx * ux + dz * uz) <= r.Hx && Math.Abs(dx * vx + dz * vz) <= r.Hz)
                    {
                        o.Add(j * cols + i);
                        if (i == ci && j == cj) centreIn = true;
                    }
                }
            if (!centreIn) o.Add(ci >= 0 && cj >= 0 && ci < cols && cj < rows ? cj * cols + ci : -1);
            return o;
        }

        /// <summary>Walls count this far past their seen ends, m.</summary>
        private const double WallEndM = 0.3;

        /// <summary>
        /// Signed distance from a wall to (x, z) (positive inside), or +Infinity when (x, z) is not beside the seen part
        /// of the wall: walls are segments, so the wing of an L-shaped room behind the line of another wall stays usable.
        /// </summary>
        private static double WallDistance(RoomGeometry.Wall w, double x, double z)
        {
            double ex = w.ToX - w.FromX, ez = w.ToZ - w.FromZ;
            double len = Math.Sqrt(ex * ex + ez * ez);
            if (len < 1e-9) return double.PositiveInfinity;
            double t = ((x - w.FromX) * ex + (z - w.FromZ) * ez) / len;
            if (t < -WallEndM || t > len + WallEndM) return double.PositiveInfinity;
            return w.NormalX * x + w.NormalZ * z - w.D;
        }

        private static bool InsideWalls(RoomGeometry g, Rect r)
        {
            foreach (var (x, z) in Corners(r))
                foreach (var w in g.Walls)
                    if (!(WallDistance(w, x, z) >= 0)) return false;
            return true;
        }

        private static bool Hard(byte v) => v == RoomGeometry.Obstacle || v == RoomGeometry.Outside;

        private static (int[] Label, List<int> Sizes) WalkMap(RoomGeometry g, List<Rect> rects, double radius, bool unknownBlocked)
        {
            var grid = g.Grid;
            int cols = grid.Cols, rows = grid.Rows, N = cols * rows;
            double cellM = grid.CellM;
            const double INF = 1e9;
            var dist = new double[N];
            for (int k = 0; k < N; k++) dist[k] = Hard(grid.Cells[k]) || (unknownBlocked && grid.Cells[k] != RoomGeometry.Free) ? 0 : INF;
            foreach (var r in rects) foreach (var k in CellsIn(g, r)) if (k >= 0) dist[k] = 0;
            double a = cellM, b = cellM * Math.Sqrt(2);
            void Relax(int k, int j, int i, double w)
            {
                if (i < 0 || j < 0 || i >= cols || j >= rows) return;
                double v = dist[j * cols + i] + w;
                if (v < dist[k]) dist[k] = v;
            }
            for (int j = 0; j < rows; j++)
                for (int i = 0; i < cols; i++)
                {
                    int k = j * cols + i;
                    Relax(k, j, i - 1, a); Relax(k, j - 1, i, a); Relax(k, j - 1, i - 1, b); Relax(k, j - 1, i + 1, b);
                }
            for (int j = rows - 1; j >= 0; j--)
                for (int i = cols - 1; i >= 0; i--)
                {
                    int k = j * cols + i;
                    Relax(k, j, i + 1, a); Relax(k, j + 1, i, a); Relax(k, j + 1, i + 1, b); Relax(k, j + 1, i - 1, b);
                }
            var label = new int[N];
            var ok = new bool[N];
            for (int k = 0; k < N; k++) label[k] = -1;
            for (int j = 0; j < rows; j++)
                for (int i = 0; i < cols; i++)
                {
                    int k = j * cols + i;
                    if (dist[k] - cellM * 0.5 < radius) continue;
                    double x = grid.X0 + (i + 0.5) * cellM, z = grid.Z0 + (j + 0.5) * cellM;
                    bool nearWall = false;
                    foreach (var w in g.Walls) if (WallDistance(w, x, z) < radius) { nearWall = true; break; }
                    if (!nearWall) ok[k] = true;
                }
            var sizes = new List<int>();
            var stack = new Stack<int>();
            int[] di4 = { 1, -1, 0, 0 }, dj4 = { 0, 0, 1, -1 };
            for (int k = 0; k < N; k++)
            {
                if (!ok[k] || label[k] >= 0) continue;
                int id = sizes.Count, n = 0;
                label[k] = id;
                stack.Push(k);
                while (stack.Count > 0)
                {
                    int q = stack.Pop();
                    n++;
                    int i = q % cols, j = q / cols;
                    for (int d = 0; d < 4; d++)
                    {
                        int ni = i + di4[d], nj = j + dj4[d];
                        if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue;
                        int nk = nj * cols + ni;
                        if (ok[nk] && label[nk] < 0) { label[nk] = id; stack.Push(nk); }
                    }
                }
                sizes.Add(n);
            }
            return (label, sizes);
        }

        private static WalkState State(RoomGeometry g, (int[] Label, List<int> Sizes) m, int minCells, List<(double X, double Z)> keep)
        {
            var grid = g.Grid;
            int big = 0, sum = 0;
            foreach (var s in m.Sizes) { if (s >= minCells) big++; sum += s; }
            double area = sum * grid.CellM * grid.CellM;
            bool keepOk = true;
            int first = -2;
            foreach (var (x, z) in keep)
            {
                int ci = (int)Math.Floor((x - grid.X0) / grid.CellM), cj = (int)Math.Floor((z - grid.Z0) / grid.CellM);
                int R = (int)Math.Ceiling(0.5 / grid.CellM);
                int best = -1;
                double bd = double.PositiveInfinity;
                for (int dj = -R; dj <= R; dj++)
                    for (int di = -R; di <= R; di++)
                    {
                        int i = ci + di, j = cj + dj;
                        if (i < 0 || j < 0 || i >= grid.Cols || j >= grid.Rows) continue;
                        int l = m.Label[j * grid.Cols + i];
                        double d = di * di + dj * dj;
                        if (l >= 0 && d < bd && Math.Sqrt(d) * grid.CellM <= 0.5) { bd = d; best = l; }
                    }
                if (best < 0 || (first != -2 && best != first)) keepOk = false;
                first = best;
            }
            return new WalkState { Big = big, Area = area, KeepOk = keepOk };
        }

        /// <summary>Place the items: greedy, in order (hint order, priority, larger footprint, input order).</summary>
        public static Result Arrange(RoomGeometry g, IReadOnlyList<Item> items, Options o = null)
        {
            o = o ?? new Options();
            double walkway = o.WalkwayM, wallGap = o.WallGapM, spacing = o.SpacingM, step = o.StepM;
            var unknown = o.Unknown;
            int maxChecks = o.MaxWalkChecks, pick = Math.Max(1, o.PickBest);
            var keep = o.KeepReachable ?? new List<(double X, double Z)>();
            double zs = o.Handedness == Handedness.Left ? -1 : 1;
            double floorY = g.FloorY ?? 0;
            var hints = new Dictionary<string, Hint>();
            foreach (var h in o.Hints ?? new List<Hint>()) if (h?.Id != null && !hints.ContainsKey(h.Id)) hints[h.Id] = h;

            var grid = g.Grid;
            if (grid == null)
            {
                var none = new Result();
                foreach (var it in items) none.Skipped.Add((it.Id, SkipReason.NoFloor));
                return none;
            }
            int minCells = Math.Max(1, (int)Math.Floor(o.MinWalkAreaM2 / (grid.CellM * grid.CellM) + 0.5));
            double radius = walkway / 2;
            bool unknownBlocked = unknown == UnknownFloor.Blocked;

            var order = items.Select((it, i) => (it, i, h: hints.TryGetValue(it.Id, out var hh) ? hh : null)).ToList();
            order.Sort((a, b) =>
            {
                double oa = a.h?.Order ?? double.PositiveInfinity, ob = b.h?.Order ?? double.PositiveInfinity;
                if (oa != ob) return oa < ob ? -1 : 1;
                double pa = a.it.Priority, pb = b.it.Priority;
                if (pa != pb) return pb > pa ? 1 : -1;
                double fa = Q6(a.it.Width * a.it.Depth), fb = Q6(b.it.Width * b.it.Depth);
                if (fa != fb) return fb > fa ? 1 : -1;
                return a.i - b.i;
            });
            for (int pass = 0; pass < order.Count; pass++)
            {
                bool moved = false;
                for (int k = 0; k < order.Count; k++)
                {
                    var h = order[k].h;
                    var target = h?.Near ?? h?.Face;
                    if (target == null) continue;
                    int t = order.FindIndex(e => e.it.Id == target);
                    if (t > k)
                    {
                        var e = order[k];
                        order.RemoveAt(k);
                        order.Insert(t, e);
                        moved = true;
                        break;
                    }
                }
                if (!moved) break;
            }

            double sx = 0, sz = 0;
            int nFree = 0;
            for (int j = 0; j < grid.Rows; j++)
                for (int i = 0; i < grid.Cols; i++)
                    if (grid.Cells[j * grid.Cols + i] == RoomGeometry.Free) { sx += grid.X0 + (i + 0.5) * grid.CellM; sz += grid.Z0 + (j + 0.5) * grid.CellM; nFree++; }
            double cx = nFree > 0 ? sx / nFree : grid.X0 + grid.Cols * grid.CellM / 2;
            double cz = nFree > 0 ? sz / nFree : grid.Z0 + grid.Rows * grid.CellM / 2;
            double mainYaw = 0, longest = 0;
            foreach (var w in g.Walls)
            {
                double len = Hyp(w.ToX - w.FromX, w.ToZ - w.FromZ);
                if (len > longest) { longest = len; mainYaw = Math.Atan2(w.NormalX, w.NormalZ); }
            }

            var obstacleRects = g.Obstacles.Select(b => new Rect { X = (b.Min.X + b.Max.X) / 2, Z = (b.Min.Z + b.Max.Z) / 2, Yaw = 0, Hx = (b.Max.X - b.Min.X) / 2, Hz = (b.Max.Z - b.Min.Z) / 2 }).ToList();
            var empty = State(g, WalkMap(g, new List<Rect>(), radius, unknownBlocked), minCells, keep);

            // One greedy pass in the given order.
            Result Run(List<(Item it, int i, Hint h)> seq)
            {
                var placedRects = new List<Rect>();
                var clearRects = new List<Rect>();
                var byId = new Dictionary<string, Rect>();

                var res = new Result { WalkableBeforeM2 = empty.Area };
                var state = empty;

                foreach (var (it, _, h) in seq)
                {
                    if (h?.Skip == true) { res.Skipped.Add((it.Id, SkipReason.Skipped)); continue; }
                    var kind = h?.Kind ?? it.Kind;
                    double hx = it.Width / 2, hz = it.Depth / 2;
                    double clear = Math.Max(0, it.FrontClearM);
                    Rect? near = h?.Near != null && byId.TryGetValue(h.Near, out var nr) ? nr : (Rect?)null;
                    Rect? face = h?.Face != null && byId.TryGetValue(h.Face, out var fr) ? fr : (Rect?)null;
                    var cands = new List<Candidate>();
                    void Add(Rect rect, int? wall, double score)
                    {
                        double s = score;
                        if (near.HasValue) s -= 2 * Hyp(rect.X - near.Value.X, rect.Z - near.Value.Z);
                        if (h?.Wall != null && wall == h.Wall) s += 5;
                        var cl = CellsIn(g, rect);
                        int unk = 0;
                        foreach (var k in cl) if (k < 0 || grid.Cells[k] != RoomGeometry.Free) unk++;
                        double share = (double)unk / cl.Count;
                        if (unknown == UnknownFloor.Avoid) s -= 2 * share;
                        cands.Add(new Candidate { R = rect, Wall = wall, Score = s, Idx = cands.Count, Cells = cl, Unknown = share });
                    }

                    if (kind == Kind.Wall || kind == Kind.Corner)
                    {
                        for (int wi = 0; wi < g.Walls.Count; wi++)
                        {
                            var w = g.Walls[wi];
                            double dx = w.ToX - w.FromX, dz = w.ToZ - w.FromZ;
                            double len = Hyp(dx, dz);
                            if (len < 2 * hx) continue;
                            double tx = dx / len, tz = dz / len;
                            double off = w.NormalX * w.FromX + w.NormalZ * w.FromZ - w.D;
                            double fx = w.FromX - off * w.NormalX, fz = w.FromZ - off * w.NormalZ;
                            double yaw = Math.Atan2(w.NormalX, w.NormalZ);
                            int n = (int)Math.Floor((len - 2 * hx) / step + 1e-9);
                            for (int k = 0; k <= n; k++)
                            {
                                double s = hx + (n != 0 ? k * (len - 2 * hx) / n : (len - 2 * hx) / 2);
                                double x = fx + tx * s + w.NormalX * (hz + wallGap);
                                double z = fz + tz * s + w.NormalZ * (hz + wallGap);
                                double score = kind == Kind.Wall ? -0.5 * Math.Abs(s - len / 2) : -3 - Math.Min(s - hx, len - hx - s);
                                Add(new Rect { X = x, Z = z, Yaw = yaw, Hx = hx, Hz = hz }, wi, score);
                            }
                        }
                        if (kind == Kind.Corner)
                        {
                            for (int ai = 0; ai < g.Walls.Count; ai++)
                                for (int bi = 0; bi < g.Walls.Count; bi++)
                                {
                                    if (ai == bi) continue;
                                    var A = g.Walls[ai];
                                    var B = g.Walls[bi];
                                    double det = A.NormalX * B.NormalZ - A.NormalZ * B.NormalX;
                                    if (Math.Abs(det) < 0.7) continue;
                                    double px = (A.D * B.NormalZ - B.D * A.NormalZ) / det;
                                    double pz = (A.NormalX * B.D - B.NormalX * A.D) / det;
                                    double SegDist(RoomGeometry.Wall w)
                                    {
                                        double ex = w.ToX - w.FromX, ez = w.ToZ - w.FromZ, l2 = ex * ex + ez * ez;
                                        double t = l2 > 0 ? Math.Max(0, Math.Min(1, ((px - w.FromX) * ex + (pz - w.FromZ) * ez) / l2)) : 0;
                                        return Hyp(px - (w.FromX + t * ex), pz - (w.FromZ + t * ez));
                                    }
                                    if (SegDist(A) > 1 || SegDist(B) > 1) continue;
                                    double x = px + A.NormalX * (hz + wallGap) + B.NormalX * (hx + wallGap);
                                    double z = pz + A.NormalZ * (hz + wallGap) + B.NormalZ * (hx + wallGap);
                                    Add(new Rect { X = x, Z = z, Yaw = Math.Atan2(A.NormalX, A.NormalZ), Hx = hx, Hz = hz }, ai, 0);
                                }
                        }
                    }
                    else
                    {
                        int nx = (int)Math.Floor(grid.Cols * grid.CellM / step), nz = (int)Math.Floor(grid.Rows * grid.CellM / step);
                        for (int j = 0; j < nz; j++)
                            for (int i = 0; i < nx; i++)
                            {
                                double x = grid.X0 + (i + 0.5) * step, z = grid.Z0 + (j + 0.5) * step;
                                int gi = (int)Math.Floor((x - grid.X0) / grid.CellM), gj = (int)Math.Floor((z - grid.Z0) / grid.CellM);
                                byte c = gi >= 0 && gj >= 0 && gi < grid.Cols && gj < grid.Rows ? grid.Cells[gj * grid.Cols + gi] : RoomGeometry.Unknown;
                                if (Hard(c) || (c != RoomGeometry.Free && unknown != UnknownFloor.Allow)) continue;
                                double wallDist = double.PositiveInfinity;
                                foreach (var w in g.Walls) wallDist = Math.Min(wallDist, WallDistance(w, x, z));
                                double score = kind == Kind.Center ? -Hyp(x - cx, z - cz) : !double.IsInfinity(wallDist) ? -Math.Max(0, wallDist - Math.Max(hx, hz) - 0.3) : 0;
                                if (face.HasValue)
                                    Add(new Rect { X = x, Z = z, Yaw = Math.Atan2(face.Value.X - x, face.Value.Z - z), Hx = hx, Hz = hz }, null, score);
                                else
                                {
                                    Add(new Rect { X = x, Z = z, Yaw = mainYaw, Hx = hx, Hz = hz }, null, score);
                                    Add(new Rect { X = x, Z = z, Yaw = mainYaw + Math.PI / 2, Hx = hx, Hz = hz }, null, score - 0.01);
                                }
                            }
                    }

                    cands.Sort((a, b) =>
                    {
                        double d = Q6(b.Score) - Q6(a.Score);
                        return d != 0 ? (d > 0 ? 1 : -1) : a.Idx - b.Idx;
                    });

                    int checks = 0, passed = 0;
                    var reason = SkipReason.NoSpace;
                    Candidate best = null;
                    Rect? bestFront = null;
                    WalkState bestAfter = default;
                    double bestValue = 0;
                    foreach (var c in cands)
                    {
                        var r = c.R;
                        if (!InsideWalls(g, r)) continue;
                        if (c.Cells.Any(k => k >= 0 && Hard(grid.Cells[k]))) continue;
                        if (c.Unknown > 0 && (unknown == UnknownFloor.Blocked || (unknown == UnknownFloor.Avoid && c.Unknown > 0.5))) continue;
                        if (obstacleRects.Any(b => RectsHit(r, b, spacing))) continue;
                        if (placedRects.Any(p => RectsHit(r, p, spacing))) continue;
                        if (clearRects.Any(p => RectsHit(r, p, 0))) continue;
                        Rect? front = null;
                        if (clear > 0)
                        {
                            var f = FrontRect(r, clear);
                            if (!InsideWalls(g, f)) continue;
                            if (CellsIn(g, f).Any(k => k >= 0 && Hard(grid.Cells[k]))) continue;
                            if (obstacleRects.Any(b => RectsHit(f, b, 0)) || placedRects.Any(p => RectsHit(f, p, 0))) continue;
                            front = f;
                        }
                        if (checks >= maxChecks)
                        {
                            if (best == null) reason = SkipReason.Walkway;
                            break;
                        }
                        checks++;
                        var rects = new List<Rect>(placedRects) { r };
                        var after = State(g, WalkMap(g, rects, radius, unknownBlocked), minCells, keep);
                        if (after.Big > state.Big || (state.KeepOk && !after.KeepOk)) { reason = SkipReason.Walkway; continue; }
                        double value = c.Score + after.Area;
                        if (best == null || Q6(value) > Q6(bestValue)) { best = c; bestFront = front; bestAfter = after; bestValue = value; }
                        if (++passed >= pick) break;
                    }
                    if (best != null)
                    {
                        var r = best.R;
                        state = bestAfter;
                        placedRects.Add(r);
                        if (bestFront.HasValue) clearRects.Add(bestFront.Value);
                        byId[it.Id] = r;
                        // Left: z mirrored, the front stays the item's local +z (Unity models face +Z): yaw π − y, not −y.
                        double yaw = WrapPi(zs > 0 ? r.Yaw : Math.PI - r.Yaw);
                        res.Placed.Add(new Placement
                        {
                            Id = it.Id,
                            Kind = kind,
                            Position = new V3(r.X, floorY, zs * r.Z + 0.0),
                            YawRad = yaw,
                            Rotation = new Q4(0, Math.Sin(yaw / 2), 0, Math.Cos(yaw / 2)),
                            Footprint = Corners(r).Select(p => (p.X, zs * p.Z + 0.0)).ToArray(),
                            Wall = best.Wall,
                            UnknownShare = best.Unknown,
                        });
                    }
                    else res.Skipped.Add((it.Id, reason));
                }
                res.WalkableAfterM2 = state.Area;
                return res;
            }

            // Greedy order can waste room: each item that did not fit goes first once; the order placing more wins.
            var cur = order;
            var best = Run(cur);
            var tried = new HashSet<string>();
            for (int round = 0; round < order.Count; round++)
            {
                string miss = null;
                foreach (var q in best.Skipped)
                    if ((q.Reason == SkipReason.NoSpace || q.Reason == SkipReason.Walkway) && !tried.Contains(q.Id)) { miss = q.Id; break; }
                if (miss == null) break;
                tried.Add(miss);
                int k = cur.FindIndex(e => e.it.Id == miss);
                var alt = new List<(Item it, int i, Hint h)> { cur[k] };
                for (int i = 0; i < cur.Count; i++) if (i != k) alt.Add(cur[i]);
                var r = Run(alt);
                if (r.Placed.Count > best.Placed.Count) { best = r; cur = alt; }
            }
            return best;
        }

        // -------------------------------------------------------------------------------------------------
        // AI step: a prompt for any LLM and a strict check of its answer.

        private static string F2(double x) => (Math.Floor(x * 100 + 0.5) / 100 + 0.0).ToString("R", CultureInfo.InvariantCulture);

        private static string Quote(string s)
        {
            var sb = new StringBuilder("\"");
            foreach (var ch in s)
            {
                switch (ch)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\b': sb.Append("\\b"); break;
                    case '\f': sb.Append("\\f"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (ch < 0x20) sb.Append("\\u").Append(((int)ch).ToString("x4", CultureInfo.InvariantCulture));
                        else sb.Append(ch);
                        break;
                }
            }
            return sb.Append('"').ToString();
        }

        private static string KindName(Kind k) => k.ToString().ToLowerInvariant();

        /// <summary>
        /// Text for an LLM: the room (walls, real furniture, free floor) and the items, and how to answer. style is
        /// the player's or game's wish in any language. Coordinates rounded to centimetres; only geometry and item names.
        /// </summary>
        public static string Prompt(RoomGeometry g, IReadOnlyList<Item> items, string style = "")
        {
            var L = new List<string>
            {
                "You arrange virtual items in a real room for an AR game. Choose a pleasant, practical layout.",
                "Code checks geometry (walls, real furniture, walkways); you only give style hints.",
                "",
                "Room (metres, floor plane x/z):",
            };
            for (int i = 0; i < g.Walls.Count; i++)
            {
                var w = g.Walls[i];
                double len = Hyp(w.ToX - w.FromX, w.ToZ - w.FromZ);
                L.Add($"- wall {i}: {F2(len)} m long, from ({F2(w.FromX)}, {F2(w.FromZ)}) to ({F2(w.ToX)}, {F2(w.ToZ)})");
            }
            for (int i = 0; i < g.Obstacles.Count; i++)
            {
                var b = g.Obstacles[i];
                L.Add($"- real furniture {i}: {F2(b.Max.X - b.Min.X)} x {F2(b.Max.Z - b.Min.Z)} m, {F2(b.Max.Y - (g.FloorY ?? 0))} m high, centre ({F2((b.Min.X + b.Max.X) / 2)}, {F2((b.Min.Z + b.Max.Z) / 2)})");
            }
            if (g.Grid != null)
            {
                int n = 0;
                foreach (var c in g.Grid.Cells) if (c == RoomGeometry.Free) n++;
                L.Add($"- free floor seen: {F2(n * g.Grid.CellM * g.Grid.CellM)} m2");
            }
            L.Add("");
            L.Add("Items (width x depth x height, m):");
            foreach (var it in items)
            {
                var tags = it.Tags != null && it.Tags.Length > 0 ? ", tags: " + string.Join(", ", it.Tags) : "";
                L.Add($"- {Quote(it.Id)}: {F2(it.Width)} x {F2(it.Depth)} x {F2(it.Height)}, kind {KindName(it.Kind)}{tags}");
            }
            if (!string.IsNullOrWhiteSpace(style))
            {
                L.Add("");
                L.Add("Wish: " + style.Trim());
            }
            L.Add("");
            L.Add("Answer with JSON only: {\"hints\":[{\"id\":\"...\",\"kind\":\"wall|corner|center|floor\",\"wall\":0,\"near\":\"other id\",\"face\":\"other id\",\"skip\":false,\"order\":0}]}.");
            L.Add("All fields but id are optional. kind: wall = back against a wall, corner, center = middle of the room, floor = out of the way. order: lower is placed first. skip: leave it out (too many items, does not fit the style).");
            return string.Join("\n", L);
        }

        /// <summary>
        /// Check an LLM answer (text, possibly in a ```json block) and keep only valid hints: known ids and kinds,
        /// existing walls, near/face to another known item. Never throws; problems go to warnings. Stricter than the
        /// web version on malformed JSON (duplicate keys, nesting deeper than 16 are rejected as a whole).
        /// </summary>
        public static (List<Hint> Hints, List<string> Warnings) ParseHints(string text, IReadOnlyList<Item> items, RoomGeometry g)
        {
            var warnings = new List<string>();
            var hints = new List<Hint>();
            var ids = new HashSet<string>(items.Select(i => i.Id));
            int start = text?.IndexOf('{') ?? -1, end = text?.LastIndexOf('}') ?? -1;
            List<object> list = null;
            if (start >= 0 && end > start)
            {
                try
                {
                    if (StrictJson.Parse(text.Substring(start, end - start + 1)) is Dictionary<string, object> root && root.TryGetValue("hints", out var hv)) list = hv as List<object>;
                }
                catch (StrictJson.JsonException) { list = null; }
            }
            if (list == null) { warnings.Add("no JSON with a \"hints\" array"); return (hints, warnings); }
            var seen = new HashSet<string>();
            foreach (var raw in list)
            {
                if (!(raw is Dictionary<string, object> r)) { warnings.Add("hint is not an object"); continue; }
                r.TryGetValue("id", out var idv);
                if (!(idv is string id) || !ids.Contains(id))
                {
                    warnings.Add(idv is string s ? "unknown item " + Quote(s) : "hint without a string id");
                    continue;
                }
                if (!seen.Add(id)) { warnings.Add(id + ": repeated, first kept"); continue; }
                var h = new Hint { Id = id };
                if (r.TryGetValue("kind", out var kv))
                {
                    switch (kv as string)
                    {
                        case "wall": h.Kind = Kind.Wall; break;
                        case "corner": h.Kind = Kind.Corner; break;
                        case "center": h.Kind = Kind.Center; break;
                        case "floor": h.Kind = Kind.Floor; break;
                        default: warnings.Add(id + ": bad kind"); break;
                    }
                }
                if (r.TryGetValue("wall", out var wv))
                {
                    if (wv is double wd && wd == Math.Floor(wd) && wd >= 0 && wd < g.Walls.Count) h.Wall = (int)wd;
                    else warnings.Add(id + ": no such wall");
                }
                foreach (var key in new[] { "near", "face" })
                {
                    if (!r.TryGetValue(key, out var v) || v == null) continue;
                    if (v is string sv && ids.Contains(sv) && sv != id) { if (key == "near") h.Near = sv; else h.Face = sv; }
                    else warnings.Add(id + ": bad " + key);
                }
                if (r.TryGetValue("skip", out var sk))
                {
                    if (sk is bool b) h.Skip = b;
                    else warnings.Add(id + ": bad skip");
                }
                if (r.TryGetValue("order", out var ov))
                {
                    if (ov is double od && !double.IsNaN(od) && !double.IsInfinity(od)) h.Order = od;
                    else warnings.Add(id + ": bad order");
                }
                hints.Add(h);
            }
            return (hints, warnings);
        }
    }
}
