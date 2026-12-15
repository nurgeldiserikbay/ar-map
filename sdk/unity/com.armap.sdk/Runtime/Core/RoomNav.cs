using System;
using System.Collections.Generic;

namespace ArMap.Sdk
{
    /// <summary>
    /// Walking on the real floor: a navigation grid from room geometry and paths around real furniture
    /// and walls (draft room-nav-v0, not a contract). Map frame (ar-map, right-handed), metres, floor
    /// plane (x, z). Port of prototypes/visual-tracking/src/room-nav.ts, checked against
    /// sdk/vectors/room-geometry-v0.json. A cell is walkable when the agent's disc touches no furniture,
    /// no outside cell and no wall; floor the tracker has not seen is walkable at a higher cost, unless blocked.
    /// </summary>
    public sealed class RoomNavGrid
    {
        public double CellM, X0, Z0, AgentRadiusM;
        public int Cols, Rows;
        /// <summary>Cost per metre of each cell (row-major, row = z); 0 = not walkable.</summary>
        public float[] Cost;

        public sealed class Options
        {
            public double AgentRadiusM = 0.15;
            /// <summary>Cost per metre on floor not seen yet; null = not walkable.</summary>
            public double? UnknownCost = 3;
        }

        /// <summary>Null when the geometry has no floor grid.</summary>
        public static RoomNavGrid Build(RoomGeometry g, Options o = null)
        {
            var grid = g.Grid;
            if (grid == null) return null;
            o = o ?? new Options();
            double r = o.AgentRadiusM;
            int cols = grid.Cols, rows = grid.Rows;
            double cellM = grid.CellM;
            // Distance from each cell centre to the nearest hard cell (obstacle or outside): two-pass chamfer (float, as the reference).
            const float INF = 1e9f;
            var dist = new float[cols * rows];
            for (int k = 0; k < dist.Length; k++) dist[k] = grid.Cells[k] == RoomGeometry.Obstacle || grid.Cells[k] == RoomGeometry.Outside ? 0f : INF;
            double a = cellM, b = cellM * Math.Sqrt(2);
            void Relax(int k, int j, int i, double w)
            {
                if (i < 0 || j < 0 || i >= cols || j >= rows) return;
                double v = dist[j * cols + i] + w;
                if (v < dist[k]) dist[k] = (float)v;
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
            var cost = new float[cols * rows];
            for (int j = 0; j < rows; j++)
                for (int i = 0; i < cols; i++)
                {
                    int k = j * cols + i;
                    double x = grid.X0 + (i + 0.5) * cellM, z = grid.Z0 + (j + 0.5) * cellM;
                    if (dist[k] - cellM * 0.5 < r) continue;
                    bool nearWall = false;
                    foreach (var w in g.Walls) if (w.NormalX * x + w.NormalZ * z - w.D < r) { nearWall = true; break; }
                    if (nearWall) continue;
                    byte c = grid.Cells[k];
                    if (c == RoomGeometry.Free) cost[k] = 1;
                    else if (o.UnknownCost.HasValue) cost[k] = (float)o.UnknownCost.Value;
                }
            return new RoomNavGrid { CellM = cellM, X0 = grid.X0, Z0 = grid.Z0, Cols = cols, Rows = rows, AgentRadiusM = r, Cost = cost };
        }

        private int CellI(double x) => (int)Math.Floor((x - X0) / CellM);
        private int CellJ(double z) => (int)Math.Floor((z - Z0) / CellM);
        private bool Walkable(int i, int j) => i >= 0 && j >= 0 && i < Cols && j < Rows && Cost[j * Cols + i] > 0;
        private float CostAt(double x, double z)
        {
            int i = CellI(x), j = CellJ(z);
            return i >= 0 && j >= 0 && i < Cols && j < Rows ? Cost[j * Cols + i] : 0f;
        }

        /// <summary>Can the agent stand at map (x, z)?</summary>
        public bool CanStand(double x, double z) => Walkable(CellI(x), CellJ(z));

        /// <summary>Straight segment crosses only walkable cells (sampled at a quarter cell).</summary>
        public bool LineWalkable(double ax, double az, double bx, double bz)
        {
            double len = Hypot(bx - ax, bz - az);
            int steps = Math.Max(1, (int)Math.Ceiling(len / (CellM * 0.25)));
            for (int s = 0; s <= steps; s++)
            {
                double t = (double)s / steps;
                if (!Walkable(CellI(ax + (bx - ax) * t), CellJ(az + (bz - az) * t))) return false;
            }
            return true;
        }

        private bool Snap(double x, double z, double maxM, out int si, out int sj)
        {
            int ci = CellI(x), cj = CellJ(z);
            si = ci; sj = cj;
            if (Walkable(ci, cj)) return true;
            int R = (int)Math.Ceiling(maxM / CellM);
            bool found = false;
            int bd = int.MaxValue;
            for (int dj = -R; dj <= R; dj++)
                for (int di = -R; di <= R; di++)
                {
                    if (!Walkable(ci + di, cj + dj)) continue;
                    int d = di * di + dj * dj;
                    if (d < bd && Math.Sqrt(d) * CellM <= maxM) { bd = d; si = ci + di; sj = cj + dj; found = true; }
                }
            return found;
        }

        public sealed class Path
        {
            /// <summary>Waypoints, map (x, z), from the snapped start to the snapped goal.</summary>
            public List<(double X, double Z)> Points = new List<(double X, double Z)>();
            public double LengthM;
            /// <summary>Share of the length over floor the tracker has not seen.</summary>
            public double UnknownShare;
        }

        /// <summary>Shortest path (A*, 8-connected, no corner cutting), shortened by line of sight; start and goal snap within snapM. Null when there is no way.</summary>
        public Path FindPath(double fromX, double fromZ, double toX, double toZ, double snapM = 0.5)
        {
            if (!Snap(fromX, fromZ, snapM, out int s0, out int s1) || !Snap(toX, toZ, snapM, out int t0, out int t1)) return null;
            int N = Cols * Rows;
            var g = new double[N];
            for (int q = 0; q < N; q++) g[q] = double.PositiveInfinity;
            var prev = new int[N];
            for (int q = 0; q < N; q++) prev[q] = -1;
            var closed = new bool[N];
            double H(int i, int j)
            {
                int dx = Math.Abs(i - t0), dz = Math.Abs(j - t1);
                return (Math.Max(dx, dz) + (Math.Sqrt(2) - 1) * Math.Min(dx, dz)) * CellM;
            }
            // Binary heap of (f, k), the same order of operations as the reference (ties resolve alike).
            var heap = new List<(double F, int K)>();
            void Push(double f, int k)
            {
                heap.Add((f, k));
                int c = heap.Count - 1;
                while (c > 0)
                {
                    int p = (c - 1) >> 1;
                    if (heap[p].F <= heap[c].F) break;
                    var tmp = heap[p]; heap[p] = heap[c]; heap[c] = tmp;
                    c = p;
                }
            }
            (double F, int K) Pop()
            {
                var top = heap[0];
                var last = heap[heap.Count - 1];
                heap.RemoveAt(heap.Count - 1);
                if (heap.Count > 0)
                {
                    heap[0] = last;
                    int c = 0;
                    for (;;)
                    {
                        int l = 2 * c + 1, r = l + 1, m = c;
                        if (l < heap.Count && heap[l].F < heap[m].F) m = l;
                        if (r < heap.Count && heap[r].F < heap[m].F) m = r;
                        if (m == c) break;
                        var tmp = heap[m]; heap[m] = heap[c]; heap[c] = tmp;
                        c = m;
                    }
                }
                return top;
            }
            int sk = s1 * Cols + s0, tk = t1 * Cols + t0;
            g[sk] = 0;
            Push(H(s0, s1), sk);
            while (heap.Count > 0)
            {
                int k = Pop().K;
                if (closed[k]) continue;
                closed[k] = true;
                if (k == tk) break;
                int i = k % Cols, j = (k - i) / Cols;
                for (int dj = -1; dj <= 1; dj++)
                    for (int di = -1; di <= 1; di++)
                    {
                        if (di == 0 && dj == 0) continue;
                        int ni = i + di, nj = j + dj;
                        if (!Walkable(ni, nj)) continue;
                        if (di != 0 && dj != 0 && (!Walkable(i + di, j) || !Walkable(i, j + dj))) continue;
                        int nk = nj * Cols + ni;
                        double step = (di != 0 && dj != 0 ? Math.Sqrt(2) : 1) * CellM * 0.5 * ((double)Cost[k] + Cost[nk]);
                        double ng = g[k] + step;
                        if (ng < g[nk]) { g[nk] = ng; prev[nk] = k; Push(ng + H(ni, nj), nk); }
                    }
            }
            if (double.IsInfinity(g[tk])) return null;
            var cells = new List<int>();
            for (int k = tk; k != -1; k = prev[k]) cells.Add(k);
            cells.Reverse();
            var raw = cells.ConvertAll(k => (X: X0 + (k % Cols + 0.5) * CellM, Z: Z0 + (k / Cols + 0.5) * CellM));
            bool SameCost((double X, double Z) a, (double X, double Z) b)
            {
                double len = Hypot(b.X - a.X, b.Z - a.Z);
                int steps = Math.Max(1, (int)Math.Ceiling(len / (CellM * 0.25)));
                float c0 = Math.Max(CostAt(a.X, a.Z), CostAt(b.X, b.Z));
                for (int q = 0; q <= steps; q++)
                {
                    double u = (double)q / steps;
                    if (CostAt(a.X + (b.X - a.X) * u, a.Z + (b.Z - a.Z) * u) > c0) return false;
                }
                return true;
            }
            var path = new Path();
            path.Points.Add(raw[0]);
            int anchor = 0;
            while (anchor < raw.Count - 1)
            {
                int far = anchor + 1;
                for (int q = raw.Count - 1; q > anchor + 1; q--)
                    if (LineWalkable(raw[anchor].X, raw[anchor].Z, raw[q].X, raw[q].Z) && SameCost(raw[anchor], raw[q])) { far = q; break; }
                path.Points.Add(raw[far]);
                anchor = far;
            }
            double total = 0, unk = 0;
            for (int q = 1; q < path.Points.Count; q++)
            {
                var a = path.Points[q - 1];
                var b = path.Points[q];
                double d = Hypot(b.X - a.X, b.Z - a.Z);
                total += d;
                if (CostAt((a.X + b.X) / 2, (a.Z + b.Z) / 2) > 1) unk += d;
            }
            path.LengthM = total;
            path.UnknownShare = total > 0 ? unk / total : 0;
            return path;
        }

        private static double Hypot(double a, double b) => Math.Sqrt(a * a + b * b);
    }
}
