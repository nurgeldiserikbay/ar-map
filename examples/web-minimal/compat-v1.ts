// Compile-only legacy game consumer, pinned to the 2026-12-18 pilot interface.
// Import the actual installed tarball, not source files or current inferred types.
// Keep legacy arguments and result expectations fixed when the SDK evolves.
import {
  startVoTracking, MarkerSpatialSession, RenderPoseFilter,
  markerSvg, voFrameSample, voCameraPose, poseToEngine,
  roomColliders, roomOccluderMesh, floorSpot,
  type VoFrame, type VoTracking, type RoomGeometry, type MapContext,
  type AnchorRecord, type TrackingState, type SpatialSession,
} from '@ar-map/sdk-web';
import { WorldTrackingMonitor, voWorldTracking, xrWorldTracking } from '@ar-map/sdk-web/world-tracking';
import { LightEstimator, shadowSettings, floorShadow } from '@ar-map/sdk-web/light';
import { HandOcclusion, categoryToMask, occluderCard } from '@ar-map/sdk-web/hand-occlusion';

type Vec = [number, number, number];
type Quat = [number, number, number, number];
type OldPose = { t: Vec; q: Quat };
type OldWorldState = 'initializing' | 'tracking' | 'limited' | 'lost';
type OldTrackingState = OldWorldState | 'stopped';
type OldFrameRef = { kind: 'session' | 'map' | 'anchor' | 'marker' | 'enu' | 'ecef' | 'camera'; id: string; revision: string; convention: string };
type OldContext = { spaceId: string; mapId: string; frameId: string; mapRevision: string; generation: number };
type OldAnchor = {
  id: string; pose: OldPose & { parent: OldFrameRef; child: OldFrameRef };
  createdRevision: string; mapRevision: string; generation: number;
  covariance6: readonly number[] | null; anchorVersion?: string;
};

export async function legacyGame(video: HTMLVideoElement, rgba: Uint8Array) {
  const tracker: VoTracking = await startVoTracking({ video, marker: { id: 0, sizeM: 0.15 } });
  const session = new MarkerSpatialSession({ mapId: 'room', mapRevision: '1', worldTracking: true, source: 'ar-map-vo' });
  const spatial: SpatialSession = session;
  const filter = new RenderPoseFilter();
  const monitor = new WorldTrackingMonitor(0);
  const onState = (state: OldTrackingState): void => { void state; };
  const offState: () => void = spatial.subscribeState(onState);
  const off: () => void = tracker.onFrame((frame: VoFrame) => {
    const clock: number = frame.out.tMs;
    const state: OldWorldState = frame.out.state;
    const trackingState: TrackingState = state;
    const camera: OldPose | null = voCameraPose(frame.out);
    const accepted: boolean = session.push(voFrameSample(frame.out));
    monitor.update(clock, voWorldTracking(state));
    const shown: OldWorldState = monitor.state(clock);
    const fy: number = frame.K.fy;
    const height: number = frame.K.height;
    filter.push(clock, camera, clock);
    const pose: OldPose | null = filter.at(clock);
    if (pose) {
      const converted: OldPose = poseToEngine(pose, 'lh');
      void converted;
    }
    void [accepted, trackingState, shown, fy, height];
  });
  const gyro: () => void = tracker.onGyro((t, w) => filter.pushGyro(t, w));
  const error: () => void = tracker.onError((message: string) => { void message; });
  monitor.update(0, xrWorldTracking({ emulatedPosition: false }));
  const geometry: RoomGeometry | null = await tracker.roomGeometry();
  if (geometry) {
    const version: 'room-geometry-v0' = geometry.version;
    const free: 'free' | 'blocked' | 'unknown' = floorSpot(geometry, 1, 2, 0.3);
    const mesh = roomOccluderMesh(geometry, { handedness: 'lh' });
    const positions: Float32Array = mesh.positions;
    const indices: Uint32Array = mesh.indices;
    for (const box of roomColliders(geometry, { handedness: 'lh' })) {
      const center: Vec = box.center;
      const q: Quat = box.rotation;
      void [center, q];
    }
    void [version, free, positions, indices];
  }
  const light = new LightEstimator();
  light.push(rgba, 1, 1, 0);
  const estimate = light.estimate();
  const color: Vec = estimate.color;
  const intensity: number = estimate.intensity;
  const shadow = shadowSettings(estimate);
  const poly: [number, number][] = floorShadow([[0, 1, 0]], shadow.shineDir);
  const hand = new HandOcclusion();
  hand.pushMask(categoryToMask([0], [true]), 1, 1, 0);
  hand.pushDepth(() => 0.5, 0);
  const handFrame = hand.current(0);
  if (handFrame) {
    const mask: Uint8Array = handFrame.mask;
    const distance: number = handFrame.distanceM;
    const cardWidth: number = occluderCard(distance, 1, 1).widthM;
    void [mask, cardWidth];
  }
  const marker: string = markerSvg(0);
  const stop: void = tracker.stop();
  offState(); off(); gyro(); error();
  await spatial.stop();
  void [color, intensity, poly, marker, stop];
}

export async function legacyServerSession(context: OldContext, transport: ConstructorParameters<typeof MarkerSpatialSession>[0]['anchors']) {
  const bound: MapContext = context;
  const spatial: SpatialSession = new MarkerSpatialSession({ context: bound, anchors: transport, worldTracking: true });
  const capabilities = spatial.capabilities();
  const mode: 'FULL' | 'STANDARD' | 'LIGHT' | 'VIRTUAL' = capabilities.mode;
  const created: OldAnchor = await spatial.createAnchor({ t: [1, 2, 3], q: [0, 0, 0, 1], idempotencyKey: 'legacy' });
  const resolved: OldAnchor = await spatial.resolveAnchor(created.id);
  const current: AnchorRecord = await spatial.resolveAnchor(resolved.id);
  await spatial.stop();
  return { mode, current };
}
