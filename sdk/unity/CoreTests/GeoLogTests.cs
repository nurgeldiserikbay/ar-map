using System;
using System.IO;
using System.Text;
using ArMap.Sdk;
using NUnit.Framework;

namespace ArMap.Sdk.CoreTests
{
    public class GeoLogTests
    {
        private static string Write(Action<GeoLogWriter> body, string recording = "armap-street-20261217-160000.arfr")
        {
            var ms = new MemoryStream();
            using (var w = new GeoLogWriter(ms, recording)) body(w);
            return Encoding.UTF8.GetString(ms.ToArray());
        }

        [Test]
        public void FixesAndCompassReadBackExactly()
        {
            var fix = new GeoLogFix { ClockMs = 1234.5678, LatDeg = 43.238949, LonDeg = 76.889709, AltM = 812.3, AccuracyM = 4.7, AltAccuracyM = 6.1, FixTimeS = 1797523200.25 };
            var noAlt = new GeoLogFix { ClockMs = 2234.5, LatDeg = -33.9, LonDeg = 151.2, AccuracyM = 12, FixTimeS = 1797523201.25 };
            var comp = new GeoLogCompass { ClockMs = 1300.25, TrueHeadingDeg = 271.5, MagneticHeadingDeg = 266.25, AccuracyDeg = 15 };
            string text = Write(w =>
            {
                Assert.That(w.Fix(fix), Is.True);
                Assert.That(w.Compass(comp), Is.True);
                Assert.That(w.Fix(noAlt), Is.True);
                Assert.That(w.Fixes, Is.EqualTo(2));
                Assert.That(w.CompassReadings, Is.EqualTo(1));
            });
            Assert.That(text.Split('\n')[0], Is.EqualTo("{\"schema\":\"armap-geo-log-v1\",\"recording\":\"armap-street-20261217-160000.arfr\"}"));
            var (fixes, compass, rec) = GeoLogWriter.Read(text);
            Assert.That(rec, Is.EqualTo("armap-street-20261217-160000.arfr"));
            Assert.That(fixes.Count, Is.EqualTo(2));
            Assert.That(fixes[0].ClockMs, Is.EqualTo(fix.ClockMs));
            Assert.That(fixes[0].LatDeg, Is.EqualTo(fix.LatDeg));
            Assert.That(fixes[0].LonDeg, Is.EqualTo(fix.LonDeg));
            Assert.That(fixes[0].AltM, Is.EqualTo(fix.AltM));
            Assert.That(fixes[0].AccuracyM, Is.EqualTo(fix.AccuracyM));
            Assert.That(fixes[0].AltAccuracyM, Is.EqualTo(fix.AltAccuracyM));
            Assert.That(fixes[0].FixTimeS, Is.EqualTo(fix.FixTimeS));
            Assert.That(fixes[1].AltM, Is.Null);
            Assert.That(fixes[1].AltAccuracyM, Is.Null);
            Assert.That(compass.Count, Is.EqualTo(1));
            Assert.That(compass[0].ClockMs, Is.EqualTo(comp.ClockMs));
            Assert.That(compass[0].TrueHeadingDeg, Is.EqualTo(comp.TrueHeadingDeg));
            Assert.That(compass[0].MagneticHeadingDeg, Is.EqualTo(comp.MagneticHeadingDeg));
            Assert.That(compass[0].AccuracyDeg, Is.EqualTo(comp.AccuracyDeg));
        }

        [Test]
        public void RepeatsAndBrokenReadingsAreNotWritten()
        {
            string text = Write(w =>
            {
                var f = new GeoLogFix { ClockMs = 10, LatDeg = 1, LonDeg = 2, AccuracyM = 5, FixTimeS = 100 };
                Assert.That(w.Fix(f), Is.True);
                f.ClockMs = 20;
                Assert.That(w.Fix(f), Is.False, "same fix time: the phone repeats its last fix");
                Assert.That(w.Fix(new GeoLogFix { ClockMs = 30, LatDeg = 91, LonDeg = 2, AccuracyM = 5, FixTimeS = 101 }), Is.False, "latitude");
                Assert.That(w.Fix(new GeoLogFix { ClockMs = 30, LatDeg = 1, LonDeg = 2, AccuracyM = 0, FixTimeS = 102 }), Is.False, "no accuracy: not a fix");
                Assert.That(w.Fix(new GeoLogFix { ClockMs = double.NaN, LatDeg = 1, LonDeg = 2, AccuracyM = 5, FixTimeS = 103 }), Is.False, "clock");
                var c = new GeoLogCompass { ClockMs = 40, TrueHeadingDeg = 10, MagneticHeadingDeg = 5, AccuracyDeg = -1 };
                Assert.That(w.Compass(c), Is.True);
                Assert.That(w.Compass(c), Is.False, "same clock");
                Assert.That(w.Compass(new GeoLogCompass { ClockMs = 50, TrueHeadingDeg = double.NaN, MagneticHeadingDeg = 5 }), Is.False);
                Assert.That(w.Fixes, Is.EqualTo(1));
                Assert.That(w.CompassReadings, Is.EqualTo(1));
            });
            var (fixes, compass, _) = GeoLogWriter.Read(text);
            Assert.That(fixes.Count, Is.EqualTo(1));
            Assert.That(compass.Count, Is.EqualTo(1));
            Assert.That(compass[0].AccuracyDeg, Is.EqualTo(-1));
        }

        [Test]
        public void HeaderKeepsOnlyTheFileNameAndReadRefusesOtherFiles()
        {
            string text = Write(_ => { }, "/data/user/0/com.armap.phonetest/files/armap-street-1.arfr");
            Assert.That(text, Does.Not.Contain("/data/"));
            Assert.That(GeoLogWriter.Read(text).Recording, Is.EqualTo("armap-street-1.arfr"));
            Assert.Throws<FormatException>(() => GeoLogWriter.Read("{\"schema\":\"something-else\"}\n"));
            Assert.Throws<FormatException>(() => GeoLogWriter.Read(""));
            Assert.Throws<FormatException>(() => GeoLogWriter.Read(text + "{\"t\":1,\"kind\":\"fix\",\"lat\":\"x\"}\n"));
            Assert.Throws<ObjectDisposedException>(() =>
            {
                var w = new GeoLogWriter(new MemoryStream(), "a.arfr");
                w.Dispose();
                w.Fix(new GeoLogFix { ClockMs = 1, LatDeg = 1, LonDeg = 1, AccuracyM = 1, FixTimeS = 1 });
            });
        }
    }
}
