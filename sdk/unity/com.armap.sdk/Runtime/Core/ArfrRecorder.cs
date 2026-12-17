using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;

namespace ArMap.Sdk
{
    /// <summary>
    /// Records what the native tracker gets on a device (grey frames, the detector's refined marker corners, the IMU
    /// stream) and what it answered, as an ARFR2 frame file: the format of the synthetic replays, so the same
    /// recording can be run again through core/tools/tracker_replay on a computer (other builds, rule changes, A/B)
    /// and kept as a test case. Header: "groundTruth":false and the device answers in the reference slot (replay
    /// prints the distance to them). Attach with <see cref="NativeTrackingSource.Recorder"/>.
    ///
    /// With an outside reference on the same frames (<see cref="GroundTruthSource"/>, e.g. ARCore on a phone that has
    /// it) the ground-truth slot holds the reference camera in the reference's own world and the header says
    /// "groundTruth":true,"gtFrame":"world": tracker_replay then fits that world onto the map before measuring
    /// (absolute trajectory error) and prints the tracker's scale against it. Frames without a reference carry a zero
    /// rotation there.
    ///
    /// Files are large (width × height bytes per frame: 640×480 at 30 fps ≈ 9 MB/s); <paramref name="maxBytes"/>
    /// stops recording (<see cref="Full"/>) instead of filling the phone. Recordings contain camera images of the
    /// user's room: they stay on the device unless the user sends them. Needs a seekable stream (the frame count
    /// in the header is written on <see cref="Dispose"/>). One thread at a time.
    /// </summary>
    public sealed class ArfrRecorder : IDisposable
    {
        private const int FramesField = 12;  // digits reserved for the frame count in the header

        private readonly Stream _out;
        private readonly BinaryWriter _w;
        private readonly string _label;
        private readonly long _maxBytes;
        private readonly List<ImuReading> _imu = new List<ImuReading>();
        private long _framesAt = -1;
        private int _width, _height;
        private bool _disposed;

        /// <summary>Frames written.</summary>
        public int Frames { get; private set; }
        /// <summary>Bytes written so far.</summary>
        public long Bytes => _out.Position;
        /// <summary>True once a frame did not fit under the size limit: later frames are dropped.</summary>
        public bool Full { get; private set; }
        public bool Started => _framesAt >= 0;
        /// <summary>
        /// Name of the outside reference whose camera poses go with the frames (e.g. "arcore"); null: none (the
        /// ground-truth slot stays zero). Set before the first frame.
        /// </summary>
        public string GroundTruthSource
        {
            get => _gtSource;
            set
            {
                if (Started) throw new InvalidOperationException("ArfrRecorder: set GroundTruthSource before the first frame");
                _gtSource = value == null ? null : Sanitize(value);
            }
        }
        private string _gtSource;

        /// <param name="output">Seekable, writable; disposed with the recorder.</param>
        /// <param name="label">Free text stored as "scenario" (no personal data: it is printed by the replay).</param>
        /// <param name="maxBytes">Stop before the file grows past this size.</param>
        public ArfrRecorder(Stream output, string label = "device", long maxBytes = 512L << 20)
        {
            if (output == null) throw new ArgumentNullException(nameof(output));
            if (!output.CanSeek || !output.CanWrite) throw new ArgumentException("ArfrRecorder needs a seekable, writable stream");
            if (maxBytes <= 0) throw new ArgumentOutOfRangeException(nameof(maxBytes));
            _out = output;
            _w = new BinaryWriter(output, Encoding.UTF8, leaveOpen: false);
            _label = Sanitize(label ?? "device");
            _maxBytes = maxBytes;
        }

        /// <summary>Header, written before the first frame (the frame size and camera are taken from it).</summary>
        internal void Begin(int width, int height, CameraIntrinsics k, int markerId, double markerSizeM, double[] cameraFromDevice, long imuMinusCameraUs,
            bool outdoor = false)
        {
            if (Started) return;
            _width = width;
            _height = height;
            var c = CultureInfo.InvariantCulture;
            var j = new StringBuilder();
            j.Append("{\"scenario\":\"").Append(_label).Append("\",\"device\":true");
            if (_gtSource != null) j.Append(",\"groundTruth\":true,\"gtFrame\":\"world\",\"groundTruthSource\":\"").Append(_gtSource).Append('"');
            else j.Append(",\"groundTruth\":false");
            j.Append(",\"reference\":\"device-native\"");
            j.Append(",\"width\":").Append(width).Append(",\"height\":").Append(height);
            j.Append(",\"K\":{\"fx\":").Append(k.Fx.ToString("R", c)).Append(",\"fy\":").Append(k.Fy.ToString("R", c))
                .Append(",\"cx\":").Append(k.Cx.ToString("R", c)).Append(",\"cy\":").Append(k.Cy.ToString("R", c)).Append('}');
            // The tracker ran in outdoor mode: tracker_replay turns it on for the replay too.
            if (outdoor) j.Append(",\"outdoor\":true");
            j.Append(",\"markerId\":").Append(markerId).Append(",\"markerSizeM\":").Append(markerSizeM.ToString("R", c)).Append(",\"fps\":0");
            if (cameraFromDevice != null)
            {
                j.Append(",\"imu\":{\"offsetMs\":").Append((imuMinusCameraUs / 1000.0).ToString("R", c)).Append(",\"screenAngleDeg\":0,\"cameraFromDevice\":[");
                for (int i = 0; i < 9; i++) j.Append(i > 0 ? "," : "").Append(cameraFromDevice[i].ToString("R", c));
                j.Append("]}");
            }
            j.Append(",\"frames\":");
            var head = Encoding.UTF8.GetBytes(j.ToString());
            var tail = Encoding.UTF8.GetBytes(new string(' ', FramesField) + "}");
            _w.Write(Encoding.ASCII.GetBytes("ARFR2\n"));
            _w.Write((uint)(head.Length + tail.Length));
            _w.Write(head);
            _framesAt = _out.Position;
            _w.Write(tail);
            PatchFrames();
        }

        /// <summary>IMU readings given to the tracker; written with the next frame.</summary>
        internal void AddImu(IReadOnlyList<ImuReading> samples)
        {
            if (samples == null || Full) return;
            for (int i = 0; i < samples.Count; i++) _imu.Add(samples[i]);
        }

        /// <summary>
        /// One frame as the tracker got it and its answer, and the reference camera on it (world_from_camera in the
        /// reference's world, right-handed Y-up, camera looking along −Z as the tracker's) when there is one.
        /// </summary>
        internal void Frame(long timestampUs, byte[] grey, int width, int height, IReadOnlyList<ArucoMarker> markersOrNull, NativeTrackerResult r,
            RigidPose? referenceWorldFromCamera = null)
        {
            if (_disposed) throw new ObjectDisposedException(nameof(ArfrRecorder));
            if (!Started) throw new InvalidOperationException("ArfrRecorder: Begin first");
            if (Full) return;
            if (width != _width || height != _height) { Full = true; return; }  // one frame size per file
            int nm = markersOrNull?.Count ?? 0;
            long size = 8 + 96 + 1 + 4 + nm * 68L + 4 + _imu.Count * 56L + (long)width * height + 2 + 96;
            if (_out.Position + size > _maxBytes) { Full = true; _imu.Clear(); return; }
            _w.Write(timestampUs / 1000.0);
            if (_gtSource != null && referenceWorldFromCamera.HasValue && referenceWorldFromCamera.Value.IsRigid)
                foreach (var v in CamFromMapCv(referenceWorldFromCamera.Value)) _w.Write(v);
            else
                for (int i = 0; i < 12; i++) _w.Write(0.0);  // no ground truth on this frame
            _w.Write((byte)(markersOrNull != null ? 1 : 0));
            _w.Write((uint)nm);
            for (int i = 0; i < nm; i++)
            {
                var m = markersOrNull[i];
                _w.Write(m.Id);
                foreach (var p in m.Corners) { _w.Write(p.X); _w.Write(p.Y); }
            }
            _w.Write((uint)_imu.Count);
            foreach (var x in _imu)
            {
                _w.Write(x.TimestampUs / 1000.0);
                _w.Write(x.Gyro.X); _w.Write(x.Gyro.Y); _w.Write(x.Gyro.Z);
                _w.Write(x.Accel.X); _w.Write(x.Accel.Y); _w.Write(x.Accel.Z);
            }
            _imu.Clear();
            _w.Write(grey, 0, width * height);
            _w.Write((byte)(r.HasPose ? 1 : 0));
            _w.Write((byte)r.State);
            var t = CamFromMapCv(r.HasPose ? r.MapFromCamera : default);
            foreach (var v in t) _w.Write(r.HasPose ? v : 0.0);
            Frames++;
        }

        /// <summary>
        /// cam_from_map in CV camera axes (R row-major, then t) from the tracker's map_from_camera (graphics camera
        /// axes): the convention of the frame files (as from_result in core/tools/tracker_replay.cpp).
        /// </summary>
        public static double[] CamFromMapCv(RigidPose mapFromCamera)
        {
            var q = mapFromCamera.Q;
            double x = q.X, y = q.Y, z = q.Z, w = q.W;
            var M = new[]
            {
                1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
                2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
                2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
            };
            var T = new double[12];
            for (int r = 0; r < 3; r++)
                for (int c = 0; c < 3; c++) T[r * 3 + c] = M[c * 3 + r] * (r == 0 ? 1.0 : -1.0);
            var p = mapFromCamera.T;
            for (int r = 0; r < 3; r++) T[9 + r] = -(T[r * 3] * p.X + T[r * 3 + 1] * p.Y + T[r * 3 + 2] * p.Z);
            return T;
        }

        private void PatchFrames()
        {
            long end = _out.Position;
            _out.Position = _framesAt;
            _w.Write(Encoding.ASCII.GetBytes(Frames.ToString(CultureInfo.InvariantCulture).PadRight(FramesField)));
            _out.Position = end;
        }

        private static string Sanitize(string s)
        {
            var b = new StringBuilder();
            foreach (char ch in s) if (char.IsLetterOrDigit(ch) || ch == '-' || ch == '_' || ch == '.') b.Append(ch);
            return b.Length > 0 ? b.ToString(0, Math.Min(b.Length, 64)) : "device";
        }

        /// <summary>Writes the frame count into the header and closes the stream.</summary>
        public void Dispose()
        {
            if (_disposed) return;
            _disposed = true;
            if (Started) PatchFrames();
            _w.Flush();
            _w.Dispose();
        }
    }
}
