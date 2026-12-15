using System;
using System.Collections.Generic;
using System.Linq;

namespace ArMap.Sdk
{
    /// <summary>
    /// What changed in the room between two visits (things that appeared, were taken away or moved), from two
    /// room geometries in the same map frame. Draft, synthetic only. Port of prototypes/visual-tracking
    /// room-changes.ts, checked against sdk/vectors/room-geometry-v0.json. Only cells seen in both visits are compared.
    /// </summary>
    public sealed class RoomChanges
    {
        public sealed class Change
        {
            /// <summary>Floor footprint, map (x, z).</summary>
            public double MinX, MinZ, MaxX, MaxZ;
            public double AreaM2;
        }

        public sealed class Move
        {
            public Change From, To;
            public double DistanceM;
        }

        public sealed class Options
        {
            /// <summary>Smaller changes are noise, m².</summary>
            public double MinAreaM2 = 0.06;
            /// <summary>A change must be at least this many cells across in both directions.</summary>
            public int MinCells = 2;
            /// <summary>Sizes within this ratio make a move (0.5: half to double).</summary>
            public double MoveSizeRatio = 0.5;
        }

        public List<Change> Appeared = new List<Change>();
        public List<Change> Removed = new List<Change>();
        public List<Move> Moved = new List<Move>();
        /// <summary>Share of the later grid seen in both visits.</summary>
        public double ComparedShare;

        /// <summary>Null when either visit has no floor grid.</summary>
        public static RoomChanges Compare(RoomGeometry before, RoomGeometry after, Options o = null)
        {
            var a = before.Grid;
            var b = after.Grid;
            if (a == null || b == null) return null;
            o = o ?? new Options();
            var appeared = new bool[b.Cells.Length];
            var removed = new bool[b.Cells.Length];
            int compared = 0;
            for (int j = 0; j < b.Rows; j++)
                for (int i = 0; i < b.Cols; i++)
                {
                    int k = j * b.Cols + i;
                    byte now = b.Cells[k];
                    byte was = CellAt(a, b.X0 + (i + 0.5) * b.CellM, b.Z0 + (j + 0.5) * b.CellM);
                    if (!Known(now) || !Known(was)) continue;
                    compared++;
                    if (was == RoomGeometry.Free && now == RoomGeometry.Obstacle) appeared[k] = true;
                    if (was == RoomGeometry.Obstacle && now == RoomGeometry.Free) removed[k] = true;
                }
            var ap = Groups(b, appeared, o);
            var rm = Groups(b, removed, o);
            var cand = new List<(int F, int T, double D)>();
            for (int fi = 0; fi < rm.Count; fi++)
                for (int ti = 0; ti < ap.Count; ti++)
                {
                    var f = rm[fi];
                    var t = ap[ti];
                    double ratio = Math.Min(f.AreaM2, t.AreaM2) / Math.Max(f.AreaM2, t.AreaM2);
                    if (ratio >= o.MoveSizeRatio)
                    {
                        double dx = (f.MinX + f.MaxX) / 2 - (t.MinX + t.MaxX) / 2, dz = (f.MinZ + f.MaxZ) / 2 - (t.MinZ + t.MaxZ) / 2;
                        cand.Add((fi, ti, Math.Sqrt(dx * dx + dz * dz)));
                    }
                }
            var usedF = new HashSet<int>();
            var usedT = new HashSet<int>();
            var r = new RoomChanges();
            foreach (var m in cand.OrderBy(c => c.D)) // stable, as Array.prototype.sort
            {
                if (usedF.Contains(m.F) || usedT.Contains(m.T)) continue;
                usedF.Add(m.F);
                usedT.Add(m.T);
                r.Moved.Add(new Move { From = rm[m.F], To = ap[m.T], DistanceM = m.D });
            }
            for (int i = 0; i < ap.Count; i++) if (!usedT.Contains(i)) r.Appeared.Add(ap[i]);
            for (int i = 0; i < rm.Count; i++) if (!usedF.Contains(i)) r.Removed.Add(rm[i]);
            r.ComparedShare = (double)compared / b.Cells.Length;
            return r;
        }

        private static bool Known(byte v) => v == RoomGeometry.Free || v == RoomGeometry.Obstacle;

        private static byte CellAt(RoomGeometry.FloorGrid g, double x, double z)
        {
            int i = (int)Math.Floor((x - g.X0) / g.CellM), j = (int)Math.Floor((z - g.Z0) / g.CellM);
            return i >= 0 && j >= 0 && i < g.Cols && j < g.Rows ? g.Cells[j * g.Cols + i] : RoomGeometry.Unknown;
        }

        private static List<Change> Groups(RoomGeometry.FloorGrid g, bool[] mark, Options o)
        {
            var seen = new bool[mark.Length];
            var outList = new List<Change>();
            var stack = new Stack<int>();
            for (int s = 0; s < mark.Length; s++)
            {
                if (!mark[s] || seen[s]) continue;
                stack.Push(s);
                seen[s] = true;
                int n = 0, i0 = int.MaxValue, i1 = int.MinValue, j0 = int.MaxValue, j1 = int.MinValue;
                while (stack.Count > 0)
                {
                    int k = stack.Pop();
                    int i = k % g.Cols, j = k / g.Cols;
                    n++;
                    i0 = Math.Min(i0, i); i1 = Math.Max(i1, i); j0 = Math.Min(j0, j); j1 = Math.Max(j1, j);
                    for (int dj = -1; dj <= 1; dj++)
                        for (int di = -1; di <= 1; di++)
                        {
                            int ni = i + di, nj = j + dj;
                            if (ni < 0 || nj < 0 || ni >= g.Cols || nj >= g.Rows) continue;
                            int nk = nj * g.Cols + ni;
                            if (mark[nk] && !seen[nk]) { seen[nk] = true; stack.Push(nk); }
                        }
                }
                double area = n * g.CellM * g.CellM;
                if (area < o.MinAreaM2 || i1 - i0 + 1 < o.MinCells || j1 - j0 + 1 < o.MinCells) continue;
                outList.Add(new Change { MinX = g.X0 + i0 * g.CellM, MinZ = g.Z0 + j0 * g.CellM, MaxX = g.X0 + (i1 + 1) * g.CellM, MaxZ = g.Z0 + (j1 + 1) * g.CellM, AreaM2 = area });
            }
            return outList;
        }
    }
}
