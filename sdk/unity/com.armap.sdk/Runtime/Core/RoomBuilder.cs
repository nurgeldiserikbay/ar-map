using System;
using System.Collections.Generic;

namespace ArMap.Sdk
{
    /// <summary>
    /// Builds room geometry (room-geometry-v0) from the tracker's sparse map points: floor and ceiling heights,
    /// walls (vertical planes), furniture boxes and a free-floor grid, all in the map frame (right-handed, +Y up,
    /// metres). Engine-free port of prototypes/visual-tracking src/room-geometry.ts buildRoomGeometry, checked
    /// against sdk/vectors/room-build-v0.json. Sparse points exist only where the picture has texture, so
    /// everything is "what was seen", never a claim about what was not. Deterministic (seeded RANSAC).
    /// </summary>
    public static class RoomBuilder
    {
        /// <summary>A map point (landmark) in the map frame; Seen = frames it was seen in (negative: unknown, counts as reliable).</summary>
        public readonly struct MapPoint
        {
            public readonly V3 X;
            public readonly int Seen;
            public MapPoint(V3 x, int seen = -1) { X = x; Seen = seen; }
        }

        /// <summary>Same defaults as RoomGeometryOptions in room-geometry.ts.</summary>
        public sealed class Options
        {
            /// <summary>Known floor height (marker on the floor: 0); refined from the points near it. Null = estimate.</summary>
            public double? FloorY;
            public int MinSeen = 3;
            public double CellM = 0.1;
            public double PlaneTolM = 0.03;
            public double WallMinSpanM = 0.6;
            public int WallMinPoints = 15;
            public double WallMaxGapM = 0.8;
            public double WallMinTopM = 1.0;
            public double ObstacleMinH = 0.2;
            public double ObstacleMaxH = 1.9;
            public int ObstacleCellPoints = 1;
            public double ObstacleLinkM = 0.25;
            public int ObstacleMinPoints = 8;
            public double FloorReachM = 0.3;
            public double WallBandM = 0.12;
            public double ObstacleMinTopM = 0.25;
            public uint Seed = 1;
        }

        public static RoomGeometry Build(IReadOnlyList<MapPoint> input, Options o = null)
        {
            if (input == null) throw new ArgumentNullException(nameof(input));
            o = o ?? new Options();
            if (!(o.CellM > 0)) throw new SdkException(SdkErrorCode.InvalidArgument, "room builder: cellM", false);
            var pts = new List<V3>();
            foreach (var p in input)
                if ((p.Seen < 0 ? o.MinSeen : p.Seen) >= o.MinSeen && p.X.IsFinite) pts.Add(p.X);
            var g = new RoomGeometry { PointsUsed = pts.Count, PointsTotal = input.Count };
            if (pts.Count < 10) return g;
            var ys = new double[pts.Count];
            for (int i = 0; i < ys.Length; i++) ys[i] = pts[i].Y;

            // Floor and ceiling.
            double minPeak = Math.Max(12, 0.04 * pts.Count);
            var peaks = HeightPeaks(ys, minPeak);
            double? floorGuess = o.FloorY ?? (peaks.Count > 0 ? peaks[0].Y : (double?)null);
            (double y, int n)? floor = floorGuess == null ? null : RefinePlaneY(ys, floorGuess.Value, o.FloorY != null ? 0.06 : o.PlaneTolM);
            if (floor != null && floor.Value.n < 5) floor = null;
            double fy = floor?.y ?? Quantile(ys, 0.02);
            (double y, int n)? ceiling = null;
            for (int i = peaks.Count - 1; i >= 0; i--)
                if (peaks[i].Y > fy + 1.8) { ceiling = RefinePlaneY(ys, peaks[i].Y, o.PlaneTolM); break; }
            double cy = ceiling?.y ?? double.PositiveInfinity;
            if (floor != null) { g.FloorY = floor.Value.y; g.FloorPoints = floor.Value.n; }
            if (ceiling != null) { g.CeilingY = ceiling.Value.y; g.CeilingPoints = ceiling.Value.n; }
            var floorAt = new LocalFloor(pts, fy, o.PlaneTolM);
            bool IsFloor(V3 p) => Math.Abs(p.Y - floorAt.At(p.X, p.Z)) < o.PlaneTolM * 1.5;
            bool IsCeil(V3 p) => Math.Abs(p.Y - cy) < o.PlaneTolM * 1.5;

            // Walls: sequential RANSAC of vertical planes (lines in x, z) on points between floor and ceiling.
            var rng = new Mulberry32(o.Seed);
            var rest = new List<int>();
            for (int i = 0; i < pts.Count; i++) if (!IsFloor(pts[i]) && !IsCeil(pts[i])) rest.Add(i);
            for (int w = 0; w < 12 && rest.Count >= o.WallMinPoints; w++)
            {
                int m = rest.Count;
                var rx = new double[m];
                var rz = new double[m];
                for (int i = 0; i < m; i++) { rx[i] = pts[rest[i]].X; rz[i] = pts[rest[i]].Z; }
                bool have = false;
                double bnx = 0, bnz = 0, bd = 0;
                int bcount = 0;
                for (int it = 0; it < 300; it++)
                {
                    int ia = (int)Math.Floor(rng.Next() * m);
                    int ib = (int)Math.Floor(rng.Next() * m);
                    double dx = rx[ib] - rx[ia], dz = rz[ib] - rz[ia];
                    double len = Math.Sqrt(dx * dx + dz * dz);
                    if (len < 0.2) continue;
                    double nx = -dz / len, nz = dx / len;
                    double d0 = nx * rx[ia] + nz * rz[ia];
                    int count = 0;
                    for (int i = 0; i < m; i++) if (Math.Abs(nx * rx[i] + nz * rz[i] - d0) < o.PlaneTolM) count++;
                    if (!have || count > bcount) { have = true; bnx = nx; bnz = nz; bd = d0; bcount = count; }
                }
                var inl = new List<int>();
                if (have) foreach (int k in rest) if (Math.Abs(bnx * pts[k].X + bnz * pts[k].Z - bd) < o.PlaneTolM) inl.Add(k);
                if (!have || inl.Count < o.WallMinPoints) break;
                // Least-squares refit (2D line through the inliers' centroid, principal direction).
                double mx = 0, mz = 0;
                foreach (int k in inl) mx += pts[k].X;
                mx /= inl.Count;
                foreach (int k in inl) mz += pts[k].Z;
                mz /= inl.Count;
                double sxx = 0, sxz = 0, szz = 0;
                foreach (int k in inl)
                {
                    double ax = pts[k].X - mx, az = pts[k].Z - mz;
                    sxx += ax * ax;
                    sxz += ax * az;
                    szz += az * az;
                }
                double ang = 0.5 * Math.Atan2(2 * sxz, sxx - szz);
                double dirX = Math.Cos(ang), dirZ = Math.Sin(ang);
                double wnx = -dirZ, wnz = dirX;
                double d = wnx * mx + wnz * mz;
                if (d > 0) { wnx = -wnx; wnz = -wnz; d = -d; } // normal towards the origin (into the room)
                // A wall is continuous along its line: keep the longest run of inliers without a gap over WallMaxGapM.
                var order = new List<(int k, double s, int i)>(inl.Count);
                for (int i = 0; i < inl.Count; i++) order.Add((inl[i], dirX * (pts[inl[i]].X - mx) + dirZ * (pts[inl[i]].Z - mz), i));
                order.Sort((a, b) => a.s != b.s ? a.s.CompareTo(b.s) : a.i.CompareTo(b.i)); // stable, as Array.prototype.sort
                int runFrom = 0, runTo = 0;
                for (int i = 1, start = 0; i <= order.Count; i++)
                {
                    if (i == order.Count || order[i].s - order[i - 1].s > o.WallMaxGapM)
                    {
                        if (i - start > runTo - runFrom) { runFrom = start; runTo = i; }
                        start = i;
                    }
                }
                int segN = runTo - runFrom;
                var used = new HashSet<int>();
                if (segN >= o.WallMinPoints) for (int i = runFrom; i < runTo; i++) used.Add(order[i].k);
                else foreach (int k in inl) used.Add(k);
                rest.RemoveAll(used.Contains);
                if (segN < o.WallMinPoints) continue;
                var along = new double[segN];
                var wy = new double[segN];
                for (int i = 0; i < segN; i++) { along[i] = order[runFrom + i].s; wy[i] = pts[order[runFrom + i].k].Y; }
                double s0 = Quantile(along, 0.02), s1 = Quantile(along, 0.98);
                double yMax = Quantile(wy, 0.98);
                if (s1 - s0 < o.WallMinSpanM || yMax - fy < o.WallMinTopM) continue; // furniture side, clutter
                double ss = 0;
                for (int i = 0; i < segN; i++)
                {
                    var p = pts[order[runFrom + i].k];
                    double e = wnx * p.X + wnz * p.Z - d;
                    ss += e * e;
                }
                g.Walls.Add(new RoomGeometry.Wall
                {
                    NormalX = wnx, NormalZ = wnz, D = d,
                    FromX = mx + dirX * s0, FromZ = mz + dirZ * s0, ToX = mx + dirX * s1, ToZ = mz + dirZ * s1,
                    YMin = Quantile(wy, 0.02), YMax = yMax, Points = segN, RmsM = Math.Sqrt(ss / segN),
                });
            }
            // One wall seen twice (map noise splits it): merge planes within 10° and 15 cm.
            StableSort(g.Walls, (a, b) => b.Points.CompareTo(a.Points));
            double cos10 = Math.Cos(10 * Math.PI / 180);
            for (int i = 0; i < g.Walls.Count; i++)
                for (int j = g.Walls.Count - 1; j > i; j--)
                {
                    var a = g.Walls[i];
                    var b = g.Walls[j];
                    if (a.NormalX * b.NormalX + a.NormalZ * b.NormalZ < cos10 || Math.Abs(a.D - b.D) > 0.15) continue;
                    double ux = a.NormalZ, uz = -a.NormalX;
                    var ends = new List<(double x, double z)> { (a.FromX, a.FromZ), (a.ToX, a.ToZ), (b.FromX, b.FromZ), (b.ToX, b.ToZ) };
                    StableSort(ends, (p, q) => (ux * p.x + uz * p.z).CompareTo(ux * q.x + uz * q.z));
                    double off0 = a.NormalX * ends[0].x + a.NormalZ * ends[0].z - a.D;
                    double off3 = a.NormalX * ends[3].x + a.NormalZ * ends[3].z - a.D;
                    a.FromX = ends[0].x - a.NormalX * off0; a.FromZ = ends[0].z - a.NormalZ * off0;
                    a.ToX = ends[3].x - a.NormalX * off3; a.ToZ = ends[3].z - a.NormalZ * off3;
                    a.YMin = Math.Min(a.YMin, b.YMin);
                    a.YMax = Math.Max(a.YMax, b.YMax);
                    a.Points += b.Points;
                    g.Walls.RemoveAt(j);
                }
            bool BehindWall(double x, double z, double margin)
            {
                foreach (var w in g.Walls) if (w.NormalX * x + w.NormalZ * z - w.D < -margin) return true;
                return false;
            }
            bool OnWall(V3 p)
            {
                foreach (var w in g.Walls) if (w.NormalX * p.X + w.NormalZ * p.Z - w.D < o.WallBandM) return true;
                return false;
            }

            // Grid over the seen area.
            double minX = double.PositiveInfinity, maxX = double.NegativeInfinity, minZ = double.PositiveInfinity, maxZ = double.NegativeInfinity;
            foreach (var p in pts) { minX = Math.Min(minX, p.X); maxX = Math.Max(maxX, p.X); minZ = Math.Min(minZ, p.Z); maxZ = Math.Max(maxZ, p.Z); }
            double cell = o.CellM;
            double x0 = Math.Floor(minX / cell) * cell, z0 = Math.Floor(minZ / cell) * cell;
            int cols = (int)Math.Min(400, Math.Ceiling((maxX - x0) / cell) + 1);
            int rows = (int)Math.Min(400, Math.Ceiling((maxZ - z0) / cell) + 1);
            int Idx(double x, double z)
            {
                double i = Math.Floor((x - x0) / cell), j = Math.Floor((z - z0) / cell);
                return i >= 0 && j >= 0 && i < cols && j < rows ? (int)j * cols + (int)i : -1;
            }
            int nCells = cols * rows;
            var floorSeen = new byte[nCells];
            var occ = new int[nCells];
            var occPts = new List<V3>[nCells];
            foreach (var p in pts)
            {
                int k = Idx(p.X, p.Z);
                if (k < 0) continue;
                double h = p.Y - floorAt.At(p.X, p.Z);
                if (IsFloor(p)) floorSeen[k] = 1;
                else if (h > o.ObstacleMinH && h < o.ObstacleMaxH && !OnWall(p) && !BehindWall(p.X, p.Z, o.PlaneTolM))
                {
                    occ[k]++;
                    (occPts[k] ?? (occPts[k] = new List<V3>())).Add(p);
                }
            }

            // Obstacles: occupied cells joined within ObstacleLinkM.
            bool IsOcc(int k) => occ[k] >= o.ObstacleCellPoints;
            int link = Math.Max(1, (int)JsRound(o.ObstacleLinkM / cell));
            var label = new int[nCells];
            for (int k = 0; k < nCells; k++) label[k] = -1;
            var stack = new Stack<int>();
            for (int k = 0; k < nCells; k++)
            {
                if (!IsOcc(k) || label[k] >= 0) continue;
                var comp = new List<int>();
                stack.Push(k);
                label[k] = k;
                while (stack.Count > 0)
                {
                    int q = stack.Pop();
                    comp.Add(q);
                    int qi = q % cols, qj = q / cols;
                    for (int dj = -link; dj <= link; dj++)
                        for (int di = -link; di <= link; di++)
                        {
                            int i = qi + di, j = qj + dj;
                            if (i < 0 || j < 0 || i >= cols || j >= rows || di * di + dj * dj > link * link) continue;
                            int nk = j * cols + i;
                            if (label[nk] < 0 && IsOcc(nk)) { label[nk] = k; stack.Push(nk); }
                        }
                }
                var ps = new List<V3>();
                foreach (int q in comp) if (occPts[q] != null) ps.AddRange(occPts[q]);
                var heights = new double[ps.Count];
                for (int i = 0; i < ps.Count; i++) heights[i] = ps[i].Y - floorAt.At(ps[i].X, ps[i].Z);
                if (ps.Count < o.ObstacleMinPoints || Quantile(heights, 0.95) < o.ObstacleMinTopM)
                {
                    foreach (int q in comp) occ[q] = 0;
                    continue;
                }
                double bx = double.PositiveInfinity, bX = double.NegativeInfinity, bz = double.PositiveInfinity, bZ = double.NegativeInfinity;
                foreach (var p in ps) { bx = Math.Min(bx, p.X); bX = Math.Max(bX, p.X); bz = Math.Min(bz, p.Z); bZ = Math.Max(bZ, p.Z); }
                double baseY = floorAt.At((bx + bX) / 2, (bz + bZ) / 2);
                g.Obstacles.Add(new RoomGeometry.Box { Min = new V3(bx, baseY, bz), Max = new V3(bX, baseY + Quantile(heights, 0.95), bZ), Points = ps.Count });
            }

            // Sparse floor points: a cell is seen floor when a floor point is within FloorReachM.
            {
                int reach = (int)JsRound(o.FloorReachM / cell);
                var src = (byte[])floorSeen.Clone();
                for (int j = 0; j < rows; j++)
                    for (int i = 0; i < cols; i++)
                    {
                        if (src[j * cols + i] == 0) continue;
                        for (int dj = -reach; dj <= reach; dj++)
                            for (int di = -reach; di <= reach; di++)
                            {
                                int a = i + di, b = j + dj;
                                if (a >= 0 && b >= 0 && a < cols && b < rows && di * di + dj * dj <= reach * reach) floorSeen[b * cols + a] = 1;
                            }
                    }
            }
            // Cells: obstacle, outside the walls, free floor (seen), unknown.
            var cells = new byte[nCells];
            for (int j = 0; j < rows; j++)
                for (int i = 0; i < cols; i++)
                {
                    int k = j * cols + i;
                    double x = x0 + (i + 0.5) * cell, z = z0 + (j + 0.5) * cell;
                    if (IsOcc(k)) cells[k] = RoomGeometry.Obstacle;
                    else if (BehindWall(x, z, 0)) cells[k] = RoomGeometry.Outside;
                    else if (floorSeen[k] != 0) cells[k] = RoomGeometry.Free;
                }
            // Obstacle boxes cover their whole footprint, not only cells with points.
            foreach (var ob in g.Obstacles)
                for (double z = ob.Min.Z; z <= ob.Max.Z + 1e-9; z += cell)
                    for (double x = ob.Min.X; x <= ob.Max.X + 1e-9; x += cell)
                    {
                        int k = Idx(x, z);
                        if (k >= 0) cells[k] = RoomGeometry.Obstacle;
                    }
            g.Grid = new RoomGeometry.FloorGrid { CellM = cell, X0 = x0, Z0 = z0, Cols = cols, Rows = rows, Cells = cells };
            return g;
        }

        /// <summary>JavaScript Math.round (halves towards +infinity).</summary>
        internal static double JsRound(double x) => Math.Floor(x + 0.5);

        internal static double Quantile(double[] xs, double q)
        {
            if (xs.Length == 0) return double.NaN;
            var s = (double[])xs.Clone();
            Array.Sort(s);
            return s[(int)Math.Min(s.Length - 1, Math.Max(0, JsRound(q * (s.Length - 1))))];
        }

        private static void StableSort<T>(List<T> list, Comparison<T> cmp)
        {
            var idx = new List<(T v, int i)>(list.Count);
            for (int i = 0; i < list.Count; i++) idx.Add((list[i], i));
            idx.Sort((a, b) => { int c = cmp(a.v, b.v); return c != 0 ? c : a.i.CompareTo(b.i); });
            for (int i = 0; i < list.Count; i++) list[i] = idx[i].v;
        }

        /// <summary>Horizontal planes: peaks of the height histogram (2 cm bins, smoothed).</summary>
        private static List<(double Y, double Count)> HeightPeaks(double[] ys, double minCount)
        {
            var peaks = new List<(double Y, double Count)>();
            if (ys.Length == 0) return peaks;
            const double bin = 0.02;
            double lo = double.PositiveInfinity, hi = double.NegativeInfinity;
            foreach (var y in ys) { lo = Math.Min(lo, y); hi = Math.Max(hi, y); }
            int n = (int)Math.Floor((hi - lo) / bin) + 1;
            var h = new double[n];
            foreach (var y in ys) h[(int)Math.Floor((y - lo) / bin)] += 1;
            var s = new double[n];
            for (int i = 0; i < n; i++) s[i] = (i > 0 ? h[i - 1] : 0) + h[i] + (i + 1 < n ? h[i + 1] : 0);
            for (int i = 0; i < n; i++)
            {
                if (s[i] < minCount) continue;
                if (s[i] < (i > 0 ? s[i - 1] : 0) || s[i] < (i + 1 < n ? s[i + 1] : 0)) continue;
                if (peaks.Count > 0 && i - JsRound((peaks[peaks.Count - 1].Y - lo) / bin) < 3) continue;
                peaks.Add((lo + (i + 0.5) * bin, s[i]));
            }
            return peaks;
        }

        /// <summary>Points within tol of a horizontal plane near y0: refined height (median) and count.</summary>
        private static (double y, int n)? RefinePlaneY(double[] ys, double y0, double tol)
        {
            var near = new List<double>();
            foreach (var y in ys) if (Math.Abs(y - y0) < tol) near.Add(y);
            return near.Count > 0 ? (Quantile(near.ToArray(), 0.5), near.Count) : ((double, int)?)null;
        }

        /// <summary>
        /// Local floor height: for each 0.5 m cell, the lowest height band (2 cm bins) with at least 3 points among
        /// the points within 0.75 m that are no more than 0.35 m above the global floor; else the global floor.
        /// </summary>
        private sealed class LocalFloor
        {
            private const double C = 0.5;
            private readonly List<V3> _cand = new List<V3>();
            private readonly double _fy, _tol;
            private readonly Dictionary<(long, long), double> _cache = new Dictionary<(long, long), double>();

            public LocalFloor(List<V3> pts, double fy, double tol)
            {
                _fy = fy;
                _tol = tol;
                foreach (var p in pts) if (p.Y > fy - 0.2 && p.Y < fy + 0.35) _cand.Add(p);
            }

            public double At(double x, double z)
            {
                long i = (long)Math.Floor(x / C), j = (long)Math.Floor(z / C);
                if (_cache.TryGetValue((i, j), out var hit)) return hit;
                double cx = (i + 0.5) * C, cz = (j + 0.5) * C;
                var ys = new List<double>();
                foreach (var p in _cand)
                {
                    double dx = p.X - cx, dz = p.Z - cz;
                    if (Math.Sqrt(dx * dx + dz * dz) < 0.75) ys.Add(p.Y);
                }
                double y = _fy;
                if (ys.Count >= 3)
                {
                    double lo = _fy - 0.2;
                    var bins = new int[28];
                    foreach (var v in ys) bins[(int)Math.Min(27, Math.Max(0, Math.Floor((v - lo) / 0.02)))] += 1;
                    for (int b = 0; b < 28; b++)
                    {
                        int n = (b > 0 ? bins[b - 1] : 0) + bins[b] + (b + 1 < 28 ? bins[b + 1] : 0);
                        if (n < 3) continue;
                        double mid = lo + (b + 0.5) * 0.02;
                        var band = new List<double>();
                        foreach (var v in ys) if (Math.Abs(v - mid) < Math.Max(_tol, 0.03)) band.Add(v);
                        y = band.Count > 0 ? Quantile(band.ToArray(), 0.5) : mid;
                        break;
                    }
                }
                _cache[(i, j)] = y;
                return y;
            }
        }

        /// <summary>mulberry32, as rng() in room-geometry.ts.</summary>
        private sealed class Mulberry32
        {
            private uint _a;
            public Mulberry32(uint seed) { _a = seed; }
            public double Next()
            {
                unchecked
                {
                    _a += 0x6d2b79f5u;
                    uint t = _a;
                    t = (t ^ (t >> 15)) * (t | 1u);
                    t ^= t + (t ^ (t >> 7)) * (t | 61u);
                    return (t ^ (t >> 14)) / 4294967296.0;
                }
            }
        }
    }

    /// <summary>Short numeric room summary (port of room-summary.ts): what can be checked against a tape measure.</summary>
    public sealed class RoomSummary
    {
        public sealed class WallInfo { public double NormalX, NormalZ, D, LengthM, TopM, RmsCm; public int Points; }
        public sealed class ObstacleInfo { public double SizeX, SizeY, SizeZ, CentreX, CentreZ; public int Points; }

        public int PointsUsed, PointsTotal;
        public double? FloorY;
        /// <summary>Ceiling height above the floor, m.</summary>
        public double? HeightM;
        public readonly List<WallInfo> Walls = new List<WallInfo>();
        /// <summary>Distances between opposite (anti-parallel within 10°) walls, m, ascending: the room's width and length.</summary>
        public readonly List<double> SpansM = new List<double>();
        public readonly List<ObstacleInfo> Obstacles = new List<ObstacleInfo>();
        /// <summary>Shares of the grid area (free, obstacle, outside, unknown) and the grid area, m²; all 0 without a grid.</summary>
        public bool HasGrid;
        public double Free, Obstacle, Outside, Unknown, AreaM2;

        private static double R3(double x) => RoomBuilder.JsRound(x * 1000) / 1000;

        public static RoomSummary Of(RoomGeometry g)
        {
            if (g == null) throw new ArgumentNullException(nameof(g));
            var s = new RoomSummary { PointsUsed = g.PointsUsed, PointsTotal = g.PointsTotal };
            foreach (var w in g.Walls)
                s.Walls.Add(new WallInfo
                {
                    NormalX = R3(w.NormalX), NormalZ = R3(w.NormalZ), D = R3(w.D),
                    LengthM = R3(Math.Sqrt((w.ToX - w.FromX) * (w.ToX - w.FromX) + (w.ToZ - w.FromZ) * (w.ToZ - w.FromZ))),
                    TopM = R3(w.YMax - (g.FloorY ?? 0)),
                    RmsCm = RoomBuilder.JsRound(w.RmsM * 1000) / 10,
                    Points = w.Points,
                });
            double cos10 = Math.Cos(10 * Math.PI / 180);
            for (int i = 0; i < g.Walls.Count; i++)
                for (int j = i + 1; j < g.Walls.Count; j++)
                {
                    var a = g.Walls[i];
                    var b = g.Walls[j];
                    if (a.NormalX * b.NormalX + a.NormalZ * b.NormalZ < -cos10) s.SpansM.Add(R3(Math.Abs(a.D + b.D)));
                }
            s.SpansM.Sort();
            if (g.FloorY != null) s.FloorY = R3(g.FloorY.Value);
            if (g.FloorY != null && g.CeilingY != null) s.HeightM = R3(g.CeilingY.Value - g.FloorY.Value);
            foreach (var o in g.Obstacles)
                s.Obstacles.Add(new ObstacleInfo
                {
                    SizeX = R3(o.Max.X - o.Min.X), SizeY = R3(o.Max.Y - o.Min.Y), SizeZ = R3(o.Max.Z - o.Min.Z),
                    CentreX = R3((o.Max.X + o.Min.X) / 2), CentreZ = R3((o.Max.Z + o.Min.Z) / 2),
                    Points = o.Points,
                });
            if (g.Grid != null)
            {
                int n = g.Grid.Cells.Length;
                var count = new int[4];
                foreach (var c in g.Grid.Cells) count[c == RoomGeometry.Free ? 1 : c == RoomGeometry.Obstacle ? 2 : c == RoomGeometry.Outside ? 3 : 0]++;
                double Share(int k) => RoomBuilder.JsRound((double)count[k] / Math.Max(1, n) * 1000) / 1000;
                s.HasGrid = true;
                s.Free = Share(1); s.Obstacle = Share(2); s.Outside = Share(3); s.Unknown = Share(0);
                s.AreaM2 = R3(n * g.Grid.CellM * g.Grid.CellM);
            }
            return s;
        }
    }
}
