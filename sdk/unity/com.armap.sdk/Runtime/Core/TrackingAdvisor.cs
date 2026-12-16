namespace ArMap.Sdk
{
    /// <summary>What the player should do now so that the tracker can work (the game shows it in its own words).</summary>
    public enum TrackingAdvice
    {
        /// <summary>Nothing: tracking works.</summary>
        None,
        /// <summary>No pose yet: point the camera at the printed marker.</summary>
        FindMarker,
        /// <summary>The pose comes from the marker alone and no map is being built: move the phone slowly sideways
        /// (20–30 cm) while keeping the marker in view. A phone held still in front of the marker never gets a map, so
        /// tracking is lost as soon as the marker leaves the view (seen in the first Galaxy A51 recordings).</summary>
        MoveSideways,
        /// <summary>Tracking was lost: go back to the marker.</summary>
        ReturnToMarker,
    }

    /// <summary>
    /// Turns the native tracker's answers into one <see cref="TrackingAdvice"/>, with short delays so the advice does
    /// not flicker. Engine-free; feed it every result with its time.
    /// </summary>
    public sealed class TrackingAdvisor
    {
        /// <summary>Seconds of marker-only poses, added up since the last map pose (short losses in between do not
        /// reset it), before <see cref="TrackingAdvice.MoveSideways"/>.</summary>
        public double MarkerOnlyS = 0.5;
        /// <summary>A gap between two answers counts at most this long, seconds.</summary>
        public double MaxGapS = 0.2;
        /// <summary>Seconds without a pose (after having one) before <see cref="TrackingAdvice.ReturnToMarker"/>.</summary>
        public double LostS = 0.5;

        public TrackingAdvice Advice { get; private set; } = TrackingAdvice.FindMarker;

        private double _markerOnly, _lastS = double.NaN, _noPoseSince = double.NaN;
        private bool _hadPose;

        /// <summary>Starts over (tracker reset).</summary>
        public void Reset()
        {
            _markerOnly = 0;
            _lastS = _noPoseSince = double.NaN;
            _hadPose = false;
            Advice = TrackingAdvice.FindMarker;
        }

        /// <summary>One tracker answer at time <paramref name="nowS"/> (seconds, increasing).</summary>
        public TrackingAdvice Step(in NativeTrackerResult r, double nowS)
        {
            double dt = double.IsNaN(_lastS) ? 0 : System.Math.Max(0, System.Math.Min(MaxGapS, nowS - _lastS));
            _lastS = nowS;
            if (r.HasPose)
            {
                _hadPose = true;
                _noPoseSince = double.NaN;
                if (r.Source == NativePoseSource.Marker) _markerOnly += dt;
                else _markerOnly = 0;
                Advice = r.Source == NativePoseSource.Marker && _markerOnly >= MarkerOnlyS ? TrackingAdvice.MoveSideways : TrackingAdvice.None;
                return Advice;
            }
            if (!_hadPose) return Advice = TrackingAdvice.FindMarker;
            if (double.IsNaN(_noPoseSince)) _noPoseSince = nowS;
            if (nowS - _noPoseSince >= LostS) Advice = TrackingAdvice.ReturnToMarker;
            return Advice;
        }
    }
}
