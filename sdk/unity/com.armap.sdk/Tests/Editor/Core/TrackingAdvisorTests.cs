using ArMap.Sdk;
using NUnit.Framework;

namespace ArMap.Sdk.Tests
{
    public class TrackingAdvisorTests
    {
        private static NativeTrackerResult R(NativeTrackState st, NativePoseSource src, bool pose) =>
            new NativeTrackerResult(0, st, src, pose, src == NativePoseSource.Marker || src == NativePoseSource.MarkerMap, Poses.Identity, null, null, null, pose ? 4 : 0);

        [Test]
        public void StillPhoneAtTheMarkerIsToldToMoveAndThenLostIsToldToReturn()
        {
            var a = new TrackingAdvisor();
            Assert.That(a.Step(R(NativeTrackState.Initializing, NativePoseSource.None, false), 0), Is.EqualTo(TrackingAdvice.FindMarker));
            Assert.That(a.Step(R(NativeTrackState.Tracking, NativePoseSource.Marker, true), 0.1), Is.EqualTo(TrackingAdvice.None));
            Assert.That(a.Step(R(NativeTrackState.Tracking, NativePoseSource.Marker, true), 0.3), Is.EqualTo(TrackingAdvice.None));
            // A short loss between marker-only poses (as on the A51: marker seen in bursts) does not start the count over.
            Assert.That(a.Step(R(NativeTrackState.Lost, NativePoseSource.None, false), 0.4), Is.EqualTo(TrackingAdvice.None));
            Assert.That(a.Step(R(NativeTrackState.Tracking, NativePoseSource.Marker, true), 0.5), Is.EqualTo(TrackingAdvice.None));
            Assert.That(a.Step(R(NativeTrackState.Tracking, NativePoseSource.Marker, true), 0.7), Is.EqualTo(TrackingAdvice.MoveSideways));
            // The map grows: marker + map poses → no advice.
            Assert.That(a.Step(R(NativeTrackState.Tracking, NativePoseSource.MarkerMap, true), 1.3), Is.EqualTo(TrackingAdvice.None));
            // A short loss keeps the last advice; a longer one asks to go back.
            Assert.That(a.Step(R(NativeTrackState.Lost, NativePoseSource.None, false), 2.0), Is.EqualTo(TrackingAdvice.None));
            Assert.That(a.Step(R(NativeTrackState.Lost, NativePoseSource.None, false), 2.6), Is.EqualTo(TrackingAdvice.ReturnToMarker));
            Assert.That(a.Step(R(NativeTrackState.Tracking, NativePoseSource.Map, true), 3.0), Is.EqualTo(TrackingAdvice.None));
            a.Reset();
            Assert.That(a.Advice, Is.EqualTo(TrackingAdvice.FindMarker));
        }
    }
}
