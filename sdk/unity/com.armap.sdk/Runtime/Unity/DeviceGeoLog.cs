using System;
using System.IO;
using UnityEngine;

namespace ArMap.Sdk.Unity
{
    /// <summary>
    /// Writes the phone's GPS fixes and compass headings (Unity Input.location / Input.compass) beside a frame
    /// recording, on the recording's own frame clock (<see cref="GeoLogWriter"/>): the file is the recording's name with
    /// ".geo.jsonl". The game (or <see cref="StartDeviceSensors"/>) starts the location service; on Android it needs the
    /// fine location permission, which the app asks for. Holds where the user walked: it stays on the phone unless the
    /// user sends it.
    /// </summary>
    public sealed class DeviceGeoLog : IDisposable
    {
        public string Path { get; }
        public GeoLogWriter Writer { get; }
        private double _lastFixS = double.NaN, _lastCompassS = double.NaN;

        /// <summary>Opens the log for a frame recording at <paramref name="recordingPath"/>.</summary>
        public DeviceGeoLog(string recordingPath)
        {
            if (string.IsNullOrEmpty(recordingPath)) throw new ArgumentException("recording path", nameof(recordingPath));
            Path = System.IO.Path.ChangeExtension(recordingPath, null) + ".geo.jsonl";
            Writer = new GeoLogWriter(File.Create(Path), System.IO.Path.GetFileName(recordingPath));
        }

        /// <summary>Starts GPS (finest accuracy, updates every 0.5 m) and the compass, when the user allowed location. False when not allowed.</summary>
        public static bool StartDeviceSensors()
        {
            if (!Input.location.isEnabledByUser) return false;
            if (Input.location.status == LocationServiceStatus.Stopped || Input.location.status == LocationServiceStatus.Failed)
                Input.location.Start(1f, 0.5f);
            Input.compass.enabled = true;
            return true;
        }

        /// <summary>Location state for a status line (Russian, like the sample app).</summary>
        public static string Describe()
        {
            if (!Input.location.isEnabledByUser) return "GPS выключен в настройках телефона";
            switch (Input.location.status)
            {
                case LocationServiceStatus.Initializing: return "GPS запускается…";
                case LocationServiceStatus.Failed: return "GPS не запустился";
                case LocationServiceStatus.Stopped: return "GPS остановлен";
            }
            var d = Input.location.lastData;
            string s = $"GPS: точность {d.horizontalAccuracy:F0} м";
            if (Input.compass.enabled && Input.compass.timestamp > 0)
                s += $", компас {Input.compass.trueHeading:F0}°" + (Input.compass.headingAccuracy >= 0 ? $" (±{Input.compass.headingAccuracy:F0}°)" : "");
            return s;
        }

        /// <summary>Writes the latest fix and compass reading when they are new. <paramref name="clockMs"/>: now, on the frames' clock.</summary>
        public void Poll(double clockMs)
        {
            if (Input.location.status == LocationServiceStatus.Running)
            {
                var d = Input.location.lastData;
                if (d.timestamp != _lastFixS && d.horizontalAccuracy > 0)
                {
                    _lastFixS = d.timestamp;
                    Writer.Fix(new GeoLogFix
                    {
                        ClockMs = clockMs, LatDeg = d.latitude, LonDeg = d.longitude,
                        AltM = d.verticalAccuracy > 0 ? d.altitude : (double?)null, AccuracyM = d.horizontalAccuracy,
                        AltAccuracyM = d.verticalAccuracy > 0 ? d.verticalAccuracy : (double?)null, FixTimeS = d.timestamp,
                    });
                }
            }
            if (Input.compass.enabled && Input.compass.timestamp > 0 && Input.compass.timestamp != _lastCompassS)
            {
                _lastCompassS = Input.compass.timestamp;
                Writer.Compass(new GeoLogCompass
                {
                    ClockMs = clockMs, TrueHeadingDeg = Input.compass.trueHeading, MagneticHeadingDeg = Input.compass.magneticHeading,
                    AccuracyDeg = Input.compass.headingAccuracy,
                });
            }
        }

        public void Dispose() => Writer.Dispose();
    }
}
