using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Threading;

namespace ArMap.Sdk
{
    /// <summary>One frame's answer from <see cref="TrackingWorker{TFrame}"/>.</summary>
    public readonly struct TrackedFrame
    {
        public readonly double CaptureMonotonicMs;
        public readonly FrameSample Sample;
        public readonly NativeTrackerResult Result;
        /// <summary>Time the worker spent on the frame (grey conversion, detector, tracker, recording), ms.</summary>
        public readonly double WorkMs;
        public TrackedFrame(double captureMonotonicMs, FrameSample sample, NativeTrackerResult result, double workMs)
        {
            CaptureMonotonicMs = captureMonotonicMs;
            Sample = sample;
            Result = result;
            WorkMs = workMs;
        }
    }

    /// <summary>
    /// Runs a <see cref="NativeTrackingSource"/> on its own thread, so the detector and the tracker (several ms per
    /// frame on a phone) stay off the game's main thread. The caller hands in camera frames (<see cref="Submit"/>) and
    /// IMU readings (<see cref="AddImu"/>) and takes answers (<see cref="TryTake"/>), all from one thread. At most one
    /// frame waits: a newer one replaces it (counted in <see cref="Dropped"/>), so a slow phone tracks the latest image
    /// instead of falling behind; IMU readings are never dropped and reach the tracker before the next frame.
    /// <typeparamref name="TFrame"/> is the caller's image type (e.g. Unity Color32[]); the worker turns it into grey
    /// with the given converter, then gives the buffer back for reuse (<see cref="Rent"/>).
    /// Anything else that touches <see cref="Source"/> from another thread (recording, reset, map points) must hold
    /// <see cref="Gate"/>.
    /// </summary>
    public sealed class TrackingWorker<TFrame> : IDisposable where TFrame : class
    {
        /// <summary>Converts a frame (width, height) into grey (row 0 at the top), reusing the given buffer when it fits.</summary>
        public delegate byte[] ToGrey(TFrame frame, int width, int height, byte[] reuse);

        public NativeTrackingSource Source { get; }
        /// <summary>Held by the worker while it steps a frame; hold it to use <see cref="Source"/> from another thread.</summary>
        public object Gate { get; } = new object();
        /// <summary>Frames replaced by a newer one before the worker got to them.</summary>
        public int Dropped => Volatile.Read(ref _dropped);
        /// <summary>Frames stepped.</summary>
        public int Processed => Volatile.Read(ref _processed);
        /// <summary>Frames the tracker refused (e.g. too large, time going backwards).</summary>
        public int Refused => Volatile.Read(ref _refused);
        /// <summary>The last unexpected error on the worker thread (it goes on with the next frame), or null.</summary>
        public Exception LastError { get; private set; }

        private readonly ToGrey _toGrey;
        private readonly object _q = new object();
        private readonly Thread _thread;
        private readonly Queue<TrackedFrame> _done = new Queue<TrackedFrame>();
        private readonly Stack<TFrame> _free = new Stack<TFrame>();
        private List<ImuReading> _imu = new List<ImuReading>();
        private List<ImuReading> _imuWork = new List<ImuReading>();
        private TFrame _pending;
        private int _pw, _ph;
        private double _pms;
        private CameraIntrinsics _pk;
        private RigidPose? _pref;
        private bool _stop;
        private int _dropped, _processed, _refused;
        private byte[] _grey;

        public TrackingWorker(NativeTrackingSource source, ToGrey toGrey, string threadName = "ArMap tracker")
        {
            Source = source ?? throw new ArgumentNullException(nameof(source));
            _toGrey = toGrey ?? throw new ArgumentNullException(nameof(toGrey));
            _thread = new Thread(Loop) { IsBackground = true, Name = threadName };
            _thread.Start();
        }

        /// <summary>A frame buffer the worker is done with (null: none yet; allocate one).</summary>
        public TFrame Rent()
        {
            lock (_q) return _free.Count > 0 ? _free.Pop() : null;
        }

        /// <summary>
        /// Queue a frame (the worker owns it until it comes back through <see cref="Rent"/>). A frame still waiting is
        /// replaced and recycled. Capture times must not go backwards.
        /// </summary>
        public void Submit(TFrame frame, int width, int height, double captureMonotonicMs, CameraIntrinsics k)
            => Submit(frame, width, height, captureMonotonicMs, k, null);

        /// <summary>
        /// As <see cref="Submit(TFrame, int, int, double, CameraIntrinsics)"/>, with an outside reference's camera on this
        /// frame for <see cref="NativeTrackingSource.Comparison"/> and the recording (see NativeTrackingSource.Step).
        /// </summary>
        public void Submit(TFrame frame, int width, int height, double captureMonotonicMs, CameraIntrinsics k, RigidPose? reference)
        {
            if (frame == null) throw new ArgumentNullException(nameof(frame));
            lock (_q)
            {
                if (_stop) throw new ObjectDisposedException(nameof(TrackingWorker<TFrame>));
                if (_pending != null) { _free.Push(_pending); _dropped++; }
                _pending = frame;
                _pw = width;
                _ph = height;
                _pms = captureMonotonicMs;
                _pk = k;
                _pref = reference;
                Monitor.Pulse(_q);
            }
        }

        /// <summary>
        /// IMU readings stamped up to the next submitted frame: given to the tracker when its IMU input is on
        /// (<see cref="NativeTrackingSource.PushImu"/>), otherwise only written to a recording
        /// (<see cref="NativeTrackingSource.RecordImu"/>).
        /// </summary>
        public void AddImu(ImuReading reading)
        {
            lock (_q) _imu.Add(reading);
        }

        /// <summary>The oldest answer not taken yet.</summary>
        public bool TryTake(out TrackedFrame frame)
        {
            lock (_q)
            {
                if (_done.Count > 0) { frame = _done.Dequeue(); return true; }
            }
            frame = default;
            return false;
        }

        /// <summary>Blocks until no frame is waiting or being stepped (tests, shutdown). False on timeout.</summary>
        public bool WaitIdle(int timeoutMs = Timeout.Infinite)
        {
            var sw = Stopwatch.StartNew();
            lock (_q)
            {
                while (_pending != null || _busy)
                {
                    int left = timeoutMs == Timeout.Infinite ? Timeout.Infinite : timeoutMs - (int)sw.ElapsedMilliseconds;
                    if (timeoutMs != Timeout.Infinite && left <= 0) return false;
                    Monitor.Wait(_q, left);
                }
                return true;
            }
        }

        private bool _busy;

        private void Loop()
        {
            var sw = new Stopwatch();
            while (true)
            {
                TFrame frame;
                int w, h;
                double ms;
                CameraIntrinsics k;
                RigidPose? reference;
                lock (_q)
                {
                    while (_pending == null && !_stop) Monitor.Wait(_q);
                    if (_stop) return;
                    frame = _pending;
                    _pending = null;
                    w = _pw; h = _ph; ms = _pms; k = _pk; reference = _pref;
                    (_imu, _imuWork) = (_imuWork, _imu);  // readings up to this frame
                    _busy = true;
                }
                sw.Restart();
                bool ok = false;
                TrackedFrame answer = default;
                try
                {
                    _grey = _toGrey(frame, w, h, _grey);
                    lock (_q) _free.Push(frame);
                    frame = null;
                    lock (Gate)
                    {
                        if (_imuWork.Count > 0)
                        {
                            try
                            {
                                if (Source.Tracker.ImuEnabled) Source.PushImu(_imuWork);
                                else Source.RecordImu(_imuWork);
                            }
                            catch (ArgumentException) { }  // a bad reading: the batch is skipped, the frame still goes
                        }
                        var sample = Source.Step(ms, _grey, w, h, k, reference);
                        answer = new TrackedFrame(ms, sample, Source.Last, sw.Elapsed.TotalMilliseconds);
                        ok = true;
                    }
                }
                catch (ArgumentException) { Interlocked.Increment(ref _refused); }
                catch (Exception e) { LastError = e; }
                finally
                {
                    _imuWork.Clear();
                    lock (_q)
                    {
                        if (frame != null) _free.Push(frame);
                        if (ok) { _done.Enqueue(answer); _processed++; }
                        _busy = false;
                        Monitor.PulseAll(_q);
                    }
                }
            }
        }

        /// <summary>Stops the thread (after the frame in hand). Does not dispose <see cref="Source"/>.</summary>
        public void Dispose()
        {
            lock (_q)
            {
                if (_stop) return;
                _stop = true;
                Monitor.PulseAll(_q);
            }
            _thread.Join();
        }
    }
}
