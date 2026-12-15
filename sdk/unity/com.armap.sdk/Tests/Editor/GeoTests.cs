using System.Collections.Generic;
using ArMap.Sdk;
using ArMap.Sdk.Unity;
using NUnit.Framework;
using UnityEngine;

namespace ArMap.Sdk.Tests.Editor
{
    /// <summary>ArMapGeo inside the Unity editor: fixes along a walk, north and geo points in Unity axes.</summary>
    public class GeoTests
    {
        private const double Lat0 = 43.2389, Lon0 = 76.8897, H0 = 850;
        private readonly List<Object> _made = new List<Object>();
        private ArMapGeo _g;

        [SetUp]
        public void Make()
        {
            var go = new GameObject("geo");
            _made.Add(go);
            _g = go.AddComponent<ArMapGeo>();
        }

        [TearDown]
        public void Clean()
        {
            foreach (var o in _made) Object.DestroyImmediate(o);
            _made.Clear();
        }

        /// <summary>Geodetic point of an ENU offset from the reference (exact forward model, Newton steps).</summary>
        private static (double Lat, double Lon, double H) Lla(double e, double n, double u)
        {
            double lat = Lat0, lon = Lon0, h = H0 + u;
            for (int i = 0; i < 6; i++)
            {
                var g = Wgs84.EnuFromEcef(Wgs84.EcefFromLla(lat, lon, h), Lat0, Lon0, H0);
                lat += (n - g.Y) / 111_132.0;
                lon += (e - g.X) / (111_320.0 * System.Math.Cos(Lat0 * System.Math.PI / 180));
                h += u - g.Z;
            }
            return (lat, lon, h);
        }

        /// <summary>Unity world +Z (forward) points north-east (heading 45°); the player walks 30 m forward then 15 m right.</summary>
        private void Walk()
        {
            for (int i = 0; i <= 45; i++)
            {
                var p = i <= 30 ? new Vector3(0, 1.4f, i) : new Vector3(i - 30, 1.4f, 30);
                // ENU of a Unity world point: east = (p rotated by +45° about Y).x, north = .z.
                var q = Quaternion.Euler(0, 45, 0) * p;
                var lla = Lla(q.x, q.z, p.y);
                _g.AddFix(lla.Lat, lla.Lon, lla.H, 3, p);
            }
        }

        [Test]
        public void NotAlignedBeforeFixes()
        {
            Assert.That(_g.Refit(), Is.False);
            Assert.That(_g.WorldPositionOf(Lat0, Lon0), Is.Null);
            Assert.That(_g.NorthWorld(), Is.Null);
        }

        [Test]
        public void WalkGivesNorthAndPlacesGeoPoints()
        {
            Walk();
            Assert.That(_g.Refit(), Is.True);
            Assert.That(_g.Alignment.HeadingFrom, Is.EqualTo(GeoHeadingSource.Gps));
            // ENU = Rot(+45° about Y) · world, so north (ENU +Z here) in world is Rot(−45°)·(0,0,1).
            var north = _g.NorthWorld().Value;
            var want = Quaternion.Euler(0, -45, 0) * Vector3.forward;
            Assert.That(Vector3.Angle(north, want), Is.LessThan(0.5f));
            // A point 20 m east and 10 m north of the reference.
            var lla = Lla(20, 10, 0);
            var w = _g.WorldPositionOf(lla.Lat, lla.Lon).Value;
            var exp = Quaternion.Euler(0, -45, 0) * new Vector3(20, 0, 10);
            Assert.That(new Vector2(w.x - exp.x, w.z - exp.z).magnitude, Is.LessThan(0.05f));
            var back = _g.GeoOf(w).Value;
            Assert.That(back.LatDeg, Is.EqualTo(lla.Lat).Within(1e-6));
            Assert.That(back.LonDeg, Is.EqualTo(lla.Lon).Within(1e-6));
        }

        [Test]
        public void CompassAloneGivesNorthAfterAFewSteps()
        {
            // Three fixes 1 m apart (too short for GPS heading) and compass readings: camera looking world +Z = heading 45°.
            for (int i = 0; i < 3; i++)
            {
                var q = Quaternion.Euler(0, 45, 0) * new Vector3(0, 0, i);
                var lla = Lla(q.x, q.z, 0);
                _g.AddFix(lla.Lat, lla.Lon, null, 3, new Vector3(0, 1.4f, i));
            }
            Assert.That(_g.Refit(), Is.False);
            Assert.That(_g.LastFailure, Is.EqualTo(GeoAlignFailure.SpanTooSmall));
            for (int i = 0; i < 5; i++) _g.AddCompass(45, Vector3.forward, 10);
            Assert.That(_g.Refit(), Is.True);
            Assert.That(_g.Alignment.HeadingFrom, Is.EqualTo(GeoHeadingSource.Compass));
            var want = Quaternion.Euler(0, -45, 0) * Vector3.forward;
            Assert.That(Vector3.Angle(_g.NorthWorld().Value, want), Is.LessThan(0.5f));
        }
    }
}
