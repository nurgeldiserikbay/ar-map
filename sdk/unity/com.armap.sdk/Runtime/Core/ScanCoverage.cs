using System;
using System.Collections.Generic;
using System.Linq;

namespace ArMap.Sdk
{
    /// <summary>
    /// Scan coverage and a "where to look next" hint for the first scan of a room. A saved map is
    /// found again only from views like the ones it was built from (similar viewing direction and
    /// distance), so coverage is counted over yaw sectors and, in each, near / far views.
    /// Input: camera views (cam_from_map rotation in CV axes + camera centre, map frame RH Y-up)
    /// and map / feature points. Exact port of prototypes/visual-tracking/src/scan-coverage.ts
    /// (golden vectors: sdk/vectors/scan-coverage-v0.json).
    /// </summary>
    public sealed class ScanCoverageOptions
    {
        /// <summary>Number of yaw sectors (45° each by default).</summary>
        public int Sectors = 8;
        /// <summary>Views needed before a sector counts as covered.</summary>
        public int MinViews = 2;
        /// <summary>Median depth (m) from which a view counts as "far".</summary>
        public double FarM = 2.2;
        /// <summary>Median depth below which a view counts as "near".</summary>
        public double NearM = 1.6;
        /// <summary>Points in view needed for a view to count.</summary>
        public int MinPoints = 10;
        /// <summary>Half field of view used to decide what a view looked at, as tangents.</summary>
        public double TanX = 0.6, TanY = 0.45;
    }

    /// <summary>A camera view: cam_from_map rotation (CV axes: x right, y down, z forward), row-major, and the camera centre in the map frame.</summary>
    public readonly struct CameraView
    {
        public readonly double[] R;
        public readonly V3 Center;
        public CameraView(double[] camFromMapR, V3 center)
        {
            if (camFromMapR == null || camFromMapR.Length != 9) throw new ArgumentException("camFromMapR must have 9 numbers");
            R = camFromMapR; Center = center;
        }
        /// <summary>Point in camera coordinates (CV).</summary>
        public V3 ToCamera(V3 p)
        {
            double x = p.X - Center.X, y = p.Y - Center.Y, z = p.Z - Center.Z;
            return new V3(R[0] * x + R[1] * y + R[2] * z, R[3] * x + R[4] * y + R[5] * z, R[6] * x + R[7] * y + R[8] * z);
        }
        /// <summary>Viewing direction in the map frame (third row of R).</summary>
        public V3 Forward => new V3(R[6], R[7], R[8]);
    }

    public sealed class SectorCoverage
    {
        /// <summary>Centre of the sector: yaw of the viewing direction, degrees; 0 = looking along map −Z, +90 = along +X.</summary>
        public double YawDeg;
        public int Views;
        public bool Near, Far;
    }

    public sealed class ScanCoverageResult
    {
        public List<SectorCoverage> Sectors = new List<SectorCoverage>();
        /// <summary>0..1: half for enough views in a sector, a quarter each for a near and a far view, averaged.</summary>
        public double Score;
    }

    public enum ScanHintKind { TurnLeft, TurnRight, StepBack, StepCloser, KeepLooking, Done }

    public struct ScanHint
    {
        public ScanHintKind Kind;
        /// <summary>Signed turn to the target sector, degrees (+ = right); 0 when no turn is needed.</summary>
        public double TurnDeg;
        /// <summary>Target sector (index into Sectors), or −1 when done.</summary>
        public int Sector;
    }

    public static class ScanCoverage
    {
        /// <summary>Yaw of a direction in degrees: 0 = −Z, +90 = +X, in (−180, 180].</summary>
        public static double YawDeg(V3 d) => Math.Atan2(d.X, -d.Z) * 180 / Math.PI;

        private static double Wrap(double a)
        {
            double x = ((a + 180) % 360 + 360) % 360 - 180;
            return x == -180 ? 180 : x;
        }

        // Math.round of JS: halves go up.
        private static int SectorOf(double yaw, int n)
        {
            double w = 360.0 / n;
            int r = (int)Math.Floor(yaw / w + 0.5);
            return ((r % n) + n) % n;
        }

        private static double? ViewDepth(CameraView v, IReadOnlyList<V3> points, ScanCoverageOptions o)
        {
            var z = new List<double>();
            foreach (var X in points)
            {
                var c = v.ToCamera(X);
                if (c.Z < 0.2) continue;
                if (Math.Abs(c.X / c.Z) > o.TanX || Math.Abs(c.Y / c.Z) > o.TanY) continue;
                z.Add(c.Z);
            }
            if (z.Count < o.MinPoints) return null;
            z.Sort();
            return z[z.Count >> 1];
        }

        public static ScanCoverageResult Compute(IReadOnlyList<CameraView> views, IReadOnlyList<V3> points, ScanCoverageOptions o = null)
        {
            o ??= new ScanCoverageOptions();
            int n = o.Sectors;
            var res = new ScanCoverageResult();
            for (int i = 0; i < n; i++) res.Sectors.Add(new SectorCoverage { YawDeg = Wrap(i * 360.0 / n) });
            foreach (var v in views)
            {
                var d = v.Forward;
                // Looking at the floor or ceiling says little about the walls.
                if (Math.Abs(d.Y) > 0.85) continue;
                var depth = ViewDepth(v, points, o);
                if (depth == null) continue;
                var s = res.Sectors[SectorOf(YawDeg(d), n)];
                s.Views++;
                if (depth.Value <= o.NearM) s.Near = true;
                if (depth.Value >= o.FarM) s.Far = true;
            }
            res.Score = res.Sectors.Sum(s => (s.Views >= o.MinViews ? 0.5 : 0) + (s.Near ? 0.25 : 0) + (s.Far ? 0.25 : 0)) / n;
            return res;
        }

        /// <summary>
        /// What to ask the user next from the current view: keep looking here, step back / closer,
        /// turn towards the nearest sector that still lacks views, or done.
        /// </summary>
        public static ScanHint Hint(ScanCoverageResult cov, CameraView current, ScanCoverageOptions o = null)
        {
            o ??= new ScanCoverageOptions();
            int n = cov.Sectors.Count;
            double yaw = YawDeg(current.Forward);
            int here = SectorOf(yaw, n);
            var s = cov.Sectors[here];
            if (s.Views >= o.MinViews && !s.Far) return new ScanHint { Kind = ScanHintKind.StepBack, Sector = here };
            if (s.Views >= o.MinViews && !s.Near) return new ScanHint { Kind = ScanHintKind.StepCloser, Sector = here };
            if (s.Views < o.MinViews) return new ScanHint { Kind = ScanHintKind.KeepLooking, Sector = here };
            int best = -1;
            double bestTurn = 0;
            for (int i = 0; i < n; i++)
            {
                var c = cov.Sectors[i];
                if (c.Views >= o.MinViews && c.Near && c.Far) continue;
                double turn = Wrap(c.YawDeg - yaw);
                if (best < 0 || Math.Abs(turn) < Math.Abs(bestTurn)) { best = i; bestTurn = turn; }
            }
            if (best < 0) return new ScanHint { Kind = ScanHintKind.Done, Sector = -1 };
            return new ScanHint { Kind = bestTurn > 0 ? ScanHintKind.TurnRight : ScanHintKind.TurnLeft, TurnDeg = bestTurn, Sector = best };
        }
    }
}
