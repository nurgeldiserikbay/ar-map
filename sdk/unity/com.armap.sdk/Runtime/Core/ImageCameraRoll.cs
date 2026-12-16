using System;

namespace ArMap.Sdk
{
    /// <summary>
    /// The CPU camera image of ARCore / ARKit is in the sensor's own orientation, while the camera pose the platform
    /// reports is the screen camera's: the two differ by a roll about the view axis (a multiple of 90°, e.g. −90° for a
    /// usual back camera in portrait). Markers detected in that image need the image camera's pose. This finds the roll:
    /// it starts from the expected one (from the screen orientation) and confirms or replaces it with markers lying on
    /// the floor, whose normal must point up in the gravity-aligned session: only the right roll does that when the
    /// camera looks at the floor at a slant. Once <see cref="Agree"/> images in a row pick the same roll it is locked.
    /// A camera looking straight down cannot tell (every roll keeps the normal vertical), so such images are skipped.
    /// Engine-free.
    /// </summary>
    public sealed class ImageCameraRoll
    {
        /// <summary>Images in a row that must pick the same roll before it is locked.</summary>
        public int Agree = 5;
        /// <summary>Only images whose view axis is at least this far from straight down count, degrees.</summary>
        public double MinTiltDeg = 25;
        /// <summary>The chosen roll must put the marker normal within this many degrees of up…</summary>
        public double MaxNormalDeg = 15;
        /// <summary>…and every other roll further than this from up, degrees.</summary>
        public double OthersAboveDeg = 35;

        /// <summary>Roll in use, degrees: 0, 90, 180 or 270 (counter-clockwise about the camera's view axis, seen from behind).</summary>
        public int RollDeg { get; private set; }
        /// <summary>True once markers confirmed the roll.</summary>
        public bool Locked { get; private set; }
        /// <summary>True when the markers chose a roll different from the expected one.</summary>
        public bool Corrected { get; private set; }

        private int _candidate = -1, _count;

        public ImageCameraRoll(int expectedRollDeg = 0) { RollDeg = Normalize(expectedRollDeg); }

        /// <summary>Sets the expected roll (e.g. after the screen turned) unless the markers already locked one.</summary>
        public void Expect(int rollDeg)
        {
            if (!Locked) RollDeg = Normalize(rollDeg);
        }

        /// <summary>Starts over (new session, camera switched).</summary>
        public void Reset(int expectedRollDeg)
        {
            Locked = Corrected = false;
            _candidate = -1;
            _count = 0;
            RollDeg = Normalize(expectedRollDeg);
        }

        public static int Normalize(int deg) => ((deg % 360) + 360) % 360 / 90 * 90;

        /// <summary>
        /// The usual roll for a back camera whose sensor is mounted landscape (sensor orientation 90°, almost all
        /// Android phones): the angle the screen content is turned from the phone's natural portrait, 0/90/180/270
        /// counter-clockwise, as Unity's ScreenOrientation Portrait/LandscapeLeft/PortraitUpsideDown/LandscapeRight.
        /// </summary>
        public static int ExpectedRollDeg(int screenAngleCcwDeg, int sensorOrientationDeg = 90) => Normalize(screenAngleCcwDeg - sensorOrientationDeg);

        /// <summary>session ← image camera (ar-map camera axes: +Y up the image, looking along −Z).</summary>
        public static RigidPose ImageCamera(RigidPose sessionFromScreenCamera, int rollDeg)
        {
            double h = Normalize(rollDeg) * Math.PI / 360;
            return Poses.Compose(sessionFromScreenCamera, new RigidPose(new V3(0, 0, 0), new Q4(0, 0, Math.Sin(h), Math.Cos(h))));
        }

        /// <summary>session ← image camera with the roll in use.</summary>
        public RigidPose ImageCamera(RigidPose sessionFromScreenCamera) => ImageCamera(sessionFromScreenCamera, RollDeg);

        /// <summary>
        /// One floor marker seen in the image (its pose in the CV image camera). Returns true when this image counted.
        /// Session must be gravity-aligned with +Y up (ARCore / ARKit world tracking).
        /// </summary>
        public bool Observe(RigidPose sessionFromScreenCamera, RigidPose cvFromMarker)
        {
            if (Locked || !sessionFromScreenCamera.IsRigid || !cvFromMarker.IsRigid) return false;
            var forward = sessionFromScreenCamera.Q.Rotate(new V3(0, 0, -1));
            double tilt = Math.Acos(Math.Max(-1, Math.Min(1, -forward.Y))) * 180 / Math.PI;  // 0 = straight down
            if (tilt < MinTiltDeg) return false;
            int best = -1;
            double bestDeg = double.PositiveInfinity, secondDeg = double.PositiveInfinity;
            for (int r = 0; r < 360; r += 90)
            {
                var m = CameraMarkerFusion.SessionFromMarker(ImageCamera(sessionFromScreenCamera, r), cvFromMarker);
                var n = m.Q.Rotate(new V3(0, 0, 1));
                double deg = Math.Acos(Math.Max(-1, Math.Min(1, n.Y / Math.Max(1e-12, n.Length)))) * 180 / Math.PI;
                if (deg < bestDeg) { secondDeg = bestDeg; bestDeg = deg; best = r; }
                else if (deg < secondDeg) secondDeg = deg;
            }
            if (!(bestDeg <= MaxNormalDeg) || !(secondDeg >= OthersAboveDeg))
            {
                _candidate = -1;
                _count = 0;
                return false;
            }
            if (best == _candidate) _count++;
            else { _candidate = best; _count = 1; }
            if (_count >= Agree)
            {
                Corrected = best != RollDeg;
                RollDeg = best;
                Locked = true;
            }
            return true;
        }
    }
}
