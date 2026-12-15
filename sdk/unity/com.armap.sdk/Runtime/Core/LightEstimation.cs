using System;
using System.Collections.Generic;
using System.Linq;

namespace ArMap.Sdk
{
    /// <summary>
    /// Real-world light from the camera picture: ambient intensity and colour, the
    /// direction of the main light (window, lamp, sun) in the map frame once the user
    /// has looked around, and the environment as 9 SH coefficients × RGB.
    /// Exact port of prototypes/visual-tracking/src/light-estimate.ts (golden vectors:
    /// sdk/vectors/light-v0.json). Engine-free; map frame RH Y-up (Unity flips z).
    /// Limits: auto-exposure makes the intensity relative (≈ 0.5 for an average room);
    /// a light the camera never looked at cannot be found. Synthetic only so far.
    /// </summary>
    public sealed class LightEstimatorOptions
    {
        /// <summary>Grid the frame is reduced to.</summary>
        public int Cols = 8, Rows = 6;
        /// <summary>Time constant of the ambient smoothing, ms.</summary>
        public double AmbientTauMs = 500;
        /// <summary>Time constant of the per-direction memory, ms.</summary>
        public double DirectionTauMs = 60_000;
        /// <summary>Share of the colour tint kept (0 = white light only).</summary>
        public double Tint = 0.45;
        /// <summary>The brightest direction must be this many times the median of the seen ones.</summary>
        public double MinContrast = 1.6;
    }

    public sealed class MainLight
    {
        /// <summary>Unit vector in the map frame pointing TO the light (it shines along −Dir).</summary>
        public V3 Dir;
        /// <summary>Brightest cell in that direction / median brightness of the seen directions.</summary>
        public double Contrast;
        /// <summary>0..1: contrast and how much of the sphere has been seen.</summary>
        public double Confidence;
    }

    public sealed class LightEstimate
    {
        /// <summary>Relative ambient intensity (≈ 0.5 for an average room picture, 0 dark, 1 bright).</summary>
        public double Intensity;
        /// <summary>Colour to multiply the virtual light by, linear RGB, max channel 1.</summary>
        public double[] Color = { 1, 1, 1 };
        /// <summary>Main light, or null until one stands out among the directions seen.</summary>
        public MainLight Main;
        /// <summary>Radiance SH [9, 3] in the map frame (basis in <see cref="LightSh"/>).</summary>
        public double[,] Environment = new double[9, 3];
        /// <summary>Directions the environment was sampled at (map frame) and their linear RGB radiance (unseen ones filled with the mean).</summary>
        public V3[] SampleDirs = LightEstimator.Dirs.ToArray();
        public double[][] SampleRadiance = LightEstimator.Dirs.Select(_ => new double[3]).ToArray();
        /// <summary>Share of the 32 directions seen at least once.</summary>
        public double Coverage;
        public int Frames;
    }

    public sealed class LightEstimator
    {
        /// <summary>32 roughly uniform directions (Fibonacci sphere).</summary>
        public static readonly IReadOnlyList<V3> Dirs = MakeDirs();

        private static V3[] MakeDirs()
        {
            const int n = 32;
            var o = new V3[n];
            double ga = Math.PI * (3 - Math.Sqrt(5));
            for (int i = 0; i < n; i++)
            {
                double y = 1 - (2 * (i + 0.5)) / n;
                double r = Math.Sqrt(1 - y * y);
                o[i] = new V3(Math.Cos(ga * i) * r, y, Math.Sin(ga * i) * r);
            }
            return o;
        }

        private static double SrgbToLinear(double c) => c <= 0.04045 ? c / 12.92 : Math.Pow((c + 0.055) / 1.055, 2.4);
        private static double Luma(double r, double g, double b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

        private readonly LightEstimatorOptions _o;
        private double _ar, _ag, _ab, _al;
        private bool _aset;
        private readonly double[] _dirL = new double[32], _dirW = new double[32], _dirPeak = new double[32];
        private double _lastMs = double.NegativeInfinity;
        private int _frames;

        public LightEstimator(LightEstimatorOptions o = null) { _o = o ?? new LightEstimatorOptions(); }

        /// <summary>
        /// Add one RGBA8 frame (rows top to bottom unless <paramref name="bottomUp"/>, as Unity's
        /// GetPixels32). <paramref name="camFromMapR"/>: rotation cam_from_map, 9 numbers row-major,
        /// CV axes (x right, y down, z forward); null updates only the ambient part.
        /// <paramref name="hfovDeg"/>: horizontal field of view of the frame.
        /// </summary>
        public void Push(byte[] rgba, int width, int height, double tMs, double[] camFromMapR = null, double hfovDeg = 65, bool bottomUp = false)
        {
            if (rgba == null) throw new ArgumentNullException(nameof(rgba));
            if (width <= 0 || height <= 0 || rgba.Length < 4 * width * height) throw new ArgumentException("rgba must hold width × height RGBA pixels");
            if (camFromMapR != null && camFromMapR.Length != 9) throw new ArgumentException("camFromMapR must have 9 numbers");
            int cols = _o.Cols, rows = _o.Rows, nc = cols * rows;
            var cr = new double[nc]; var cg = new double[nc]; var cb = new double[nc]; var cn = new double[nc];
            int step = Math.Max(1, (int)Math.Floor(Math.Sqrt((double)width * height / 5000)));
            for (int y = 0; y < height; y += step)
            {
                int ci = Math.Min(rows - 1, (int)Math.Floor((double)y * rows / height)) * cols;
                int sy = bottomUp ? height - 1 - y : y;
                for (int x = 0; x < width; x += step)
                {
                    int k = ci + Math.Min(cols - 1, (int)Math.Floor((double)x * cols / width));
                    int i = 4 * (sy * width + x);
                    cr[k] += SrgbToLinear(rgba[i] / 255.0);
                    cg[k] += SrgbToLinear(rgba[i + 1] / 255.0);
                    cb[k] += SrgbToLinear(rgba[i + 2] / 255.0);
                    cn[k] += 1;
                }
            }
            double r = 0, g = 0, b = 0, n = 0;
            for (int k = 0; k < nc; k++) { r += cr[k]; g += cg[k]; b += cb[k]; n += cn[k]; }
            if (n == 0) return;
            r /= n; g /= n; b /= n;
            double l = Luma(r, g, b);
            double dt = !double.IsInfinity(_lastMs) ? Math.Max(0, tMs - _lastMs) : double.PositiveInfinity;
            double a = _aset ? 1 - Math.Exp(-dt / _o.AmbientTauMs) : 1;
            _ar += a * (r - _ar); _ag += a * (g - _ag); _ab += a * (b - _ab); _al += a * (l - _al); _aset = true;

            if (camFromMapR != null)
            {
                if (!double.IsInfinity(dt))
                {
                    double keep = Math.Exp(-dt / _o.DirectionTauMs);
                    for (int i = 0; i < 32; i++) { _dirL[i] *= keep; _dirW[i] *= keep; _dirPeak[i] *= keep; }
                }
                double f = width / 2.0 / Math.Tan(hfovDeg * Math.PI / 360);
                var R = camFromMapR;
                // Normaliser: the frame's median cell (auto-exposure scales the frame; a window does not pull a median up).
                var lums = new List<double>();
                for (int k = 0; k < nc; k++) if (cn[k] != 0) lums.Add(Luma(cr[k], cg[k], cb[k]) / cn[k]);
                lums.Sort();
                double norm = Math.Max(lums[lums.Count >> 1], 1e-4);
                for (int k = 0; k < nc; k++)
                {
                    if (cn[k] == 0) continue;
                    double cx = (k % cols + 0.5) * ((double)width / cols);
                    double cy = (k / cols + 0.5) * ((double)height / rows);
                    double vx = (cx - width / 2.0) / f, vy = (cy - height / 2.0) / f, vz = 1;
                    // map direction = Rᵀ v
                    double dx = R[0] * vx + R[3] * vy + R[6] * vz;
                    double dy = R[1] * vx + R[4] * vy + R[7] * vz;
                    double dz = R[2] * vx + R[5] * vy + R[8] * vz;
                    double dn = Math.Sqrt(dx * dx + dy * dy + dz * dz);
                    int best = 0; double bd = -2;
                    for (int i = 0; i < 32; i++)
                    {
                        var D = Dirs[i];
                        double c = (D.X * dx + D.Y * dy + D.Z * dz) / dn;
                        if (c > bd) { bd = c; best = i; }
                    }
                    double rel = Luma(cr[k], cg[k], cb[k]) / cn[k] / norm;
                    _dirL[best] += rel;
                    _dirW[best] += 1;
                    if (rel > _dirPeak[best]) _dirPeak[best] = rel;
                }
            }
            _lastMs = tMs;
            _frames++;
        }

        /// <summary>Same with the rotation of a cam_from_map pose (CV axes).</summary>
        public void Push(byte[] rgba, int width, int height, double tMs, RigidPose camFromMap, double hfovDeg = 65, bool bottomUp = false)
            => Push(rgba, width, height, tMs, LightSh.RowMajor(camFromMap.Q), hfovDeg, bottomUp);

        public LightEstimate Estimate()
        {
            double max = Math.Max(Math.Max(_ar, _ag), Math.Max(_ab, 1e-6));
            double t = _o.Tint;
            double c0 = 1 - t + t * _ar / max, c1 = 1 - t + t * _ag / max, c2 = 1 - t + t * _ab / max;
            double cm = Math.Max(c0, Math.Max(c1, c2));
            double intensity = Math.Min(1, Math.Max(0, _al > 0 ? Math.Pow(_al, 1 / 2.2) : 0));
            var seen = new List<(int I, double V)>();
            for (int i = 0; i < 32; i++) if (_dirW[i] > 0.5) seen.Add((i, _dirL[i] / _dirW[i]));
            double coverage = seen.Count / 32.0;
            MainLight main = null;
            if (seen.Count >= 4)
            {
                var vs = seen.Select(s => s.V).OrderBy(v => v).ToList();
                double med = vs[vs.Count >> 1];
                var top = seen[0];
                foreach (var s in seen) if (_dirPeak[s.I] > _dirPeak[top.I]) top = s;
                double contrast = _dirPeak[top.I] / Math.Max(med, 1e-6);
                if (contrast >= _o.MinContrast)
                {
                    double sx = 0, sy = 0, sz = 0;
                    var T = Dirs[top.I];
                    foreach (var s in seen)
                    {
                        var D = Dirs[s.I];
                        if (D.X * T.X + D.Y * T.Y + D.Z * T.Z < 0.7 || _dirPeak[s.I] < med * _o.MinContrast) continue;
                        double w = _dirPeak[s.I] - med;
                        sx += w * D.X; sy += w * D.Y; sz += w * D.Z;
                    }
                    double nn = Math.Sqrt(sx * sx + sy * sy + sz * sz);
                    var dir = nn > 0 ? new V3(sx / nn, sy / nn, sz / nn) : T;
                    double confidence = Math.Min(1, (contrast - 1) / 2) * Math.Min(1, coverage / 0.4);
                    main = new MainLight { Dir = dir, Contrast = contrast, Confidence = confidence };
                }
            }
            var col = new[] { c0 / cm, c1 / cm, c2 / cm };
            double meanV = seen.Count > 0 ? seen.Sum(s => s.V) / seen.Count : 0;
            var rad = new double[32][];
            for (int i = 0; i < 32; i++)
            {
                if (seen.Count == 0) { rad[i] = new[] { intensity * col[0], intensity * col[1], intensity * col[2] }; continue; }
                if (_dirW[i] <= 0.5 || meanV <= 0) { rad[i] = null; continue; }
                double k = intensity * _dirL[i] / _dirW[i] / meanV;
                rad[i] = new[] { k * col[0], k * col[1], k * col[2] };
            }
            var filled = LightSh.Fill(rad);
            return new LightEstimate
            {
                Intensity = intensity,
                Color = col,
                Main = main,
                Environment = LightSh.FromSamples(Dirs, filled),
                SampleDirs = Dirs.ToArray(),
                SampleRadiance = filled,
                Coverage = coverage,
                Frames = _frames,
            };
        }

        public void Reset()
        {
            _ar = _ag = _ab = _al = 0; _aset = false;
            Array.Clear(_dirL, 0, 32); Array.Clear(_dirW, 0, 32); Array.Clear(_dirPeak, 0, 32);
            _lastMs = double.NegativeInfinity; _frames = 0;
        }
    }

    /// <summary>
    /// 2nd-order real SH (9 coefficients × RGB), basis Y00, Y1-1, Y10, Y11, Y2-2, Y2-1, Y20, Y21, Y22
    /// (Ramamoorthi &amp; Hanrahan, three.js SphericalHarmonics3) over a map-frame direction.
    /// Port of light-sh.ts. Unity's SphericalHarmonicsL2 uses another convention: build it from
    /// <see cref="LightEstimate.SampleRadiance"/> (ArMapLight does), not from these numbers.
    /// </summary>
    public static class LightSh
    {
        public static double[] Basis(V3 d)
        {
            double x = d.X, y = d.Y, z = d.Z;
            return new[]
            {
                0.282095, 0.488603 * y, 0.488603 * z, 0.488603 * x,
                1.092548 * x * y, 1.092548 * y * z, 0.315392 * (3 * z * z - 1), 1.092548 * x * z, 0.546274 * (x * x - y * y),
            };
        }

        /// <summary>Null (unseen) samples replaced by the mean of the seen ones (black when none).</summary>
        public static double[][] Fill(double[][] radiance)
        {
            var seen = radiance.Where(r => r != null).ToList();
            var fill = new double[3];
            if (seen.Count > 0) for (int c = 0; c < 3; c++) { double s = 0; foreach (var r in seen) s += r[c]; fill[c] = s / seen.Count; }
            return radiance.Select(r => (double[])(r ?? fill).Clone()).ToArray();
        }

        /// <summary>Radiance SH from samples over about evenly spread directions; null = not seen.</summary>
        public static double[,] FromSamples(IReadOnlyList<V3> dirs, double[][] radiance)
        {
            var filled = Fill(radiance);
            var sh = new double[9, 3];
            double w = 4 * Math.PI / dirs.Count;
            for (int i = 0; i < dirs.Count; i++)
            {
                var y = Basis(dirs[i]);
                for (int k = 0; k < 9; k++) for (int c = 0; c < 3; c++) sh[k, c] += w * filled[i][c] * y[k];
            }
            return sh;
        }

        /// <summary>Radiance in direction d.</summary>
        public static double[] Evaluate(double[,] sh, V3 d)
        {
            var y = Basis(d);
            var o = new double[3];
            for (int k = 0; k < 9; k++) for (int c = 0; c < 3; c++) o[c] += sh[k, c] * y[k];
            return o;
        }

        private static readonly double[] Band =
        {
            Math.PI, 2 * Math.PI / 3, 2 * Math.PI / 3, 2 * Math.PI / 3,
            Math.PI / 4, Math.PI / 4, Math.PI / 4, Math.PI / 4, Math.PI / 4,
        };

        /// <summary>Irradiance SH (cosine-lobe convolution); evaluate at a normal, divide by π for albedo 1.</summary>
        public static double[,] Irradiance(double[,] sh)
        {
            var o = new double[9, 3];
            for (int k = 0; k < 9; k++) for (int c = 0; c < 3; c++) o[k, c] = sh[k, c] * Band[k];
            return o;
        }

        /// <summary>Left-handed frame (z flipped): coefficients odd in z change sign.</summary>
        public static double[,] ToLeftHanded(double[,] sh)
        {
            int[] flip = { 1, 1, -1, 1, 1, -1, 1, -1, 1 };
            var o = new double[9, 3];
            for (int k = 0; k < 9; k++) for (int c = 0; c < 3; c++) o[k, c] = sh[k, c] * flip[k];
            return o;
        }

        /// <summary>Rotation matrix of a unit quaternion, row-major.</summary>
        public static double[] RowMajor(Q4 q)
        {
            double x = q.X, y = q.Y, z = q.Z, w = q.W;
            return new[]
            {
                1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
                2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
                2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
            };
        }

        /// <summary>
        /// cam_from_map rotation (CV axes, row-major) of a camera whose right, up and forward
        /// axes are given in the map frame: rows are right, −up, forward.
        /// </summary>
        public static double[] CamFromMap(V3 right, V3 up, V3 forward) => new[]
        {
            right.X, right.Y, right.Z, -up.X, -up.Y, -up.Z, forward.X, forward.Y, forward.Z,
        };
    }

    public struct ShadowSettings
    {
        /// <summary>Unit vector the light shines along (from the light towards the scene), map frame.</summary>
        public V3 ShineDir;
        /// <summary>0..1, how dark the shadow is.</summary>
        public double Strength;
        /// <summary>0..1, how soft: 0 crisp (sun, bare lamp), 1 very blurred.</summary>
        public double Softness;
        /// <summary>True when the direction comes from a found main light; false: contact shadow straight down.</summary>
        public bool Directional;
    }

    public sealed class ShadowOptions
    {
        /// <summary>Below this main-light confidence the shadow falls straight down.</summary>
        public double MinConfidence = 0.35;
        /// <summary>The light is never lower than this above the horizon, deg.</summary>
        public double MinElevationDeg = 20;
    }

    /// <summary>Shadows that match the room's light (port of light-shadow.ts).</summary>
    public static class LightShadow
    {
        public static ShadowSettings Settings(LightEstimate e, ShadowOptions o = null)
        {
            o ??= new ShadowOptions();
            double minEl = o.MinElevationDeg * Math.PI / 180;
            double bas = 0.25 + 0.35 * Math.Min(1, Math.Max(0, e.Intensity) / 0.6);
            var m = e.Main;
            if (m == null || m.Confidence < o.MinConfidence || m.Dir.Y <= 0)
                return new ShadowSettings { ShineDir = new V3(0, -1, 0), Strength = bas * 0.8, Softness = 0.85, Directional = false };
            double x = m.Dir.X, y = m.Dir.Y, z = m.Dir.Z;
            double h = Math.Sqrt(x * x + z * z);
            double el = Math.Atan2(y, h);
            if (el < minEl && h > 1e-9)
            {
                y = Math.Sin(minEl);
                double k = Math.Cos(minEl) / h;
                x *= k; z *= k;
            }
            double n = Math.Sqrt(x * x + y * y + z * z);
            double c = Math.Min(1, Math.Max(0, (m.Contrast - 1) / 4));
            return new ShadowSettings
            {
                ShineDir = new V3(-x / n, -y / n, -z / n),
                Strength = Math.Min(0.85, bas + 0.3 * c * m.Confidence),
                Softness = Math.Max(0.15, 0.8 - 0.6 * c * m.Confidence),
                Directional = true,
            };
        }

        /// <summary>
        /// Outline of the shadow of <paramref name="points"/> on the floor y = floorY cast along
        /// shineDir: convex hull as (X, Z), counter-clockwise in math axes; empty when the light
        /// does not shine downwards. growM widens it.
        /// </summary>
        public static List<(double X, double Z)> FloorShadow(IReadOnlyList<V3> points, V3 shineDir, double floorY = 0, double growM = 0)
        {
            if (!(shineDir.Y < -1e-6)) return new List<(double, double)>();
            var pts = new List<(double X, double Z)>();
            foreach (var p in points)
            {
                double s = Math.Max(0, (floorY - p.Y) / shineDir.Y);
                pts.Add((p.X + s * shineDir.X, p.Z + s * shineDir.Z));
            }
            var hull = Hull(pts);
            if (!(growM > 0) || hull.Count < 3) return hull;
            double cx = hull.Average(p => p.X), cz = hull.Average(p => p.Z);
            return hull.Select(p =>
            {
                double d = Math.Sqrt((p.X - cx) * (p.X - cx) + (p.Z - cz) * (p.Z - cz));
                if (d == 0) d = 1;
                return (p.X + (p.X - cx) / d * growM, p.Z + (p.Z - cz) / d * growM);
            }).ToList();
        }

        /// <summary>Corners of an axis-aligned box (x outer, then y, then z).</summary>
        public static V3[] BoxCorners(V3 min, V3 max)
        {
            var o = new List<V3>();
            foreach (var x in new[] { min.X, max.X }) foreach (var y in new[] { min.Y, max.Y }) foreach (var z in new[] { min.Z, max.Z }) o.Add(new V3(x, y, z));
            return o.ToArray();
        }

        private static List<(double X, double Z)> Hull(List<(double X, double Z)> p)
        {
            var s = p.OrderBy(a => a.X).ThenBy(a => a.Z).ToList();
            if (s.Count < 3) return s;
            static double Cross((double X, double Z) o, (double X, double Z) a, (double X, double Z) b) => (a.X - o.X) * (b.Z - o.Z) - (a.Z - o.Z) * (b.X - o.X);
            var lo = new List<(double X, double Z)>();
            foreach (var q in s)
            {
                while (lo.Count >= 2 && Cross(lo[lo.Count - 2], lo[lo.Count - 1], q) <= 0) lo.RemoveAt(lo.Count - 1);
                lo.Add(q);
            }
            var up = new List<(double X, double Z)>();
            for (int i = s.Count - 1; i >= 0; i--)
            {
                var q = s[i];
                while (up.Count >= 2 && Cross(up[up.Count - 2], up[up.Count - 1], q) <= 0) up.RemoveAt(up.Count - 1);
                up.Add(q);
            }
            lo.RemoveAt(lo.Count - 1);
            up.RemoveAt(up.Count - 1);
            lo.AddRange(up);
            return lo;
        }
    }
}
