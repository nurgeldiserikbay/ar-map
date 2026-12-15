using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using System.Linq;
using ArMap.Sdk;
using NUnit.Framework;

namespace ArMap.Sdk.Tests
{
    public class SessionTests
    {
        private static readonly RigidPose Yaw90 = new RigidPose(new V3(1, 0, -2), new Q4(0, System.Math.Sqrt(0.5), 0, System.Math.Sqrt(0.5)));
        private static FrameSample Ok(double t, WorldTracking w = WorldTracking.Tracking) => new FrameSample(t, w, RoomFix.Ok(Yaw90, Consistency.Consistent));
        private static FrameSample None(double t, WorldTracking w = WorldTracking.Tracking) => new FrameSample(t, w, RoomFix.NoFix);

        private sealed class Rig
        {
            public readonly MarkerSpatialSession S;
            public readonly List<PoseEstimate> Poses = new List<PoseEstimate>();
            public readonly List<TrackingState> States = new List<TrackingState>();
            public Rig(bool world, double freeze = 300)
            {
                S = new MarkerSpatialSession("room-1", "r3", world, freeze, "s1");
                S.SubscribePose(Poses.Add);
                S.SubscribeState(States.Add);
            }
            public void Step(FrameSample f) { S.Push(f); S.Pump(); }
        }

        [Test]
        public void Capabilities()
        {
            var a = new MarkerSpatialSession("m", "1", true).Capabilities();
            Assert.That(a.Mode, Is.EqualTo(SessionMode.Standard));
            Assert.That(a.Flags[Capability.Metric6Dof].Status, Is.EqualTo(Availability.Available));
            var b = new MarkerSpatialSession("m", "1", false).Capabilities();
            Assert.That(b.Mode, Is.EqualTo(SessionMode.Light));
            Assert.That(b.Submode, Is.EqualTo("marker-relative"));
            Assert.That(b.Flags[Capability.Metric6Dof].Status, Is.EqualTo(Availability.Unavailable));
            Assert.That(b.Flags.Count, Is.EqualTo(11));
            Assert.Throws<SdkException>(() => new MarkerSpatialSession("", "1", true));
            Assert.Throws<SdkException>(() => new MarkerSpatialSession("m", "1", true, -1));
        }

        [Test]
        public void Estimate_FieldsAndLatestWins()
        {
            var r = new Rig(true);
            r.S.Push(Ok(1));
            r.S.Push(new FrameSample(2, WorldTracking.Tracking, RoomFix.Ok(new RigidPose(new V3(5, 0, 0), Q4.Identity), Consistency.Consistent)));
            r.S.Pump();
            Assert.That(r.Poses, Has.Count.EqualTo(1));
            var p = r.Poses[0];
            Assert.That(p.Pose.Transform.T.X, Is.EqualTo(5));
            Assert.That(p.Pose.Parent, Is.EqualTo(new FrameRef(FrameKind.Session, "s1", "1", MarkerSpatialSession.LocalConvention)));
            Assert.That(p.Pose.Child, Is.EqualTo(new FrameRef(FrameKind.Map, "room-1", "r3", MarkerSpatialSession.LocalConvention)));
            Assert.That(p.Calibrated, Is.False);
            Assert.That(p.Covariance6, Is.Null);
            Assert.That(p.ObservedDofs, Has.Length.EqualTo(6));
            Assert.That(p.SessionEpoch, Is.EqualTo("s1#1"));
            Assert.That(r.States, Is.EqualTo(new[] { TrackingState.Tracking }));
        }

        [Test]
        public void RejectsStaleAndInvalid()
        {
            var r = new Rig(true);
            Assert.That(r.S.Push(Ok(5)), Is.True);
            Assert.That(r.S.Push(Ok(5)), Is.False);
            Assert.That(r.S.Push(Ok(4)), Is.False);
            Assert.That(r.S.Push(new FrameSample(6, WorldTracking.Tracking, RoomFix.Ok(new RigidPose(new V3(0, 0, 0), new Q4(0, 0, 0, 3)), Consistency.Consistent))), Is.False);
            Assert.That(r.S.Push(Ok(double.NaN)), Is.False);
        }

        [Test]
        public void Standard_LossAndNewEpoch()
        {
            var r = new Rig(true);
            r.Step(Ok(1));
            r.Step(None(2));
            Assert.That(r.Poses.Last().Tracking, Is.EqualTo(TrackingState.Tracking));
            r.Step(None(3, WorldTracking.Limited));
            Assert.That(r.Poses.Last().Tracking, Is.EqualTo(TrackingState.Limited));
            r.Step(None(4, WorldTracking.Lost));
            Assert.That(r.States.Last(), Is.EqualTo(TrackingState.Lost));
            int n = r.Poses.Count;
            r.Step(None(5));
            Assert.That(r.Poses.Count, Is.EqualTo(n));
            r.Step(Ok(6));
            Assert.That(r.Poses.Last().SessionEpoch, Is.EqualTo("s1#2"));
        }

        [Test]
        public void Standard_PoseBeforeLossNeverDelivered()
        {
            var r = new Rig(true);
            r.S.Push(Ok(1));
            r.S.Push(None(2, WorldTracking.Lost));
            r.S.Pump();
            Assert.That(r.Poses, Is.Empty);
            Assert.That(r.States, Is.EqualTo(new[] { TrackingState.Lost }));
        }

        [Test]
        public void Standard_Conflict()
        {
            var r = new Rig(true);
            r.Step(new FrameSample(1, WorldTracking.Tracking, RoomFix.ConflictFix));
            Assert.That(r.Poses, Is.Empty);
            r.Step(Ok(2));
            r.Step(new FrameSample(3, WorldTracking.Tracking, RoomFix.ConflictFix));
            Assert.That(r.Poses.Last().Tracking, Is.EqualTo(TrackingState.Limited));
            Assert.That(r.Poses.Last().Consistency, Is.EqualTo(Consistency.Conflict));
        }

        [Test]
        public void Light_FreezeThenLost()
        {
            var r = new Rig(false, 300);
            r.Step(Ok(1000, WorldTracking.None));
            r.Step(None(1200, WorldTracking.None));
            Assert.That(r.Poses.Last().Tracking, Is.EqualTo(TrackingState.Limited));
            Assert.That(r.Poses.Last().CaptureMonotonicMs, Is.EqualTo(1000));
            r.Step(None(1301, WorldTracking.None));
            Assert.That(r.States.Last(), Is.EqualTo(TrackingState.Lost));
            r.Step(Ok(1500, WorldTracking.None));
            Assert.That(r.Poses.Last().SessionEpoch, Is.EqualTo("s1#2"));
            r.S.Tick(1700); r.S.Pump();
            Assert.That(r.States.Last(), Is.EqualTo(TrackingState.Tracking));
            r.S.Tick(1801); r.S.Pump();
            Assert.That(r.States.Last(), Is.EqualTo(TrackingState.Lost));
        }

        [Test]
        public async Task Stop_IdempotentNoCallbacksAfter()
        {
            var r = new Rig(true);
            r.S.Push(Ok(1));
            await r.S.StopAsync();
            await r.S.StopAsync();
            r.S.Pump();
            Assert.That(r.States, Is.EqualTo(new[] { TrackingState.Stopped }));
            Assert.That(r.Poses, Is.Empty);
            Assert.That(r.S.Push(Ok(2)), Is.False);
            var e = (await AsyncAssert.ThrowsAsync<SdkException>(() => r.S.CreateAnchorAsync(new AnchorCreate())));
            Assert.That(e.Code, Is.EqualTo(SdkErrorCode.Cancelled));
        }

        [Test]
        public void Subscription_DisposeStopsDelivery()
        {
            var s = new MarkerSpatialSession("m", "1", true);
            var got = new List<PoseEstimate>();
            var sub = s.SubscribePose(got.Add);
            s.Push(Ok(1)); s.Pump();
            sub.Dispose();
            s.Push(Ok(2)); s.Pump();
            Assert.That(got, Has.Count.EqualTo(1));
        }

        [Test]
        public async Task Localize_ResolvesCancelsAndValidates()
        {
            ISpatialSession api = new MarkerSpatialSession("m", "1", true);
            var s = (MarkerSpatialSession)api;
            var t = api.LocalizeAsync(new LocalizationRequest { MapId = "m" });
            s.Push(Ok(1)); s.Pump();
            Assert.That((await t).Tracking, Is.EqualTo(TrackingState.Tracking));
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => api.LocalizeAsync(new LocalizationRequest { MapId = "x" }))).Code, Is.EqualTo(SdkErrorCode.InvalidArgument));
            using (var cts = new CancellationTokenSource())
            {
                var c = api.LocalizeAsync(new LocalizationRequest(), cts.Token);
                cts.Cancel();
                Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => c)).Code, Is.EqualTo(SdkErrorCode.Cancelled));
            }
            var pending = api.LocalizeAsync(new LocalizationRequest());
            await api.StopAsync();
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => pending)).Code, Is.EqualTo(SdkErrorCode.Cancelled));
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => api.LocalizeAsync(new LocalizationRequest()))).Code, Is.EqualTo(SdkErrorCode.Cancelled));
        }

        [Test]
        public async Task ServerCallsUnsupported()
        {
            var s = new MarkerSpatialSession("m", "1", true);
            var create = new AnchorCreate { Pose = Poses.Identity, IdempotencyKey = "k" };
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => s.CreateAnchorAsync(create))).Code, Is.EqualTo(SdkErrorCode.Unsupported));
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => s.ResolveAnchorAsync("a"))).Code, Is.EqualTo(SdkErrorCode.Unsupported));
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => s.NearbyAnchorsAsync(new NearbyQuery { RadiusM = 10 }))).Code, Is.EqualTo(SdkErrorCode.Unsupported));
            Assert.That((await AsyncAssert.ThrowsAsync<SdkException>(() => s.CheckSceneAsync(new SceneCheckRequest()))).Code, Is.EqualTo(SdkErrorCode.Unsupported));
            Assert.That(s.Capabilities().Flags[Capability.SharedAnchors].Status, Is.EqualTo(Availability.Unavailable));
        }
    }
}
