using System;
using System.Collections.Generic;
using UnityEngine;

namespace ArMap.Sdk.Unity
{
    /// <summary>
    /// Puts the room / street map on the Earth: collects GPS fixes (and compass headings) while the
    /// player walks, fits where the map lies (<see cref="GeoAlign"/>, with uncertainty), and then
    /// converts between latitude / longitude and Unity positions, and gives true north in Unity.
    /// All on the device, nothing is sent anywhere.
    ///
    /// Feed it yourself (<see cref="AddFix"/>, <see cref="AddCompass"/>), or turn on
    /// <see cref="useDeviceSensors"/> to read Unity's Input.location / Input.compass while the
    /// game has started the location service. Map frame = <see cref="mapRoot"/>'s local axes
    /// (usually the ArMapContentRoot; empty: world). GPS without a compass needs a walk of
    /// about 10 m before the direction is known. Synthetic tests only, not yet on phones.
    /// </summary>
    [DisallowMultipleComponent]
    public sealed class ArMapGeo : MonoBehaviour
    {
        [Tooltip("Object whose local axes are the map frame (usually the ArMapContentRoot). Empty: world axes.")]
        public Transform mapRoot;

        [Tooltip("AR camera (the phone's position for each fix). Empty: Camera.main.")]
        public Camera targetCamera;

        [Tooltip("Read Input.location and Input.compass when the game has started the location service.")]
        public bool useDeviceSensors = false;

        [Tooltip("Compass 1 σ, degrees (phones: 5–20 outdoors).")]
        [Min(1f)] public float compassSigmaDeg = 15f;

        [Tooltip("Refit at most this often, seconds.")]
        [Min(0.1f)] public float refitEverySeconds = 1f;

        public GeoAlignOptions Options = new GeoAlignOptions();

        /// <summary>Latest fit (null until one succeeded).</summary>
        public GeoAlignment Alignment { get; private set; }
        /// <summary>Why the latest fit failed (None after a success).</summary>
        public GeoAlignFailure LastFailure { get; private set; } = GeoAlignFailure.TooFewFixes;
        public event Action<GeoAlignment> AlignmentChanged;
        public int FixCount => _fixes.Count;

        private readonly List<GeoFix> _fixes = new List<GeoFix>();
        private readonly List<CompassSample> _compass = new List<CompassSample>();
        private double _lastFixTime = double.NaN;
        private double _lastCompassTime = double.NaN;
        private float _nextFit;

        /// <summary>A GPS fix taken when the phone (camera) was at <paramref name="cameraWorld"/>.</summary>
        public void AddFix(double latDeg, double lonDeg, double? altM, double accuracyM, Vector3 cameraWorld, double? altAccuracyM = null)
        {
            _fixes.Add(new GeoFix { LatDeg = latDeg, LonDeg = lonDeg, AltM = altM, AccuracyM = accuracyM, AltAccuracyM = altAccuracyM, MapPos = ToMap(cameraWorld) });
        }

        /// <summary>A compass heading (degrees clockwise from true north) of the direction <paramref name="forwardWorld"/>.</summary>
        public void AddCompass(double headingDeg, Vector3 forwardWorld, double? sigmaDeg = null)
        {
            _compass.Add(new CompassSample { HeadingDeg = headingDeg, ForwardMap = DirToMap(forwardWorld), SigmaDeg = sigmaDeg ?? compassSigmaDeg });
        }

        public void ResetGeo()
        {
            _fixes.Clear();
            _compass.Clear();
            Alignment = null;
            LastFailure = GeoAlignFailure.TooFewFixes;
        }

        /// <summary>Fit now. Returns true when an alignment is available.</summary>
        public bool Refit()
        {
            var r = GeoAlign.Align(_fixes, _compass, Options);
            LastFailure = r.Failure;
            if (!r.Ok) return Alignment != null;
            Alignment = r.Alignment;
            AlignmentChanged?.Invoke(Alignment);
            return true;
        }

        private void Update()
        {
            if (useDeviceSensors) ReadDevice();
            if (Time.unscaledTime >= _nextFit && _fixes.Count > 0)
            {
                _nextFit = Time.unscaledTime + refitEverySeconds;
                Refit();
            }
        }

        private void ReadDevice()
        {
            var cam = targetCamera != null ? targetCamera : Camera.main;
            if (cam == null || Input.location.status != LocationServiceStatus.Running) return;
            var d = Input.location.lastData;
            if (d.timestamp != _lastFixTime && d.horizontalAccuracy > 0)
            {
                _lastFixTime = d.timestamp;
                // Unity's altitude is above the geoid, not the ellipsoid: used only for relative height.
                AddFix(d.latitude, d.longitude, d.verticalAccuracy > 0 ? d.altitude : (double?)null, d.horizontalAccuracy, cam.transform.position, d.verticalAccuracy > 0 ? d.verticalAccuracy : (double?)null);
            }
            if (Input.compass.enabled && Input.compass.timestamp != _lastCompassTime && Input.compass.headingAccuracy >= 0)
            {
                _lastCompassTime = Input.compass.timestamp;
                // trueHeading is of the device's top edge; in portrait AR the camera looks along the back,
                // close to it when the phone is held upright. Weak (σ) by design.
                AddCompass(Input.compass.trueHeading, cam.transform.forward, Math.Max(compassSigmaDeg, Input.compass.headingAccuracy));
            }
        }

        /// <summary>Unity world position of a geographic point (null before an alignment). Height ignored when altM is null or unknown in the fit.</summary>
        public Vector3? WorldPositionOf(double latDeg, double lonDeg, double? altM = null)
        {
            var a = Alignment;
            if (a == null) return null;
            var enu = Wgs84.EnuFromEcef(Wgs84.EcefFromLla(latDeg, lonDeg, altM ?? a.OriginAltM), a.OriginLatDeg, a.OriginLonDeg, a.OriginAltM);
            var m = GeoAlign.MapFromEnu(a, enu);
            if (altM == null) m = new V3(m.X, 0, m.Z);
            var local = new Vector3((float)m.X, (float)m.Y, (float)-m.Z);
            return mapRoot != null ? mapRoot.TransformPoint(local) : local;
        }

        /// <summary>Latitude, longitude (and ellipsoidal height when known) of a Unity world position.</summary>
        public (double LatDeg, double LonDeg, double? AltM)? GeoOf(Vector3 world)
        {
            var a = Alignment;
            if (a == null) return null;
            var enu = GeoAlign.EnuFromMap(a, ToMap(world));
            // Small offsets: invert the ENU tangent with a few Newton steps on the exact forward model.
            double lat = a.OriginLatDeg, lon = a.OriginLonDeg, h = a.OriginAltM + (double.IsNaN(enu.Z) ? 0 : enu.Z);
            double mLat = 111_132.0, mLon = Math.Max(1, 111_320.0 * Math.Cos(a.OriginLatDeg * Math.PI / 180));
            for (int i = 0; i < 6; i++)
            {
                var g = Wgs84.EnuFromEcef(Wgs84.EcefFromLla(lat, lon, h), a.OriginLatDeg, a.OriginLonDeg, a.OriginAltM);
                lat += (enu.Y - g.Y) / mLat;
                lon += (enu.X - g.X) / mLon;
                if (!double.IsNaN(enu.Z)) h += enu.Z - g.Z;
            }
            return (lat, lon, double.IsNaN(enu.Z) ? (double?)null : h);
        }

        /// <summary>True north as a horizontal Unity world direction (null before an alignment).</summary>
        public Vector3? NorthWorld()
        {
            var a = Alignment;
            if (a == null) return null;
            var n = GeoAlign.NorthInMap(a);
            var local = new Vector3((float)n.X, 0, (float)-n.Z);
            return mapRoot != null ? mapRoot.TransformDirection(local) : local;
        }

        private V3 ToMap(Vector3 world)
        {
            var l = mapRoot != null ? mapRoot.InverseTransformPoint(world) : world;
            return new V3(l.x, l.y, -l.z);
        }

        private V3 DirToMap(Vector3 world)
        {
            var l = mapRoot != null ? mapRoot.InverseTransformDirection(world) : world;
            return new V3(l.x, l.y, -l.z);
        }
    }
}
