/**
 * Local, on-device persistence of rooms and anchors for the prototype.
 *
 * Privacy: nothing leaves the device. No images, no geolocation. A room can be
 * deleted with one call (`deleteRoom`). Stored JSON is re-validated on load,
 * because localStorage can be edited or corrupted.
 */
import { bindingsConsistent, parseBinding, type MarkerBinding } from '../../marker-core/src/bindings.ts';
import { poseIsFinite, type Pose } from '../../marker-core/src/math.ts';

/**
 * 2 (2026-12-11): `marker` → versioned `markers[]` (marker-core/bindings.ts).
 * 3 (2026-12-11): each binding carries `dictionary` and `instanceId`
 * (spatial-frames-v1). Schema 1 and 2 rooms were written only by this
 * prototype with ARUCO_MIP_36h12, so they are migrated on load (instance
 * `legacy-<id>-v<version>`); anything else is rejected. Saving writes schema 3.
 */
export const STORE_SCHEMA = 3 as const;
const KEY_PREFIX = 'ar-map.proto.room.v1.';
const ID_RE = /^[A-Za-z0-9_.:-]{1,100}$/;
export const MAX_ANCHORS_PER_ROOM = 200;
export const MAX_MARKERS_PER_ROOM = 64;

export interface KV {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key(index: number): string | null;
  readonly length: number;
}

export interface StoredAnchor {
  anchorId: string;
  /** Physical ground-truth mark this anchor was placed on (e.g. "T1"). */
  targetId: string;
  createdAt: string;
  /** Pose in the room frame (see math.ts conventions). */
  poseRoom: Pose;
}

export type RelocMethod = 'reference-points-2pt' | 'marker-aruco';
export const RELOC_METHODS: readonly RelocMethod[] = ['reference-points-2pt', 'marker-aruco'];

export interface StoredRoom {
  schema: typeof STORE_SCHEMA;
  roomId: string;
  /** How the room frame was defined at creation. */
  method: RelocMethod;
  createdAt: string;
  /** Horizontal R1–R2 distance at creation, metres (0 for marker-created rooms). Re-registration warns if it differs a lot. */
  baselineM: number;
  /** Printed markers bound to this room, all versions (retired ones kept for traceability). */
  markers: MarkerBinding[];
  anchors: StoredAnchor[];
}

export function isValidId(id: string): boolean {
  return ID_RE.test(id);
}

export function isPose(x: unknown): x is Pose {
  if (typeof x !== 'object' || x === null) return false;
  const p = x as { t?: unknown; q?: unknown };
  return (
    Array.isArray(p.t) &&
    p.t.length === 3 &&
    Array.isArray(p.q) &&
    p.q.length === 4 &&
    [...p.t, ...p.q].every((n) => typeof n === 'number') &&
    poseIsFinite(p as Pose) &&
    Math.abs(Math.hypot(...(p.q as number[])) - 1) < 1e-3
  );
}

export function parseRoom(json: string): StoredRoom | null {
  let x: unknown;
  try {
    x = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof x !== 'object' || x === null) return null;
  const r = x as Omit<Partial<StoredRoom>, 'schema'> & { schema?: number; marker?: unknown };
  if ((r.schema !== 1 && r.schema !== 2 && r.schema !== STORE_SCHEMA) || !RELOC_METHODS.includes(r.method as RelocMethod)) return null;
  if (typeof r.roomId !== 'string' || !isValidId(r.roomId)) return null;
  if (typeof r.createdAt !== 'string' || typeof r.baselineM !== 'number' || !Number.isFinite(r.baselineM)) return null;
  if (!Array.isArray(r.anchors) || r.anchors.length > MAX_ANCHORS_PER_ROOM) return null;
  const anchors: StoredAnchor[] = [];
  for (const a of r.anchors as unknown[]) {
    if (typeof a !== 'object' || a === null) return null;
    const s = a as Partial<StoredAnchor>;
    if (typeof s.anchorId !== 'string' || !isValidId(s.anchorId)) return null;
    if (typeof s.targetId !== 'string' || !isValidId(s.targetId)) return null;
    if (typeof s.createdAt !== 'string' || !isPose(s.poseRoom)) return null;
    anchors.push({ anchorId: s.anchorId, targetId: s.targetId, createdAt: s.createdAt, poseRoom: s.poseRoom });
  }
  const markers: MarkerBinding[] = [];
  if (r.schema === 1) {
    // v1: at most one marker {id, sizeM, roomFromMarker}, always on the floor.
    if (r.marker !== undefined) {
      const m = r.marker as { id?: unknown; sizeM?: unknown; roomFromMarker?: unknown } | null;
      const b = parseBinding(
        m && { markerId: m.id, version: 1, sizeM: m.sizeM, surface: 'floor', roomFromMarker: m.roomFromMarker, boundAt: r.createdAt, status: 'active' },
        isPose,
        { legacy: true },
      );
      if (!b) return null;
      markers.push(b);
    }
  } else {
    if (!Array.isArray(r.markers) || r.markers.length > MAX_MARKERS_PER_ROOM) return null;
    for (const m of r.markers as unknown[]) {
      const b = parseBinding(m, isPose, { legacy: r.schema === 2 });
      if (!b) return null;
      markers.push(b);
    }
    if (!bindingsConsistent(markers)) return null;
  }
  return {
    schema: STORE_SCHEMA,
    roomId: r.roomId,
    method: r.method as RelocMethod,
    createdAt: r.createdAt,
    baselineM: r.baselineM,
    markers,
    anchors,
  };
}

/** Room as portable JSON (no images, no location): lets another phone use the same markers and anchors. */
export function exportRoom(room: StoredRoom): string {
  return JSON.stringify(room);
}

export class RoomStore {
  constructor(private readonly kv: KV) {}

  load(roomId: string): StoredRoom | null {
    if (!isValidId(roomId)) throw new RangeError('invalid roomId');
    const raw = this.kv.getItem(KEY_PREFIX + roomId);
    return raw === null ? null : parseRoom(raw);
  }

  save(room: StoredRoom): void {
    if (!isValidId(room.roomId)) throw new RangeError('invalid roomId');
    if (room.anchors.length > MAX_ANCHORS_PER_ROOM) throw new RangeError('too many anchors');
    this.kv.setItem(KEY_PREFIX + room.roomId, JSON.stringify(room));
  }

  deleteRoom(roomId: string): void {
    this.kv.removeItem(KEY_PREFIX + roomId);
  }

  listRoomIds(): string[] {
    const ids: string[] = [];
    for (let i = 0; i < this.kv.length; i++) {
      const k = this.kv.key(i);
      if (k?.startsWith(KEY_PREFIX)) ids.push(k.slice(KEY_PREFIX.length));
    }
    return ids.sort();
  }
}

/** In-memory KV for tests and for browsers with storage disabled. */
export class MemoryKV implements KV {
  private m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  get length() {
    return this.m.size;
  }
}
