/**
 * Studio capture upload for the web (docs/contracts/studio-capture-v1.md, studio-upload-v1.md, studio-task-v1.md
 * "offline submission"). Same rules and the same bytes as the Unity SDK (StudioUpload.cs / StudioOutbox.cs): the
 * manifest is written in contract field order, the map draft is hashed and sent exactly as stored, and every retry
 * of a capture sends the same bytes with the same captureId. No token and no camera images are stored.
 */

export interface StudioCaptureInfo {
  /** Stable for every retry of the same bytes (newStudioCaptureId). */
  captureId: string;
  taskId: string;
  spaceId: string;
  mapId: string;
  frameId: string;
  baseRevision: string | null;
  generation: number;
  platform: 'android' | 'ios' | 'web' | 'unity-android' | 'unity-ios';
  provider: 'arcore' | 'arkit' | 'webxr' | 'native-vo' | 'wasm-vo' | 'marker';
  buildId: string;
  durationMs: number;
  frames: number;
  trackingFrames: number;
  /** 0..1 heuristic; null when unknown (never 0 for unknown). */
  coverage: number | null;
  positionSigmaM: number | null;
  /** Only with a measured positionSigmaM; a claim, not evidence. */
  calibrated: boolean;
}

export type StudioErrorCode = 'invalid' | 'unauthorized' | 'forbidden' | 'not-found' | 'conflict' | 'rate-limited' | 'network' | 'bad-response';

// Plain fields, no parameter properties: the file also runs under Node's type stripping (studio client e2e).
export class StudioError extends Error {
  readonly code: StudioErrorCode;
  readonly retryable: boolean;
  constructor(code: StudioErrorCode, retryable: boolean, message?: string) {
    super(message ?? 'studio: ' + code);
    this.code = code;
    this.retryable = retryable;
  }
}

export const STUDIO_MAX_MANIFEST_BYTES = 8192;
export const STUDIO_MAX_MAP_BYTES = 10485760;
const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const ID = /^[A-Za-z0-9_-]{1,80}$/;
const isId = (v: unknown): v is string => typeof v === 'string' && ID.test(v);
const PROVIDERS: Record<StudioCaptureInfo['platform'], readonly string[]> = {
  android: ['arcore', 'native-vo', 'marker'],
  ios: ['arkit', 'native-vo', 'marker'],
  web: ['webxr', 'wasm-vo', 'marker'],
  'unity-android': ['arcore', 'native-vo', 'marker'],
  'unity-ios': ['arkit', 'native-vo', 'marker'],
};
const bad = (what: string): never => { throw new StudioError('invalid', false, 'studio capture: ' + what); };
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

export function newStudioCaptureId(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return 'cap-' + hex(b);
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)));
}

/** Landmark count of a device draft whose scope equals the task's. */
function checkDraft(map: Uint8Array, c: StudioCaptureInfo): number {
  let d: unknown;
  try { d = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(map)); } catch { return bad('map is not UTF-8 JSON'); }
  if (d === null || typeof d !== 'object' || Array.isArray(d)) return bad('map');
  const o = d as Record<string, unknown>;
  if (o.schema !== 1) bad('map schema');
  if (o.producer !== 'device') bad('map producer must be device');
  for (const k of ['spaceId', 'mapId', 'frameId', 'baseRevision'] as const) {
    if (!(k in o) || o[k] !== c[k]) bad('map ' + k + ' differs from the task');
  }
  const l = o.landmarks;
  if (!Array.isArray(l) || l.length < 1 || l.length > 10000) bad('map landmarks');
  return (l as unknown[]).length;
}

const intIn = (v: number, lo: number, hi: number) => Number.isSafeInteger(v) && v >= lo && v <= hi;
const num = (v: number | null) => (v === null ? 'null' : JSON.stringify(v));

/** The studio-capture-v1 manifest for the exact draft bytes, as UTF-8. Throws StudioError('invalid'). */
export async function studioManifest(c: StudioCaptureInfo, map: Uint8Array): Promise<Uint8Array> {
  if (!(map instanceof Uint8Array) || map.length < 1 || map.length > STUDIO_MAX_MAP_BYTES) bad('map size');
  const landmarks = checkDraft(map, c);
  for (const k of ['captureId', 'taskId', 'spaceId', 'mapId', 'frameId', 'buildId'] as const) if (!isId(c[k])) bad(k);
  if (c.baseRevision !== null && !isId(c.baseRevision)) bad('baseRevision');
  if (!intIn(c.generation, 0, MAX_SAFE)) bad('generation');
  const allowed = PROVIDERS[c.platform];
  if (!allowed) bad('platform');
  if (!allowed!.includes(c.provider)) bad('provider/platform');
  if (!intIn(c.durationMs, 1, 86400000)) bad('durationMs');
  if (!intIn(c.frames, 1, 10000000)) bad('frames');
  if (!intIn(c.trackingFrames, 0, c.frames)) bad('trackingFrames');
  if (c.coverage !== null && !(c.coverage >= 0 && c.coverage <= 1)) bad('coverage');
  if (c.positionSigmaM !== null && !(c.positionSigmaM >= 0 && c.positionSigmaM <= 1000)) bad('positionSigmaM');
  if (c.calibrated !== true && c.calibrated !== false) bad('calibrated');
  if (c.calibrated && c.positionSigmaM === null) bad('calibrated');
  const s = '{"schema":1,"captureId":"' + c.captureId + '","taskId":"' + c.taskId + '","spaceId":"' + c.spaceId + '","mapId":"' + c.mapId
    + '","frameId":"' + c.frameId + '","baseRevision":' + (c.baseRevision === null ? 'null' : '"' + c.baseRevision + '"')
    + ',"generation":' + c.generation + ',"mapSha256":"' + (await sha256Hex(map)) + '","platform":"' + c.platform + '","provider":"' + c.provider
    + '","buildId":"' + c.buildId + '","durationMs":' + c.durationMs + ',"quality":{"frames":' + c.frames + ',"trackingFrames":' + c.trackingFrames
    + ',"landmarks":' + landmarks + ',"coverage":' + num(c.coverage) + ',"positionSigmaM":' + num(c.positionSigmaM)
    + ',"calibrated":' + c.calibrated + '}}';
  const bytes = new TextEncoder().encode(s);
  if (bytes.length > STUDIO_MAX_MANIFEST_BYTES) bad('manifest size');
  return bytes;
}

/** studio-upload-v1 body: 4-byte big-endian manifest length, manifest, map bytes. */
export function frameStudioUpload(manifest: Uint8Array, map: Uint8Array): Uint8Array {
  if (manifest.length < 1 || manifest.length > STUDIO_MAX_MANIFEST_BYTES) bad('manifest size');
  if (map.length < 1 || map.length > STUDIO_MAX_MAP_BYTES) bad('map size');
  const r = new Uint8Array(4 + manifest.length + map.length);
  new DataView(r.buffer).setUint32(0, manifest.length, false);
  r.set(manifest, 4);
  r.set(map, 4 + manifest.length);
  return r;
}

export interface StudioSubmitReceipt { candidateId: string; replayed: boolean }

/**
 * studio-upload-v1 statuses. Retry later with the same bytes: 401 (sign in again), 403 (the server also answers 403
 * for an expired or unknown session, so a capture is not dropped for it), 404 (route not enabled yet), 429, 5xx,
 * redirects. Final: 409 (task changed or another capture went in: needs a new assignment), 400/413/422.
 */
export function studioErrorForStatus(st: number): StudioError {
  if (st === 401) return new StudioError('unauthorized', true);
  if (st === 403) return new StudioError('forbidden', true);
  if (st === 404) return new StudioError('not-found', true);
  if (st === 409) return new StudioError('conflict', false);
  if (st === 429) return new StudioError('rate-limited', true);
  if (st >= 500 || (st >= 300 && st < 400)) return new StudioError('network', true);
  return new StudioError('invalid', false);
}

export interface StudioHttpOptions {
  /** https://host/ (http only for localhost). */
  baseUrl: string;
  /** A bearer token per request; never stored by the SDK. */
  getToken: () => Promise<string>;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/** POST …/studio/tasks/{taskId}/capture as application/octet-stream. No automatic retries (the outbox retries). */
export async function submitStudioCapture(o: StudioHttpOptions, spaceId: string, mapId: string, taskId: string, body: Uint8Array): Promise<StudioSubmitReceipt> {
  let u: URL;
  try { u = new URL(o.baseUrl); } catch { return bad('baseUrl'); }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.username || u.password || u.search || u.hash || u.pathname !== '/' || !(u.protocol === 'https:' || (u.protocol === 'http:' && loopback))) bad('baseUrl');
  if (![spaceId, mapId, taskId].every(isId) || body.length < 6 || body.length > 4 + STUDIO_MAX_MANIFEST_BYTES + STUDIO_MAX_MAP_BYTES) bad('request');
  const f = o.fetch ?? fetch;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), o.timeoutMs ?? 60000);
  try {
    let token: string;
    try { token = await o.getToken(); } catch { throw new StudioError('network', true); }
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43,128}$/.test(token)) throw new StudioError('unauthorized', true);
    let res: Response;
    try {
      res = await f(u.origin + '/v1/spaces/' + spaceId + '/maps/' + mapId + '/studio/tasks/' + taskId + '/capture', {
        method: 'POST', body: body as Uint8Array<ArrayBuffer>, redirect: 'manual', credentials: 'omit', cache: 'no-store', signal: ctl.signal,
        headers: { authorization: 'Bearer ' + token, accept: 'application/json', 'content-type': 'application/octet-stream' },
      });
    } catch { throw new StudioError('network', true); }
    if (res.status < 200 || res.status > 299) throw studioErrorForStatus(res.status === 0 ? 302 : res.status);
    let d: unknown;
    try {
      const text = await res.text();
      if (text.length > 4096) throw new Error('too long');
      d = JSON.parse(text);
    } catch { throw new StudioError('bad-response', true); }
    const r = d as Record<string, unknown> | null;
    if (!r || typeof r !== 'object' || !isId(r.candidateId) || typeof r.replayed !== 'boolean') throw new StudioError('bad-response', true);
    return { candidateId: r.candidateId, replayed: r.replayed };
  } finally {
    clearTimeout(timer);
  }
}

export type StudioOutboxState = 'pending' | 'submitted' | 'rejected';

export interface StudioOutboxItem {
  captureId: string; taskId: string; spaceId: string; mapId: string;
  state: StudioOutboxState; attempts: number; candidateId: string | null; replayed: boolean; lastError: string | null;
  /** The exact bytes kept for retries. */
  manifest: Uint8Array; map: Uint8Array;
}

/** Where the outbox keeps captures (IndexedDB in a browser, memory in tests). Must keep bytes exactly. */
export interface StudioOutboxStore {
  list(): Promise<StudioOutboxItem[]>;
  get(captureId: string): Promise<StudioOutboxItem | undefined>;
  put(item: StudioOutboxItem): Promise<void>;
  delete(captureId: string): Promise<void>;
}

export class MemoryStudioOutboxStore implements StudioOutboxStore {
  private readonly items = new Map<string, StudioOutboxItem>();
  async list() { return [...this.items.values()].map((x) => ({ ...x })); }
  async get(id: string) { const x = this.items.get(id); return x && { ...x }; }
  async put(item: StudioOutboxItem) { this.items.set(item.captureId, { ...item }); }
  async delete(id: string) { this.items.delete(id); }
}

export type StudioSubmit = (spaceId: string, mapId: string, taskId: string, body: Uint8Array) => Promise<StudioSubmitReceipt>;

/** Offline queue: a capture keeps its exact bytes until the server takes it or refuses it for good. */
export class StudioOutbox {
  private readonly store: StudioOutboxStore;
  constructor(store: StudioOutboxStore) { this.store = store; }

  /** Checks the capture now (manifest), so a bad one fails here, not later. */
  async add(info: StudioCaptureInfo, map: Uint8Array): Promise<StudioOutboxItem> {
    const manifest = await studioManifest(info, map);
    if (await this.store.get(info.captureId)) throw new StudioError('conflict', false, 'studio outbox: capture id already queued');
    const item: StudioOutboxItem = {
      captureId: info.captureId, taskId: info.taskId, spaceId: info.spaceId, mapId: info.mapId,
      state: 'pending', attempts: 0, candidateId: null, replayed: false, lastError: null, manifest, map: map.slice(),
    };
    await this.store.put(item);
    return item;
  }

  items(): Promise<StudioOutboxItem[]> { return this.store.list(); }

  /** Send one pending capture; a retryable failure leaves it pending for the next try with the same bytes. */
  async submit(captureId: string, send: StudioSubmit): Promise<StudioOutboxItem> {
    const it = await this.store.get(captureId);
    if (!it) throw new StudioError('not-found', false, 'studio outbox: no such capture');
    if (it.state !== 'pending') return it;
    const m = JSON.parse(new TextDecoder().decode(it.manifest)) as { mapSha256?: unknown };
    if (m.mapSha256 !== (await sha256Hex(it.map))) {
      it.state = 'rejected';
      it.lastError = 'local-copy-damaged';
      await this.store.put(it);
      return it;
    }
    it.attempts++;
    await this.store.put(it);
    try {
      const r = await send(it.spaceId, it.mapId, it.taskId, frameStudioUpload(it.manifest, it.map));
      it.state = 'submitted';
      it.candidateId = r.candidateId;
      it.replayed = r.replayed;
      it.lastError = null;
    } catch (e) {
      const se = e instanceof StudioError ? e : new StudioError('network', true);
      it.lastError = se.code;
      if (!se.retryable) it.state = 'rejected';
    }
    await this.store.put(it);
    return it;
  }

  /** Try every pending capture once; returns how many the server took. */
  async submitPending(send: StudioSubmit): Promise<number> {
    let ok = 0;
    for (const it of await this.store.list()) if (it.state === 'pending' && (await this.submit(it.captureId, send)).state === 'submitted') ok++;
    return ok;
  }

  remove(captureId: string): Promise<void> { return this.store.delete(captureId); }
}
