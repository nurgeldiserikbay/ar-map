/**
 * Map building from tracking: accumulates what the tracker learns during a
 * session (landmarks, keyframe poses, observation statistics, uncertainty)
 * and exports it as a map draft in the format owned by ChatGPT
 * (docs/contracts/map-v1.md, schemas/map-draft-v1.schema.json). The format is
 * not redefined here: fields the draft has no room for (keyframes, σ,
 * intrinsics) stay in the local build and are listed as proposals in
 * docs/map-building.md.
 *
 * Privacy: nothing here holds image data. Only positions, 256-bit
 * descriptors, poses and counts — the camera frame never leaves the tracker.
 */
import { DESC_WORDS } from './descriptor.ts';
import { cameraCenter, mapFromCameraGL, rtCopy, solveSPD, symEigen, vnorm, type Pose, type Rt, type Vec3 } from './geometry.ts';
import type { Px } from './camera.ts';
import type { MapSnapshot, PriorLandmark, VisualTracker } from './tracker.ts';
import { dilateMask, onMover, type MoverMask } from './movers.ts';

/** Descriptor algorithm id of src/descriptor.ts, specified in docs/map-building.md (brief256-v1). */
export const DESCRIPTOR_ALGORITHM = 'brief256-v1';

export interface MapBuildConfig {
  /** Angular measurement noise in pixels (tracking resolution) for σ. */
  sigmaPx: number;
  /** Focal length in pixels of the tracking resolution (σθ = sigmaPx / focalPx). */
  focalPx: number;
  /** Export only landmarks with at least this many inlier observations. */
  minObservations: number;
  /** Export only landmarks whose largest σ (metres) is at most this; null σ is never exported. */
  maxSigmaM: number;
  /** Reject landmarks with outliers / (seen + outliers) above this. */
  maxOutlierRatio: number;
  /** Export only landmarks verified against the marker (anchored). Default true: drifting points never enter a map. */
  anchoredOnly: boolean;
  /** Keep at most this many keyframes (oldest dropped). */
  maxKeyframes: number;
  /**
   * Coarse points (σ above `fineSigmaM`, e.g. far from the marker after drift
   * correction) are exported only where no fine point lies within
   * `coarseGapM`: they extend the map to the rest of the room without
   * diluting the accurate part (the draft format has no σ to weight them by).
   * 0 = export every point up to `maxSigmaM`.
   */
  fineSigmaM: number;
  coarseGapM: number;
  /** A point seen on a person/pet/vehicle (markMovers) in at least this share of its checks is not exported. */
  moverRatio: number;
  /** Mover masks are grown by this many cells before the lookup. */
  moverGrow: number;
}

export const DEFAULT_MAP_BUILD: MapBuildConfig = {
  sigmaPx: 1,
  focalPx: 250,
  minObservations: 4,
  maxSigmaM: 0.1,
  maxOutlierRatio: 0.3,
  anchoredOnly: true,
  maxKeyframes: 500,
  fineSigmaM: 0.05,
  coarseGapM: 0.5,
  moverRatio: 0.5,
  moverGrow: 1,
};

export interface BuiltLandmark {
  /** Runtime id in the tracker session. */
  localId: number;
  X: Vec3;
  desc: Uint32Array;
  observations: number;
  outliers: number;
  anchored: boolean;
  createdMs: number;
  lastSeenMs: number;
  lastPx: Px;
  /** Extra 1σ (m) left by a drift correction, already included in cov; 0 = made with the marker in view. */
  driftM: number;
  /** Camera path without the marker when the point was made, m. */
  sinceMarkerM: number;
  /** Position covariance (row-major 3×3, m²) from the ray accumulator (+ driftM²); null when not observable yet. */
  cov: number[] | null;
  /** √ of the largest eigenvalue of cov, metres; null = unknown (never 0). */
  sigmaM: number | null;
}

export interface BuiltKeyframe {
  tMs: number;
  camFromMap: Rt;
  /** Same pose as the GL camera in the map frame (RH, Y-up, camera looks −Z). */
  mapFromCamera: Pose;
  created: number;
}

export interface LocalMap {
  convention: 'RH_Y_UP';
  landmarks: BuiltLandmark[];
  keyframes: BuiltKeyframe[];
  stats: MapBuildStats;
}

export interface MapBuildStats {
  seen: number;
  retained: number;
  rejected: number;
  exported: number;
  /** Why the retained landmarks were not exported. */
  filtered: { notAnchored: number; fewObservations: number; outliers: number; sigmaUnknown: number; sigmaTooLarge: number; outOfBounds: number; coarseNearFine: number; onMover: number };
}

export interface DraftOptions {
  spaceId: string;
  mapId: string;
  frameId: string;
  baseRevision: string | null;
  producer: 'device' | 'synthetic';
  /**
   * Namespace for landmark ids of this export (contract: runtime numeric ids
   * alone are not stable). [A-Za-z0-9_]{1,40}.
   */
  session: string;
  /** Include brief256-v1 descriptors. Off until the packing is confirmed by the format owner. */
  descriptors: boolean;
}

/** map-draft-v1 as in schemas/map-draft-v1.schema.json. */
export interface MapDraftV1 {
  schema: 1;
  spaceId: string;
  mapId: string;
  baseRevision: string | null;
  frameId: string;
  convention: 'RH_Y_UP';
  producer: 'device' | 'synthetic';
  descriptorAlgorithm: null | 'brief256-v1';
  landmarks: { id: string; position: [number, number, number]; descriptor: string | null; observations: number }[];
}

/**
 * brief256-v1 wire encoding: 256 bits in test order i = 0..255; bit i is bit
 * (i mod 32) of uint32 word ⌊i/32⌋; each word is written little endian, so
 * byte k holds bits 8k..8k+7 (bit 8k in its LSB). 64 lowercase hex chars.
 */
export function descriptorToHex(d: Uint32Array): string {
  if (d.length !== DESC_WORDS) throw new RangeError('descriptor must have 8 words');
  let s = '';
  for (let w = 0; w < DESC_WORDS; w++) {
    const v = d[w]! >>> 0;
    for (let b = 0; b < 4; b++) s += ((v >>> (8 * b)) & 0xff).toString(16).padStart(2, '0');
  }
  return s;
}

export function descriptorFromHex(h: string): Uint32Array {
  if (!/^[0-9a-f]{64}$/.test(h)) throw new RangeError('descriptor must be 64 lowercase hex chars');
  const out = new Uint32Array(DESC_WORDS);
  for (let w = 0; w < DESC_WORDS; w++) {
    let v = 0;
    for (let b = 0; b < 4; b++) v |= parseInt(h.slice(8 * w + 2 * b, 8 * w + 2 * b + 2), 16) << (8 * b);
    out[w] = v >>> 0;
  }
  return out;
}

/** Covariance σθ² A⁻¹ of the multi-view ray solution; null when A is not well conditioned. */
export function landmarkCovariance(A: ArrayLike<number>, nObs: number, sigmaRad: number): number[] | null {
  if (nObs < 2) return null;
  const e = symEigen(A, 3).values;
  const lo = Math.min(...e);
  const hi = Math.max(...e);
  if (!(lo > 0) || lo < hi * 1e-9) return null;
  const cov: number[] = [];
  for (let j = 0; j < 3; j++) {
    const ej = [0, 0, 0];
    ej[j] = 1;
    const col = solveSPD(A, ej, 3);
    if (!col) return null;
    for (let i = 0; i < 3; i++) cov[i * 3 + j] = col[i]! * sigmaRad * sigmaRad;
  }
  return cov;
}

const sigmaOf = (cov: number[] | null): number | null => (cov ? Math.sqrt(Math.max(...symEigen(cov, 3).values)) : null);

/**
 * Accumulates a session map. Call observe() after tracker.process() (every
 * frame or every few frames). Landmarks evicted by the tracker for memory are
 * kept here with their last state; landmarks the tracker rejected (outliers,
 * unverifiable drift) are dropped.
 */
export class MapBuilder {
  readonly cfg: MapBuildConfig;
  private lms = new Map<number, Omit<BuiltLandmark, 'cov' | 'sigmaM'> & { A: Float64Array; nObs: number }>();
  private kfs = new Map<number, BuiltKeyframe>();
  private nSeen = new Set<number>();
  private nRejected = 0;
  /** Per landmark: [checks, times on a mover]. */
  private movers = new Map<number, [number, number]>();

  constructor(cfg: Partial<MapBuildConfig> = {}) {
    this.cfg = { ...DEFAULT_MAP_BUILD, ...cfg };
  }

  observe(tracker: VisualTracker): void {
    this.ingest(tracker.mapSnapshot());
  }

  ingest(s: MapSnapshot): void {
    for (const id of s.rejected) if (this.lms.delete(id)) this.nRejected++;
    for (const l of s.landmarks) {
      if (l.prior) continue;
      this.nSeen.add(l.id);
      this.lms.set(l.id, {
        localId: l.id,
        X: [...l.X] as Vec3,
        desc: l.desc,
        observations: l.seen,
        outliers: l.outliers,
        anchored: l.anchored,
        createdMs: l.createdMs,
        lastSeenMs: l.lastSeenMs,
        lastPx: l.lastPx,
        A: l.A,
        nObs: l.nObs,
        driftM: l.driftM ?? 0,
        sinceMarkerM: l.sinceMarkerM ?? 0,
      });
    }
    for (const k of s.keyframes) {
      if (this.kfs.has(k.tMs)) continue;
      this.kfs.set(k.tMs, { tMs: k.tMs, camFromMap: rtCopy(k.camFromMap), mapFromCamera: mapFromCameraGL(k.camFromMap), created: k.created });
    }
    if (this.kfs.size > this.cfg.maxKeyframes) {
      const ts = [...this.kfs.keys()].sort((a, b) => a - b);
      for (const t of ts.slice(0, ts.length - this.cfg.maxKeyframes)) this.kfs.delete(t);
    }
  }

  /**
   * A segmenter's mover mask for the frame at `tMs` (call after ingesting
   * that frame's snapshot). Every landmark seen in that frame gets a vote:
   * on a mover or not. `frameW/H`: tracking resolution (lastPx units).
   */
  markMovers(mask: MoverMask, frameW: number, frameH: number, tMs: number): number {
    const m = dilateMask(mask, this.cfg.moverGrow);
    let hits = 0;
    for (const l of this.lms.values()) {
      if (l.lastSeenMs !== tMs) continue;
      const v = this.movers.get(l.localId) ?? [0, 0];
      v[0]++;
      if (onMover(m, l.lastPx.x, l.lastPx.y, frameW, frameH)) {
        v[1]++;
        hits++;
      }
      this.movers.set(l.localId, v);
    }
    return hits;
  }

  /** Why a retained landmark is not exported, or null when it is. */
  private reject(l: BuiltLandmark): keyof MapBuildStats['filtered'] | null {
    const c = this.cfg;
    if (c.anchoredOnly && !l.anchored) return 'notAnchored';
    if (l.observations < c.minObservations) return 'fewObservations';
    if (l.outliers / Math.max(1, l.observations + l.outliers) > c.maxOutlierRatio) return 'outliers';
    if (l.sigmaM === null) return 'sigmaUnknown';
    if (l.sigmaM > c.maxSigmaM) return 'sigmaTooLarge';
    if (!l.X.every((v) => Number.isFinite(v) && Math.abs(v) <= 1000)) return 'outOfBounds';
    const mv = this.movers.get(l.localId);
    if (mv && mv[0] > 0 && mv[1] / mv[0] >= c.moverRatio) return 'onMover';
    return null;
  }

  /** Full local map (for the device, the bench and review); exported = landmarks passing the filters. */
  build(): LocalMap {
    const filtered: MapBuildStats['filtered'] = { notAnchored: 0, fewObservations: 0, outliers: 0, sigmaUnknown: 0, sigmaTooLarge: 0, outOfBounds: 0, coarseNearFine: 0, onMover: 0 };
    const landmarks: BuiltLandmark[] = [];
    const sigmaRad = this.cfg.sigmaPx / this.cfg.focalPx;
    for (const r of [...this.lms.values()].sort((a, b) => a.localId - b.localId)) {
      const { A, nObs, ...rest } = r;
      const { driftM } = rest;
      const ray = landmarkCovariance(A, nObs, sigmaRad);
      // A drift correction may have left an error the rays do not know about.
      const cov = ray && driftM > 0 ? ray.map((v, k) => (k % 4 === 0 ? v + driftM * driftM : v)) : ray;
      const l: BuiltLandmark = { ...rest, cov, sigmaM: sigmaOf(cov) };
      const why = this.reject(l);
      if (why) filtered[why]++;
      else landmarks.push(l);
    }
    const kept = this.thinCoarse(landmarks, filtered);
    const keyframes = [...this.kfs.values()].sort((a, b) => a.tMs - b.tMs);
    return {
      convention: 'RH_Y_UP',
      landmarks: kept,
      keyframes,
      stats: { seen: this.nSeen.size, retained: this.lms.size, rejected: this.nRejected, exported: kept.length, filtered },
    };
  }

  /** Drop coarse points that have a fine point within coarseGapM (grid hash, O(n)). */
  private thinCoarse(ls: BuiltLandmark[], filtered: MapBuildStats['filtered']): BuiltLandmark[] {
    const { fineSigmaM, coarseGapM } = this.cfg;
    if (!(coarseGapM > 0)) return ls;
    const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
    const cell = (v: number) => Math.floor(v / coarseGapM);
    const grid = new Map<string, Vec3[]>();
    for (const l of ls) {
      if (l.sigmaM! > fineSigmaM) continue;
      const k = key(cell(l.X[0]), cell(l.X[1]), cell(l.X[2]));
      (grid.get(k) ?? grid.set(k, []).get(k)!).push(l.X);
    }
    return ls.filter((l) => {
      if (l.sigmaM! <= fineSigmaM) return true;
      const [cx, cy, cz] = [cell(l.X[0]), cell(l.X[1]), cell(l.X[2])];
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (let dz = -1; dz <= 1; dz++)
            for (const X of grid.get(key(cx + dx, cy + dy, cz + dz)) ?? [])
              if (Math.hypot(X[0] - l.X[0], X[1] - l.X[1], X[2] - l.X[2]) < coarseGapM) {
                filtered.coarseNearFine++;
                return false;
              }
      return true;
    });
  }

  /** Export to map-draft-v1. Throws when nothing passes the filters (an empty map is not a valid reference). */
  toDraft(o: DraftOptions): { draft: MapDraftV1; idMap: Map<string, number>; local: LocalMap } {
    if (!/^[A-Za-z0-9_]{1,40}$/.test(o.session)) throw new RangeError('session must match [A-Za-z0-9_]{1,40}');
    const local = this.build();
    if (!local.landmarks.length) throw new Error('no landmark passes the export filters');
    const ls = local.landmarks.slice(0, 10000);
    const idMap = new Map<string, number>();
    const landmarks = ls.map((l) => {
      const id = `${o.session}-${l.localId}`;
      idMap.set(id, l.localId);
      return {
        id,
        // Millimetre precision is far below σ and keeps the body small.
        position: l.X.map((v) => Math.round(v * 1e4) / 1e4) as [number, number, number],
        descriptor: o.descriptors ? descriptorToHex(l.desc) : null,
        observations: Math.min(1_000_000, Math.max(1, l.observations)),
      };
    });
    const draft: MapDraftV1 = {
      schema: 1,
      spaceId: o.spaceId,
      mapId: o.mapId,
      baseRevision: o.baseRevision,
      frameId: o.frameId,
      convention: 'RH_Y_UP',
      producer: o.producer,
      descriptorAlgorithm: o.descriptors ? DESCRIPTOR_ALGORITHM : null,
      landmarks,
    };
    return { draft, idMap, local };
  }
}

/** Landmarks of a draft (or published revision body) for VisualTracker.loadPriorMap. Needs descriptors. */
export function priorFromDraft(d: Pick<MapDraftV1, 'descriptorAlgorithm' | 'landmarks' | 'convention'>): PriorLandmark[] {
  if (d.convention !== 'RH_Y_UP') throw new Error('unsupported convention');
  if (d.descriptorAlgorithm !== DESCRIPTOR_ALGORITHM) throw new Error('map has no brief256-v1 descriptors: cannot relocalise against it');
  return d.landmarks.filter((l) => l.descriptor !== null).map((l) => ({ X: [...l.position] as Vec3, desc: descriptorFromHex(l.descriptor!) }));
}

/** Total keyframe path length (metres) — coverage indicator for review. */
export function keyframePathM(kfs: readonly BuiltKeyframe[]): number {
  let s = 0;
  for (let i = 1; i < kfs.length; i++) s += vnorm(cameraCenter(kfs[i]!.camFromMap).map((v, k) => v - cameraCenter(kfs[i - 1]!.camFromMap)[k]!) as Vec3);
  return s;
}
