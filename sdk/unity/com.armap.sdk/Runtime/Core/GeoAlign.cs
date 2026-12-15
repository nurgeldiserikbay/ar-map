using System;
using System.Collections.Generic;
using System.Linq;

namespace ArMap.Sdk
{
    /// <summary>WGS84 geodetic ↔ ECEF ↔ local ENU (east, north, up).</summary>
    public static class Wgs84
    {
        public const double A = 6378137;
        public const double F = 1 / 298.257223563;
        public const double E2 = F * (2 - F);
        private const double Deg = Math.PI / 180;

        public static V3 EcefFromLla(double latDeg, double lonDeg, double h)
        {
            if (!V3.Fin(latDeg) || !V3.Fin(lonDeg) || !V3.Fin(h) || Math.Abs(latDeg) > 90) throw new ArgumentException("invalid geodetic coordinates");
            double phi = latDeg * Deg, lam = lonDeg * Deg;
            double s = Math.Sin(phi), c = Math.Cos(phi);
            double n = A / Math.Sqrt(1 - E2 * s * s);
            return new V3((n + h) * c * Math.Cos(lam), (n + h) * c * Math.Sin(lam), (n * (1 - E2) + h) * s);
        }

        /// <summary>ENU coordinates of an ECEF point relative to a reference point in geodetic degrees.</summary>
        public static V3 EnuFromEcef(V3 p, double refLatDeg, double refLonDeg, double refH)
        {
            var o = EcefFromLla(refLatDeg, refLonDeg, refH);
            double dx = p.X - o.X, dy = p.Y - o.Y, dz = p.Z - o.Z;
            double phi = refLatDeg * Deg, lam = refLonDeg * Deg;
            double sp = Math.Sin(phi), cp = Math.Cos(phi), sl = Math.Sin(lam), cl = Math.Cos(lam);
            return new V3(-sl * dx + cl * dy, -sp * cl * dx - sp * sl * dy + cp * dz, cp * cl * dx + cp * sl * dy + sp * dz);
        }
    }

    public sealed class GeoFix
    {
        /// <summary>WGS84 geodetic degrees.</summary>
        public double LatDeg, LonDeg;
        /// <summary>Ellipsoidal height, metres (null when unknown).</summary>
        public double? AltM;
        /// <summary>Horizontal accuracy, metres (1 σ).</summary>
        public double AccuracyM;
        public double? AltAccuracyM;
        /// <summary>Where the phone was in the map frame at the time of the fix.</summary>
        public V3 MapPos;
    }

    public sealed class CompassSample
    {
        /// <summary>Camera (or device) forward direction in the map frame.</summary>
        public V3 ForwardMap;
        /// <summary>Compass heading of the same direction, degrees clockwise from true north.</summary>
        public double HeadingDeg;
        /// <summary>1 σ, degrees.</summary>
        public double SigmaDeg;
    }

    public sealed class GeoAlignOptions
    {
        /// <summary>GPS-only heading needs the fixes spread at least this far from their centre, metres.</summary>
        public double MinSpanM = 10;
        /// <summary>Fixes farther than this many σ from the fit are dropped (two passes).</summary>
        public double OutlierSigma = 3;
    }

    public enum GeoHeadingSource { Gps, Compass, GpsAndCompass }
    public enum GeoAlignFailure { None, TooFewFixes, SpanTooSmall, InvalidFix }

    public sealed class GeoAlignment
    {
        /// <summary>ENU tangent origin (the first fix).</summary>
        public double OriginLatDeg, OriginLonDeg, OriginAltM;
        /// <summary>Map yaw: ENU_h = Rot(yaw)·(x, −z) + t. Radians.</summary>
        public double YawRad;
        /// <summary>ENU position of the map origin; Up is null when no fix had an altitude.</summary>
        public double East, North;
        public double? Up;
        public double SigmaYawDeg, SigmaPosM;
        public double? SigmaUpM;
        public GeoHeadingSource HeadingFrom;
        public int FixesUsed, FixesDropped;
        public double SpanM, RmsM;
    }

    public sealed class GeoAlignResult
    {
        public bool Ok => Failure == GeoAlignFailure.None;
        public GeoAlignFailure Failure;
        public GeoAlignment Alignment;
    }

    /// <summary>
    /// Outdoor geo-alignment: where a map (local frame, metres, +Y up) lies on the Earth, from GPS
    /// fixes taken while walking and optional compass headings → T_ENU_from_map (yaw about the
    /// vertical + translation) with uncertainty. On-device, no network. Exact port of
    /// prototypes/visual-tracking/src/geo-align.ts (golden vectors: sdk/vectors/geo-align-v0.json).
    /// </summary>
    public static class GeoAlign
    {
        private const double Deg = Math.PI / 180;
        private static double Wrap(double a) => Math.Atan2(Math.Sin(a), Math.Cos(a));

        /// <summary>Map point → ENU (east, north, up); up is NaN without altitude.</summary>
        public static V3 EnuFromMap(GeoAlignment a, V3 p)
        {
            double c = Math.Cos(a.YawRad), s = Math.Sin(a.YawRad);
            double x = p.X, y = -p.Z;
            return new V3(c * x - s * y + a.East, s * x + c * y + a.North, a.Up.HasValue ? p.Y + a.Up.Value : double.NaN);
        }

        /// <summary>ENU → map point (up ignored when unknown).</summary>
        public static V3 MapFromEnu(GeoAlignment a, V3 e)
        {
            double c = Math.Cos(a.YawRad), s = Math.Sin(a.YawRad);
            double dx = e.X - a.East, dy = e.Y - a.North;
            double x = c * dx + s * dy, y = -s * dx + c * dy;
            return new V3(x, a.Up.HasValue ? e.Z - a.Up.Value : 0, -y);
        }

        /// <summary>True north as a direction in the map's horizontal plane.</summary>
        public static V3 NorthInMap(GeoAlignment a)
        {
            double c = Math.Cos(a.YawRad), s = Math.Sin(a.YawRad);
            return new V3(c * 0 + s * 1, 0, -(-s * 0 + c * 1));
        }

        /// <summary>Horizontal 1 σ of a map point's ENU position, metres.</summary>
        public static double PointSigmaM(GeoAlignment a, V3 p, V3 centre = default)
        {
            double r = Hypot(p.X - centre.X, p.Z - centre.Z);
            return Hypot(a.SigmaPosM, r * a.SigmaYawDeg * Deg);
        }

        private static double Hypot(double a, double b) => Math.Sqrt(a * a + b * b);

        private sealed class Pt { public V3 E; public double Ax, Ay, W; public GeoFix F; }
        private sealed class Fit { public double Yaw, Tx, Ty, SigmaYaw, SigmaPos, Span; public GeoHeadingSource From; }

        public static GeoAlignResult Align(IReadOnlyList<GeoFix> fixes, IReadOnlyList<CompassSample> compass = null, GeoAlignOptions o = null)
        {
            o ??= new GeoAlignOptions();
            compass ??= Array.Empty<CompassSample>();
            if (fixes == null || fixes.Count == 0) return Fail(GeoAlignFailure.TooFewFixes);
            foreach (var f in fixes)
                if (!V3.Fin(f.LatDeg) || !V3.Fin(f.LonDeg) || !V3.Fin(f.AccuracyM) || !f.MapPos.IsFinite || f.AccuracyM <= 0 || Math.Abs(f.LatDeg) > 90)
                    return Fail(GeoAlignFailure.InvalidFix);
            var f0 = fixes[0];
            double h0 = f0.AltM ?? 0;
            var pts = fixes.Select(f => new Pt
            {
                E = Wgs84.EnuFromEcef(Wgs84.EcefFromLla(f.LatDeg, f.LonDeg, f.AltM ?? h0), f0.LatDeg, f0.LonDeg, h0),
                Ax = f.MapPos.X, Ay = -f.MapPos.Z, W = 1 / (f.AccuracyM * f.AccuracyM), F = f,
            }).ToList();
            var cmp = compass
                .Where(s => V3.Fin(s.HeadingDeg) && s.SigmaDeg > 0 && Hypot(s.ForwardMap.X, s.ForwardMap.Z) > 0.3)
                .Select(s =>
                {
                    double local = Math.Atan2(-s.ForwardMap.Z, s.ForwardMap.X);
                    double enu = Math.Atan2(Math.Cos(s.HeadingDeg * Deg), Math.Sin(s.HeadingDeg * Deg));
                    double sd = s.SigmaDeg * Deg;
                    return (Yaw: Wrap(enu - local), W: 1 / (sd * sd));
                }).ToList();

            var used = pts;
            Fit fit = null;
            for (int pass = 0; pass < 3; pass++)
            {
                if (used.Count < (cmp.Count > 0 ? 1 : 3)) return Fail(GeoAlignFailure.TooFewFixes);
                fit = FitOnce(used, cmp, o.MinSpanM);
                if (fit == null) return Fail(GeoAlignFailure.SpanTooSmall);
                if (pass == 2) break;
                var keep = used.Where(p => Residual(fit, p) <= o.OutlierSigma * Math.Max(p.F.AccuracyM, 1e-3)).ToList();
                if (keep.Count == used.Count) break;
                used = keep;
            }
            double? tUp = null, sigmaUp = null;
            var alt = used.Where(p => p.F.AltM.HasValue && V3.Fin(p.F.AltM.Value)).ToList();
            if (alt.Count > 0)
            {
                double sw = 0, s = 0;
                foreach (var p in alt)
                {
                    double sa = p.F.AltAccuracyM.HasValue && p.F.AltAccuracyM.Value > 0 ? p.F.AltAccuracyM.Value : 2 * p.F.AccuracyM;
                    double w = 1 / (sa * sa);
                    sw += w;
                    s += w * (p.E.Z - p.F.MapPos.Y);
                }
                tUp = s / sw;
                sigmaUp = Math.Sqrt(1 / sw);
            }
            double rms = Math.Sqrt(used.Sum(p => { double r = Residual(fit, p); return r * r; }) / used.Count);
            return new GeoAlignResult
            {
                Alignment = new GeoAlignment
                {
                    OriginLatDeg = f0.LatDeg, OriginLonDeg = f0.LonDeg, OriginAltM = h0,
                    YawRad = fit.Yaw, East = fit.Tx, North = fit.Ty, Up = tUp,
                    SigmaYawDeg = fit.SigmaYaw / Deg, SigmaPosM = fit.SigmaPos, SigmaUpM = sigmaUp,
                    HeadingFrom = fit.From, FixesUsed = used.Count, FixesDropped = fixes.Count - used.Count,
                    SpanM = fit.Span, RmsM = rms,
                },
            };
        }

        private static GeoAlignResult Fail(GeoAlignFailure f) => new GeoAlignResult { Failure = f };

        private static Fit FitOnce(List<Pt> ps, List<(double Yaw, double W)> cmp, double minSpan)
        {
            double sw = 0, ax = 0, ay = 0, bx = 0, by = 0;
            foreach (var p in ps) { sw += p.W; ax += p.W * p.Ax; ay += p.W * p.Ay; bx += p.W * p.E.X; by += p.W * p.E.Y; }
            ax /= sw; ay /= sw; bx /= sw; by /= sw;
            double sc = 0, ss = 0, srr = 0, span = 0;
            foreach (var p in ps)
            {
                double x = p.Ax - ax, y = p.Ay - ay, u = p.E.X - bx, v = p.E.Y - by;
                sc += p.W * (x * u + y * v);
                ss += p.W * (x * v - y * u);
                srr += p.W * (x * x + y * y);
                span = Math.Max(span, Hypot(x, y));
            }
            bool gpsOk = ps.Count >= 3 && span >= minSpan && srr > 0;
            double gpsYaw = Math.Atan2(ss, sc);
            double gpsInfo = gpsOk ? srr : 0;
            double cInfo = 0, cs = 0, cc = 0;
            foreach (var c in cmp) { cInfo += c.W; cs += c.W * Math.Sin(c.Yaw); cc += c.W * Math.Cos(c.Yaw); }
            if (gpsInfo == 0 && cInfo == 0) return null;
            double yaw = Math.Atan2(gpsInfo * Math.Sin(gpsYaw) + cs, gpsInfo * Math.Cos(gpsYaw) + cc);
            double sigmaYaw = Math.Sqrt(1 / (gpsInfo + cInfo));
            double co = Math.Cos(yaw), si = Math.Sin(yaw);
            return new Fit
            {
                Yaw = yaw, SigmaYaw = sigmaYaw, Span = span,
                Tx = bx - (co * ax - si * ay), Ty = by - (si * ax + co * ay),
                From = gpsInfo != 0 && cInfo != 0 ? GeoHeadingSource.GpsAndCompass : gpsInfo != 0 ? GeoHeadingSource.Gps : GeoHeadingSource.Compass,
                SigmaPos = Hypot(Math.Sqrt(1 / sw), Hypot(ax, ay) * sigmaYaw),
            };
        }

        private static double Residual(Fit r, Pt p)
        {
            double c = Math.Cos(r.Yaw), s = Math.Sin(r.Yaw);
            return Hypot(c * p.Ax - s * p.Ay + r.Tx - p.E.X, s * p.Ax + c * p.Ay + r.Ty - p.E.Y);
        }
    }
}
