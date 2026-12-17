using System;
using System.Collections.Generic;

namespace ArMap.Sdk
{
    /// <summary>What still keeps a room capture from being worth saving (flags; none: ready).</summary>
    [Flags]
    public enum RoomCaptureIssue
    {
        None = 0,
        /// <summary>The marker has not been seen yet: the map has no metric frame.</summary>
        NoMarker = 1,
        /// <summary>Too few map points seen often enough to be kept.</summary>
        FewPoints = 2,
        /// <summary>Too few viewing directions / distances covered (see <see cref="ScanCoverage"/>).</summary>
        LowCoverage = 4,
        /// <summary>The camera had no pose for too much of the capture.</summary>
        OftenLost = 8,
        /// <summary>The phone has hardly moved: no parallax, the map is thin.</summary>
        ShortPath = 16,
    }

    /// <summary>The state of a room capture at one moment.</summary>
    public sealed class RoomCaptureQuality
    {
        public double DurationS;
        /// <summary>Share of frames with a pose, 0..1.</summary>
        public double PosedFraction;
        /// <summary>Tracker answers seen, and those with a pose (studio-capture-v1 quality.frames / trackingFrames).</summary>
        public int Frames, PosedFrames;
        /// <summary>Camera path while posed, metres.</summary>
        public double PathM;
        /// <summary>Map points that would go into a draft (seen ≥ MinSeen).</summary>
        public int KeptPoints;
        /// <summary>ScanCoverage score 0..1.</summary>
        public double Coverage;
        public ScanCoverageResult CoverageDetail;
        /// <summary>Where to look next (from the last posed view); Kind Done when every sector is covered.</summary>
        public ScanHint? Hint;
        public RoomCaptureIssue Issues;
        public bool Ready => Issues == RoomCaptureIssue.None;
    }

    /// <summary>
    /// Bookkeeping for the «Съёмка комнаты» (room capture) mode of a capture app, engine-free: fed with every tracker
    /// answer and, now and then, the tracker's map with descriptors, it tells the user how the capture goes (coverage,
    /// lost time, points) and what to do next, and makes the map draft (map-draft-v1, no camera images) to keep on
    /// the phone or send for review. The thresholds in <see cref="Options"/> are first guesses from the synthetic bench,
    /// not measured on phones yet.
    /// </summary>
    public sealed class RoomCapture
    {
        public sealed class Options
        {
            public int MinSeen = 3;
            public int MinPoints = 150;
            public double MinCoverage = 0.4;
            public double MinPosedFraction = 0.85;
            public double MinPathM = 1.0;
            /// <summary>A camera view is kept for coverage at most this often.</summary>
            public double ViewEveryS = 0.5;
            public int MaxViews = 600;
            public ScanCoverageOptions Coverage = new ScanCoverageOptions();
        }

        public readonly Options Opt;
        private readonly List<CameraView> _views = new List<CameraView>();
        private readonly List<V3> _points = new List<V3>();
        private List<MapLandmark> _map = new List<MapLandmark>();
        private double _t0 = double.NaN, _tLast, _tView = double.NegativeInfinity;
        private int _frames, _posed;
        private double _path;
        private V3? _lastC;
        private bool _marker;
        private CameraView? _current;

        public RoomCapture(Options o = null) { Opt = o ?? new Options(); }

        /// <summary>The map last given to <see cref="SetMap"/>.</summary>
        public IReadOnlyList<MapLandmark> Map => _map;

        /// <summary>Start over (a new capture).</summary>
        public void Clear()
        {
            _views.Clear(); _points.Clear(); _map = new List<MapLandmark>();
            _t0 = double.NaN; _tLast = 0; _tView = double.NegativeInfinity;
            _frames = _posed = 0; _path = 0; _lastC = null; _marker = false; _current = null;
        }

        /// <summary>One tracker answer (every frame), with its capture time in milliseconds (monotonic).</summary>
        public void Observe(double tMs, NativeTrackerResult r)
        {
            if (double.IsNaN(_t0)) _t0 = tMs;
            _tLast = tMs;
            _frames++;
            if (!r.HasPose) { _lastC = null; return; }
            _posed++;
            if (r.MarkerUsed) _marker = true;
            var c = r.MapFromCamera.T;
            if (_lastC.HasValue) _path += (c - _lastC.Value).Length;
            _lastC = c;
            var T = ArfrRecorder.CamFromMapCv(r.MapFromCamera);
            var R = new double[9];
            Array.Copy(T, R, 9);
            _current = new CameraView(R, c);
            if ((tMs - _tView) / 1000 >= Opt.ViewEveryS)
            {
                _tView = tMs;
                _views.Add(_current.Value);
                if (_views.Count > Opt.MaxViews) _views.RemoveAt(0);
            }
        }

        /// <summary>The tracker's map with descriptors (e.g. <see cref="NativeTracker.MapExport"/>), every second or so.</summary>
        public void SetMap(IReadOnlyList<MapLandmark> map)
        {
            _map = new List<MapLandmark>(map ?? throw new ArgumentNullException(nameof(map)));
            _points.Clear();
            foreach (var l in _map) if (l.Seen >= Opt.MinSeen) _points.Add(l.X);
        }

        public RoomCaptureQuality Quality()
        {
            var q = new RoomCaptureQuality
            {
                DurationS = double.IsNaN(_t0) ? 0 : (_tLast - _t0) / 1000,
                PosedFraction = _frames == 0 ? 0 : (double)_posed / _frames,
                Frames = _frames,
                PosedFrames = _posed,
                PathM = _path,
                KeptPoints = _points.Count,
            };
            q.CoverageDetail = ScanCoverage.Compute(_views, _points, Opt.Coverage);
            q.Coverage = q.CoverageDetail.Score;
            if (_current.HasValue) q.Hint = ScanCoverage.Hint(q.CoverageDetail, _current.Value, Opt.Coverage);
            if (!_marker) q.Issues |= RoomCaptureIssue.NoMarker;
            if (q.KeptPoints < Opt.MinPoints) q.Issues |= RoomCaptureIssue.FewPoints;
            if (q.Coverage < Opt.MinCoverage) q.Issues |= RoomCaptureIssue.LowCoverage;
            if (q.PosedFraction < Opt.MinPosedFraction) q.Issues |= RoomCaptureIssue.OftenLost;
            if (q.PathM < Opt.MinPathM) q.Issues |= RoomCaptureIssue.ShortPath;
            return q;
        }

        /// <summary>
        /// The capture as a map draft (<see cref="MapDraft.ToJson"/>; points seen ≥ MinSeen). Only map points and
        /// descriptors: no camera images. Throws when nothing is left to save.
        /// </summary>
        public string DraftJson(string spaceId, string mapId, string frameId, string producer = "device")
            => MapDraft.ToJson(_map, new MapDraft.Options { SpaceId = spaceId, MapId = mapId, FrameId = frameId, Producer = producer, MinSeen = Opt.MinSeen });
    }
}
