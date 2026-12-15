using System;
using System.Collections.Generic;

namespace ArMap.Sdk
{
    /// <summary>
    /// Sub-pixel marker corners, a port of prototypes/visual-tracking/src/marker.ts refineMarkerCorners. The detector
    /// returns integer corners (±0.5 px); at 30–60 px marker sides that is a 1–3 % range error. Along each side find
    /// the black→white edge across it (parabolic peak of the intensity derivative), fit a line (total least squares)
    /// and intersect adjacent lines. Null when the edges are not found (blur, occlusion): drop the detection then.
    /// </summary>
    public static class MarkerCornerRefiner
    {
        /// <summary>Refined corners of one marker in a grey image (row 0 at the top, stride = width), or null.</summary>
        public static Px[] Refine(byte[] grey, int width, int height, IReadOnlyList<Px> corners)
        {
            if (grey == null || corners == null || corners.Count != 4) return null;
            double side = 0;
            for (int k = 0; k < 4; k++)
            {
                var a = corners[k];
                var b = corners[(k + 1) % 4];
                side += Hypot(b.X - a.X, b.Y - a.Y) / 4;
            }
            double module = side / 8;  // 6×6 code + 1-module black border on each side (ARUCO_MIP_36h12)
            double reach = Math.Max(1, Math.Min(4, 0.45 * module));
            var lc = new double[4, 2];
            var ld = new double[4, 2];
            var pts = new List<(double x, double y)>(40);
            var prof = new List<double>(32);
            for (int k = 0; k < 4; k++)
            {
                var p0 = corners[k];
                var p1 = corners[(k + 1) % 4];
                double len = Hypot(p1.X - p0.X, p1.Y - p0.Y);
                if (len < 8) return null;
                double dx = (p1.X - p0.X) / len, dy = (p1.Y - p0.Y) / len;
                double nx = -dy, ny = dx;
                pts.Clear();
                int nS = Math.Min(40, Math.Max(6, (int)Math.Floor(len * 0.7)));
                for (int i = 0; i < nS; i++)
                {
                    double s = 0.15 + 0.7 * i / (nS - 1);
                    double qx = p0.X + s * (p1.X - p0.X), qy = p0.Y + s * (p1.Y - p0.Y);
                    double best = 0;
                    int bk = 0;
                    prof.Clear();
                    const double step = 0.5;
                    int m = (int)Math.Ceiling((reach + 1) / step);
                    for (int j = -m; j <= m; j++)
                    {
                        double x = qx + j * step * nx, y = qy + j * step * ny;
                        if (x < 1 || y < 1 || x > width - 2 || y > height - 2) return null;
                        prof.Add(Sample(grey, width, height, x, y));
                    }
                    for (int j = 1; j < prof.Count - 1; j++)
                    {
                        double off = (j - m) * step;
                        if (Math.Abs(off) > reach) continue;
                        double dv = Math.Abs(prof[j + 1] - prof[j - 1]);
                        if (dv > best) { best = dv; bk = j; }
                    }
                    if (bk <= 1 || bk >= prof.Count - 2 || best < 20) continue;
                    double a = Math.Abs(prof[bk] - prof[bk - 2]);
                    double c = Math.Abs(prof[bk + 2] - prof[bk]);
                    double den = a - 2 * best + c;
                    double delta = Math.Abs(den) > 1e-9 ? 0.5 * (a - c) / den : 0;
                    double o = (bk - m + Math.Max(-0.5, Math.Min(0.5, delta))) * step;
                    pts.Add((qx + o * nx, qy + o * ny));
                }
                if (pts.Count < 4) return null;
                double mx = 0, my = 0;
                foreach (var (x, y) in pts) { mx += x / pts.Count; my += y / pts.Count; }
                double sxx = 0, sxy = 0, syy = 0;
                foreach (var (x, y) in pts)
                {
                    sxx += (x - mx) * (x - mx);
                    sxy += (x - mx) * (y - my);
                    syy += (y - my) * (y - my);
                }
                double ang = 0.5 * Math.Atan2(2 * sxy, sxx - syy);
                lc[k, 0] = mx; lc[k, 1] = my;
                ld[k, 0] = Math.Cos(ang); ld[k, 1] = Math.Sin(ang);
            }
            var outp = new Px[4];
            for (int k = 0; k < 4; k++)
            {
                // Corner k is the intersection of side k−1 (corner k−1 → k) and side k (k → k+1).
                int A = (k + 3) % 4, B = k;
                double det = ld[A, 0] * -ld[B, 1] - ld[A, 1] * -ld[B, 0];
                if (Math.Abs(det) < 0.2) return null;
                double rx = lc[B, 0] - lc[A, 0], ry = lc[B, 1] - lc[A, 1];
                double s = (rx * -ld[B, 1] - ry * -ld[B, 0]) / det;
                var p = new Px(lc[A, 0] + s * ld[A, 0], lc[A, 1] + s * ld[A, 1]);
                if (Hypot(p.X - corners[k].X, p.Y - corners[k].Y) > 2.5) return null;
                outp[k] = p;
            }
            return outp;
        }

        /// <summary>Bilinear sample, clamped as image.ts sample.</summary>
        private static double Sample(byte[] g, int w, int h, double x, double y)
        {
            double xc = x < 0 ? 0 : x > w - 1.001 ? w - 1.001 : x;
            double yc = y < 0 ? 0 : y > h - 1.001 ? h - 1.001 : y;
            int x0 = (int)xc, y0 = (int)yc;
            double ax = xc - x0, ay = yc - y0;
            int i = y0 * w + x0;
            return (1 - ay) * ((1 - ax) * g[i] + ax * g[i + 1]) + ay * ((1 - ax) * g[i + w] + ax * g[i + w + 1]);
        }

        private static double Hypot(double a, double b) => Math.Sqrt(a * a + b * b);
    }
}
