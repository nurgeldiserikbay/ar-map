using System;
using System.Collections.Generic;

namespace ArMap.Sdk
{
    /// <summary>
    /// Live comparison of the native tracker with an outside reference on the same frames, e.g. ARCore on a phone
    /// that has it: the reference lives in its own world (where ARCore started), the tracker in the marker-defined
    /// map, so camera centres are compared after the best rigid fit of one onto the other (Horn's method, over all
    /// pairs so far: the absolute trajectory error of SLAM benchmarks). <see cref="Scale"/> is the similarity scale
    /// of the same fit, map metres per reference metre: 1 means the tracker's metres are right. The same measure as
    /// core/tools/tracker_replay on a recording with "gtFrame":"world". Engine-free; one thread at a time.
    /// </summary>
    public sealed class ReferenceComparison
    {
        /// <summary>Pairs kept; past this every other one is dropped (the fit keeps the whole walk, thinner).</summary>
        public int MaxPairs = 4000;
        /// <summary>The reference must have moved this much (RMS about its mean, metres) before a fit is made.</summary>
        public double MinSpreadM = 0.05;

        private readonly List<V3> _map = new List<V3>();
        private readonly List<V3> _world = new List<V3>();

        public int Pairs => _map.Count;
        public bool HasFit { get; private set; }
        /// <summary>Best rigid map_from_world of the last <see cref="Refit"/>.</summary>
        public RigidPose MapFromWorld { get; private set; } = new RigidPose(new V3(0, 0, 0), Q4.Identity);
        /// <summary>Similarity scale of the last fit (map metres per reference metre); NaN before one.</summary>
        public double Scale { get; private set; } = double.NaN;
        /// <summary>RMS distance of all pairs after the last fit, metres; NaN before one.</summary>
        public double RmsM { get; private set; } = double.NaN;
        /// <summary>Distance of the newest pair under the last fit, metres; NaN before one.</summary>
        public double LastErrorM { get; private set; } = double.NaN;

        /// <summary>One frame where both have a camera: the tracker's centre (map) and the reference's (its world).</summary>
        public void Add(V3 trackerCentreMap, V3 referenceCentreWorld)
        {
            if (!trackerCentreMap.IsFinite || !referenceCentreWorld.IsFinite) return;
            _map.Add(trackerCentreMap);
            _world.Add(referenceCentreWorld);
            if (_map.Count > Math.Max(16, MaxPairs))
            {
                int w = 0;
                for (int i = 0; i < _map.Count; i += 2, w++) { _map[w] = _map[i]; _world[w] = _world[i]; }
                _map.RemoveRange(w, _map.Count - w);
                _world.RemoveRange(w, _world.Count - w);
            }
            if (HasFit) LastErrorM = (MapFromWorld.Apply(referenceCentreWorld) - trackerCentreMap).Length;
        }

        /// <summary>Fit again over all pairs. False (and no fit) until the reference has moved enough.</summary>
        public bool Refit()
        {
            if (!FitRigid(_world, _map, MinSpreadM, out var T, out double s)) return HasFit = false;
            MapFromWorld = T;
            Scale = s;
            double sum = 0;
            for (int i = 0; i < _map.Count; i++)
            {
                double d = (T.Apply(_world[i]) - _map[i]).Length;
                sum += d * d;
            }
            RmsM = Math.Sqrt(sum / _map.Count);
            LastErrorM = (T.Apply(_world[_world.Count - 1]) - _map[_map.Count - 1]).Length;
            return HasFit = true;
        }

        /// <summary>A reference-world point in the map, under the last fit.</summary>
        public V3 InMap(V3 world) => MapFromWorld.Apply(world);

        public void Clear()
        {
            _map.Clear();
            _world.Clear();
            HasFit = false;
            MapFromWorld = new RigidPose(new V3(0, 0, 0), Q4.Identity);
            Scale = RmsM = LastErrorM = double.NaN;
        }

        /// <summary>
        /// Best rigid <paramref name="toFromFrom"/> taking <paramref name="from"/>[i] onto <paramref name="to"/>[i]
        /// (least squares, Horn 1987), and the similarity scale of the same rotation. False when there are fewer than
        /// 3 pairs or <paramref name="from"/> spreads less than <paramref name="minSpreadM"/> (RMS about its mean).
        /// </summary>
        public static bool FitRigid(IReadOnlyList<V3> from, IReadOnlyList<V3> to, double minSpreadM, out RigidPose toFromFrom, out double scale)
        {
            toFromFrom = new RigidPose(new V3(0, 0, 0), Q4.Identity);
            scale = double.NaN;
            int n = Math.Min(from.Count, to.Count);
            if (n < 3) return false;
            double ax = 0, ay = 0, az = 0, bx = 0, by = 0, bz = 0;
            for (int i = 0; i < n; i++)
            {
                ax += from[i].X; ay += from[i].Y; az += from[i].Z;
                bx += to[i].X; by += to[i].Y; bz += to[i].Z;
            }
            ax /= n; ay /= n; az /= n; bx /= n; by /= n; bz /= n;
            double sxx = 0, sxy = 0, sxz = 0, syx = 0, syy = 0, syz = 0, szx = 0, szy = 0, szz = 0, va = 0;
            for (int i = 0; i < n; i++)
            {
                double px = from[i].X - ax, py = from[i].Y - ay, pz = from[i].Z - az;
                double qx = to[i].X - bx, qy = to[i].Y - by, qz = to[i].Z - bz;
                sxx += px * qx; sxy += px * qy; sxz += px * qz;
                syx += py * qx; syy += py * qy; syz += py * qz;
                szx += pz * qx; szy += pz * qy; szz += pz * qz;
                va += px * px + py * py + pz * pz;
            }
            if (!(va / n >= minSpreadM * minSpreadM) || va < 1e-12) return false;
            var N = new double[16]
            {
                sxx + syy + szz, syz - szy, szx - sxz, sxy - syx,
                syz - szy, sxx - syy - szz, sxy + syx, szx + sxz,
                szx - sxz, sxy + syx, -sxx + syy - szz, syz + szy,
                sxy - syx, szx + sxz, syz + szy, -sxx - syy + szz,
            };
            var e = TopEigenvector4(N);  // (w, x, y, z)
            double qn = Math.Sqrt(e[0] * e[0] + e[1] * e[1] + e[2] * e[2] + e[3] * e[3]);
            var q = new Q4(e[1] / qn, e[2] / qn, e[3] / qn, e[0] / qn);
            if (q.W < 0) q = new Q4(-q.X, -q.Y, -q.Z, -q.W);
            double num = 0;
            for (int i = 0; i < n; i++)
            {
                var r = q.Rotate(new V3(from[i].X - ax, from[i].Y - ay, from[i].Z - az));
                num += r.X * (to[i].X - bx) + r.Y * (to[i].Y - by) + r.Z * (to[i].Z - bz);
            }
            scale = num / va;
            var ra = q.Rotate(new V3(ax, ay, az));
            toFromFrom = new RigidPose(new V3(bx - ra.X, by - ra.Y, bz - ra.Z), q);
            return true;
        }

        /// <summary>Eigenvector of the largest eigenvalue of a symmetric 4×4 matrix (row-major; cyclic Jacobi, A is overwritten).</summary>
        private static double[] TopEigenvector4(double[] A)
        {
            var V = new double[16] { 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 };
            for (int sweep = 0; sweep < 50; sweep++)
            {
                double off = 0;
                for (int p = 0; p < 4; p++)
                    for (int q = p + 1; q < 4; q++) off += A[p * 4 + q] * A[p * 4 + q];
                if (off < 1e-30) break;
                for (int p = 0; p < 4; p++)
                    for (int q = p + 1; q < 4; q++)
                    {
                        double apq = A[p * 4 + q];
                        if (Math.Abs(apq) < 1e-300) continue;
                        double th = (A[q * 4 + q] - A[p * 4 + p]) / (2 * apq);
                        double t = (th >= 0 ? 1 : -1) / (Math.Abs(th) + Math.Sqrt(th * th + 1));
                        double c = 1 / Math.Sqrt(t * t + 1), s = t * c;
                        for (int k = 0; k < 4; k++)
                        {
                            double akp = A[k * 4 + p], akq = A[k * 4 + q];
                            A[k * 4 + p] = c * akp - s * akq;
                            A[k * 4 + q] = s * akp + c * akq;
                        }
                        for (int k = 0; k < 4; k++)
                        {
                            double apk = A[p * 4 + k], aqk = A[q * 4 + k];
                            A[p * 4 + k] = c * apk - s * aqk;
                            A[q * 4 + k] = s * apk + c * aqk;
                        }
                        for (int k = 0; k < 4; k++)
                        {
                            double vkp = V[k * 4 + p], vkq = V[k * 4 + q];
                            V[k * 4 + p] = c * vkp - s * vkq;
                            V[k * 4 + q] = s * vkp + c * vkq;
                        }
                    }
            }
            int best = 0;
            for (int i = 1; i < 4; i++) if (A[i * 4 + i] > A[best * 4 + best]) best = i;
            return new[] { V[best], V[4 + best], V[8 + best], V[12 + best] };
        }
    }
}
