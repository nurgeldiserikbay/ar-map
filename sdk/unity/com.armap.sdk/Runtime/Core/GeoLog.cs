using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;

namespace ArMap.Sdk
{
    /// <summary>A GPS fix as the phone reported it, stamped with the recording's frame clock.</summary>
    public struct GeoLogFix
    {
        /// <summary>Frame clock of the recording (the same milliseconds as its frames) when the fix arrived.</summary>
        public double ClockMs;
        public double LatDeg, LonDeg;
        /// <summary>Height as the phone gives it (Unity: above the geoid), null when unknown.</summary>
        public double? AltM;
        /// <summary>Horizontal accuracy (1 σ-ish radius as the phone reports it), metres.</summary>
        public double AccuracyM;
        public double? AltAccuracyM;
        /// <summary>The fix's own time (Unix seconds) as the phone reports it.</summary>
        public double FixTimeS;
    }

    /// <summary>A compass reading (heading of the phone's top edge, degrees clockwise from north) on the frame clock.</summary>
    public struct GeoLogCompass
    {
        public double ClockMs;
        public double TrueHeadingDeg, MagneticHeadingDeg;
        /// <summary>Accuracy as the phone reports it, degrees (negative: unknown).</summary>
        public double AccuracyDeg;
    }

    /// <summary>
    /// GPS and compass beside a frame recording (<see cref="ArfrRecorder"/>), for tuning the outdoor tracking and the
    /// geo alignment (<see cref="GeoAlign"/>) on a computer later: JSON lines, first a header
    /// {"schema":"armap-geo-log-v1", "recording": file name of the frames}, then one object per reading with "t" on the
    /// frames' clock. It holds where the user walked: it stays on the phone unless the user sends it. One thread at a time.
    /// </summary>
    public sealed class GeoLogWriter : IDisposable
    {
        public const string Schema = "armap-geo-log-v1";
        private readonly StreamWriter _w;
        private bool _disposed;
        private double _lastFixTime = double.NaN, _lastCompassMs = double.NaN;

        public int Fixes { get; private set; }
        public int CompassReadings { get; private set; }

        /// <param name="output">Writable; disposed with the writer.</param>
        /// <param name="recordingName">File name of the frame recording this belongs to (no folders: no personal paths).</param>
        public GeoLogWriter(Stream output, string recordingName)
        {
            if (output == null) throw new ArgumentNullException(nameof(output));
            if (!output.CanWrite) throw new ArgumentException("GeoLogWriter needs a writable stream");
            _w = new StreamWriter(output, new UTF8Encoding(false)) { NewLine = "\n" };
            var j = new StringBuilder("{\"schema\":\"").Append(Schema).Append("\",\"recording\":");
            StrictJsonString(j, Path.GetFileName(recordingName ?? ""));
            _w.WriteLine(j.Append('}').ToString());
            _w.Flush();
        }

        /// <summary>Writes a fix unless it repeats the last one (same fix time) or is not a real fix. True when written.</summary>
        public bool Fix(GeoLogFix f)
        {
            if (_disposed) throw new ObjectDisposedException(nameof(GeoLogWriter));
            if (!Finite(f.ClockMs) || !Finite(f.LatDeg) || !Finite(f.LonDeg) || Math.Abs(f.LatDeg) > 90 || Math.Abs(f.LonDeg) > 180 ||
                !(f.AccuracyM > 0) || !Finite(f.AccuracyM) || f.FixTimeS == _lastFixTime) return false;
            _lastFixTime = f.FixTimeS;
            var c = CultureInfo.InvariantCulture;
            var j = new StringBuilder("{\"t\":").Append(f.ClockMs.ToString("R", c)).Append(",\"kind\":\"fix\",\"lat\":").Append(f.LatDeg.ToString("R", c))
                .Append(",\"lon\":").Append(f.LonDeg.ToString("R", c)).Append(",\"alt\":").Append(Opt(f.AltM))
                .Append(",\"hAcc\":").Append(f.AccuracyM.ToString("R", c)).Append(",\"vAcc\":").Append(Opt(f.AltAccuracyM))
                .Append(",\"fixTime\":").Append(Finite(f.FixTimeS) ? f.FixTimeS.ToString("R", c) : "null").Append('}');
            _w.WriteLine(j.ToString());
            Fixes++;
            return true;
        }

        /// <summary>Writes a compass reading (at most one per frame-clock millisecond). True when written.</summary>
        public bool Compass(GeoLogCompass r)
        {
            if (_disposed) throw new ObjectDisposedException(nameof(GeoLogWriter));
            if (!Finite(r.ClockMs) || !Finite(r.TrueHeadingDeg) || !Finite(r.MagneticHeadingDeg) || r.ClockMs == _lastCompassMs) return false;
            _lastCompassMs = r.ClockMs;
            var c = CultureInfo.InvariantCulture;
            var j = new StringBuilder("{\"t\":").Append(r.ClockMs.ToString("R", c)).Append(",\"kind\":\"compass\",\"true\":").Append(r.TrueHeadingDeg.ToString("R", c))
                .Append(",\"magnetic\":").Append(r.MagneticHeadingDeg.ToString("R", c))
                .Append(",\"acc\":").Append(Finite(r.AccuracyDeg) ? r.AccuracyDeg.ToString("R", c) : "-1").Append('}');
            _w.WriteLine(j.ToString());
            CompassReadings++;
            return true;
        }

        public void Dispose()
        {
            if (_disposed) return;
            _disposed = true;
            _w.Dispose();
        }

        /// <summary>Reads a log back (header checked; unknown kinds skipped). Throws FormatException on a broken log.</summary>
        public static (List<GeoLogFix> Fixes, List<GeoLogCompass> Compass, string Recording) Read(string text)
        {
            if (text == null) throw new ArgumentNullException(nameof(text));
            var fixes = new List<GeoLogFix>();
            var compass = new List<GeoLogCompass>();
            string recording = null;
            var lines = text.Split('\n');
            for (int i = 0; i < lines.Length; i++)
            {
                var line = lines[i].Trim();
                if (line.Length == 0) continue;
                var o = StrictJson.Parse(line) as Dictionary<string, object> ?? throw new FormatException($"geo log line {i + 1}: not an object");
                if (recording == null)
                {
                    if (!o.TryGetValue("schema", out var sc) || !(sc is string ss) || ss != Schema) throw new FormatException("geo log: not " + Schema);
                    recording = o.TryGetValue("recording", out var r) && r is string rs ? rs : "";
                    continue;
                }
                string kind = o.TryGetValue("kind", out var k) ? k as string : null;
                double t = Num(o, "t", i);
                if (kind == "fix")
                    fixes.Add(new GeoLogFix
                    {
                        ClockMs = t, LatDeg = Num(o, "lat", i), LonDeg = Num(o, "lon", i), AltM = OptNum(o, "alt"), AccuracyM = Num(o, "hAcc", i),
                        AltAccuracyM = OptNum(o, "vAcc"), FixTimeS = OptNum(o, "fixTime") ?? double.NaN,
                    });
                else if (kind == "compass")
                    compass.Add(new GeoLogCompass { ClockMs = t, TrueHeadingDeg = Num(o, "true", i), MagneticHeadingDeg = Num(o, "magnetic", i), AccuracyDeg = Num(o, "acc", i) });
            }
            if (recording == null) throw new FormatException("geo log: empty");
            return (fixes, compass, recording);
        }

        private static double Num(Dictionary<string, object> o, string key, int line)
            => o.TryGetValue(key, out var v) && v is double d && Finite(d) ? d : throw new FormatException($"geo log line {line + 1}: {key}");

        private static double? OptNum(Dictionary<string, object> o, string key) => o.TryGetValue(key, out var v) && v is double d && Finite(d) ? d : (double?)null;

        private static string Opt(double? v) => v.HasValue && Finite(v.Value) ? v.Value.ToString("R", CultureInfo.InvariantCulture) : "null";

        private static bool Finite(double v) => !double.IsNaN(v) && !double.IsInfinity(v);

        private static void StrictJsonString(StringBuilder j, string s)
        {
            j.Append('"');
            foreach (char ch in s)
            {
                if (ch == '"' || ch == '\\') j.Append('\\').Append(ch);
                else if (ch < 0x20) j.Append("\\u").Append(((int)ch).ToString("x4"));
                else j.Append(ch);
            }
            j.Append('"');
        }
    }
}
