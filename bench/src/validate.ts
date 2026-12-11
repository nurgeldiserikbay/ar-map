/**
 * Strict, dependency-free validation of bench records.
 *
 * Bench files come from phones and may be edited by hand or shared between
 * people, so they are untrusted input: no eval, bounded sizes, only known
 * fields are copied into the result (unknown fields are rejected), all numbers
 * must be finite and within sane physical ranges.
 */
import {
  CAMERA_PATHS,
  SCHEMA_VERSION,
  type AnchorErrorRecord,
  type MarkerRangeRecord,
  type BenchRecord,
  type DriftRecord,
  type PerfRecord,
  type RelocalizationRecord,
  type RunRecord,
  type TapRepeatRecord,
  type Vec3,
} from './schema.ts';

export const LIMITS = {
  maxLineBytes: 64 * 1024,
  maxFileBytes: 50 * 1024 * 1024,
  maxString: 200,
  maxNotes: 500,
  maxSamples: 1000,
  /** Room-scale bench: anything beyond this is a data error, not a measurement. */
  maxAbsMetres: 1000,
  maxMs: 24 * 3600 * 1000,
} as const;

const ID_RE = /^[A-Za-z0-9_.:-]{1,100}$/;
// ISO 8601 UTC with optional fractional seconds.
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;

export class ValidationError extends Error {
  constructor(
    message: string,
    readonly line?: number,
  ) {
    super(line === undefined ? message : `line ${line}: ${message}`);
    this.name = 'ValidationError';
  }
}

type Obj = Record<string, unknown>;

function isObj(x: unknown): x is Obj {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function allowOnly(o: Obj, allowed: readonly string[], where: string): void {
  for (const k of Object.keys(o)) {
    if (!allowed.includes(k)) throw new ValidationError(`${where}: unknown field "${k}"`);
  }
}

function str(o: Obj, k: string, max: number = LIMITS.maxString): string {
  const v = o[k];
  if (typeof v !== 'string' || v.length === 0 || v.length > max) {
    throw new ValidationError(`"${k}" must be a non-empty string up to ${max} chars`);
  }
  return v;
}

function optStr(o: Obj, k: string, max: number = LIMITS.maxString): string | undefined {
  return o[k] === undefined ? undefined : str(o, k, max);
}

function id(o: Obj, k: string): string {
  const v = str(o, k);
  if (!ID_RE.test(v)) throw new ValidationError(`"${k}" must match ${ID_RE}`);
  return v;
}

function iso(o: Obj, k: string): string {
  const v = str(o, k);
  if (!ISO_RE.test(v) || Number.isNaN(Date.parse(v))) {
    throw new ValidationError(`"${k}" must be an ISO 8601 UTC timestamp`);
  }
  return v;
}

function num(o: Obj, k: string, min: number, max: number): number {
  const v = o[k];
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    throw new ValidationError(`"${k}" must be a finite number in [${min}, ${max}]`);
  }
  return v;
}

function optNum(o: Obj, k: string, min: number, max: number): number | undefined {
  return o[k] === undefined ? undefined : num(o, k, min, max);
}

function int(o: Obj, k: string, min: number, max: number): number {
  const v = num(o, k, min, max);
  if (!Number.isInteger(v)) throw new ValidationError(`"${k}" must be an integer`);
  return v;
}

function optInt(o: Obj, k: string, min: number, max: number): number | undefined {
  return o[k] === undefined ? undefined : int(o, k, min, max);
}

function optBool(o: Obj, k: string): boolean | undefined {
  return o[k] === undefined ? undefined : bool(o, k);
}

function bool(o: Obj, k: string): boolean {
  const v = o[k];
  if (typeof v !== 'boolean') throw new ValidationError(`"${k}" must be a boolean`);
  return v;
}

function vec3(v: unknown, where: string): Vec3 {
  if (!Array.isArray(v) || v.length !== 3) throw new ValidationError(`${where} must be [x, y, z]`);
  const out = v.map((c) => {
    if (typeof c !== 'number' || !Number.isFinite(c) || Math.abs(c) > LIMITS.maxAbsMetres) {
      throw new ValidationError(`${where} components must be finite numbers within ±${LIMITS.maxAbsMetres} m`);
    }
    return c;
  });
  return [out[0]!, out[1]!, out[2]!];
}

function oneOf<T extends string>(o: Obj, k: string, values: readonly T[]): T {
  const v = o[k];
  if (typeof v !== 'string' || !(values as readonly string[]).includes(v)) {
    throw new ValidationError(`"${k}" must be one of ${values.join(', ')}`);
  }
  return v as T;
}

const encoder = new TextEncoder();
function utf8Bytes(s: string): number {
  return encoder.encode(s).length;
}

const COMMON = ['kind', 'v', 'runId'] as const;
const M = LIMITS.maxAbsMetres;

export function validateRecord(raw: unknown): BenchRecord {
  if (!isObj(raw)) throw new ValidationError('record must be a JSON object');
  if (raw['v'] !== SCHEMA_VERSION) {
    throw new ValidationError(`unsupported schema version ${String(raw['v'])}, expected ${SCHEMA_VERSION}`);
  }
  const kind = raw['kind'];
  const runId = id(raw, 'runId');
  const v = SCHEMA_VERSION;

  switch (kind) {
    case 'run': {
      allowOnly(raw, [...COMMON, 'startedAt', 'synthetic', 'appVersion', 'method', 'device', 'conditions'], 'run');
      const device = raw['device'];
      const cond = raw['conditions'];
      if (!isObj(device)) throw new ValidationError('"device" must be an object');
      if (!isObj(cond)) throw new ValidationError('"conditions" must be an object');
      allowOnly(device, ['model', 'os', 'browser'], 'device');
      allowOnly(cond, ['roomId', 'lighting', 'notes'], 'conditions');
      const os = optStr(device, 'os');
      const browser = optStr(device, 'browser');
      const notes = optStr(cond, 'notes', LIMITS.maxNotes);
      const rec: RunRecord = {
        kind,
        v,
        runId,
        startedAt: iso(raw, 'startedAt'),
        synthetic: bool(raw, 'synthetic'),
        appVersion: str(raw, 'appVersion'),
        method: id(raw, 'method'),
        device: {
          model: str(device, 'model'),
          ...(os !== undefined && { os }),
          ...(browser !== undefined && { browser }),
        },
        conditions: {
          roomId: id(cond, 'roomId'),
          lighting: oneOf(cond, 'lighting', ['bright', 'normal', 'dim', 'mixed', 'unknown'] as const),
          ...(notes !== undefined && { notes }),
        },
      };
      return rec;
    }
    case 'reloc': {
      allowOnly(
        raw,
        [...COMMON, 'attemptId', 't', 'sessionKind', 'success', 'timeToRelocalizeMs', 'failureReason', 'markersUsed', 'markersRejected', 'verified'],
        'reloc',
      );
      const success = bool(raw, 'success');
      const ttr = raw['timeToRelocalizeMs'];
      let timeToRelocalizeMs: number | null;
      if (success) {
        timeToRelocalizeMs = num(raw, 'timeToRelocalizeMs', 0, LIMITS.maxMs);
      } else {
        if (ttr !== null && ttr !== undefined) {
          throw new ValidationError('"timeToRelocalizeMs" must be null for a failed attempt');
        }
        timeToRelocalizeMs = null;
      }
      const failureReason = optStr(raw, 'failureReason');
      const markersUsed = optInt(raw, 'markersUsed', 0, 64);
      const markersRejected = optInt(raw, 'markersRejected', 0, 64);
      const verified = optBool(raw, 'verified');
      const rec: RelocalizationRecord = {
        kind,
        v,
        runId,
        attemptId: id(raw, 'attemptId'),
        t: iso(raw, 't'),
        sessionKind: oneOf(raw, 'sessionKind', ['same-session', 'new-session', 'app-restart'] as const),
        success,
        timeToRelocalizeMs,
        ...(failureReason !== undefined && { failureReason }),
        ...(markersUsed !== undefined && { markersUsed }),
        ...(markersRejected !== undefined && { markersRejected }),
        ...(verified !== undefined && { verified }),
      };
      return rec;
    }
    case 'anchor-error': {
      allowOnly(
        raw,
        [...COMMON, 'attemptId', 'anchorId', 'targetId', 'measuredBy', 'errorVec', 'horizontalM', 'verticalM', 'distanceFromOriginM'],
        'anchor-error',
      );
      const errorVec = raw['errorVec'] === undefined ? undefined : vec3(raw['errorVec'], '"errorVec"');
      const verticalM = optNum(raw, 'verticalM', -M, M);
      const horizontalM = num(raw, 'horizontalM', 0, M);
      if (errorVec) {
        const h = Math.hypot(errorVec[0], errorVec[2]);
        if (Math.abs(h - horizontalM) > 1e-6) {
          throw new ValidationError('"horizontalM" does not match "errorVec"');
        }
      }
      const rec: AnchorErrorRecord = {
        kind,
        v,
        runId,
        attemptId: id(raw, 'attemptId'),
        anchorId: id(raw, 'anchorId'),
        targetId: id(raw, 'targetId'),
        measuredBy: oneOf(raw, 'measuredBy', ['xr-tap', 'ruler'] as const),
        horizontalM,
        distanceFromOriginM: num(raw, 'distanceFromOriginM', 0, M),
        ...(errorVec !== undefined && { errorVec }),
        ...(verticalM !== undefined && { verticalM }),
      };
      return rec;
    }
    case 'tap-repeat': {
      allowOnly(raw, [...COMMON, 'markId', 'samples'], 'tap-repeat');
      const s = raw['samples'];
      if (!Array.isArray(s) || s.length < 2 || s.length > LIMITS.maxSamples) {
        throw new ValidationError(`"samples" must have 2..${LIMITS.maxSamples} points`);
      }
      const rec: TapRepeatRecord = {
        kind,
        v,
        runId,
        markId: id(raw, 'markId'),
        samples: s.map((p, i) => vec3(p, `"samples[${i}]"`)),
      };
      return rec;
    }
    case 'drift': {
      allowOnly(raw, [...COMMON, 'markId', 'pathLengthM', 'durationMs', 'returnErrorVec'], 'drift');
      const rec: DriftRecord = {
        kind,
        v,
        runId,
        markId: id(raw, 'markId'),
        pathLengthM: num(raw, 'pathLengthM', 0, M),
        durationMs: num(raw, 'durationMs', 0, LIMITS.maxMs),
        returnErrorVec: vec3(raw['returnErrorVec'], '"returnErrorVec"'),
      };
      return rec;
    }
    case 'perf': {
      allowOnly(
        raw,
        [
          ...COMMON,
          't',
          'windowMs',
          'frames',
          'frameMsP50',
          'frameMsP95',
          'jsHeapMB',
          'batteryLevel',
          'charging',
          'batteryTempC',
          'cameraPath',
          'cameraReadMsP50',
          'cameraReadMsP95',
          'detectMsP50',
          'detectMsP95',
          'detectFrames',
        ],
        'perf',
      );
      const cameraPath = raw['cameraPath'] === undefined ? undefined : oneOf(raw, 'cameraPath', CAMERA_PATHS);
      const camOpt = {
        cameraReadMsP50: optNum(raw, 'cameraReadMsP50', 0, 1e5),
        cameraReadMsP95: optNum(raw, 'cameraReadMsP95', 0, 1e5),
        detectMsP50: optNum(raw, 'detectMsP50', 0, 1e5),
        detectMsP95: optNum(raw, 'detectMsP95', 0, 1e5),
        detectFrames: optInt(raw, 'detectFrames', 0, 1e9),
      };
      const jsHeapMB = optNum(raw, 'jsHeapMB', 0, 1e6);
      const batteryLevel = optNum(raw, 'batteryLevel', 0, 1);
      const charging = raw['charging'] === undefined ? undefined : bool(raw, 'charging');
      const batteryTempC = optNum(raw, 'batteryTempC', -40, 100);
      const rec: PerfRecord = {
        kind,
        v,
        runId,
        t: iso(raw, 't'),
        windowMs: num(raw, 'windowMs', 1, LIMITS.maxMs),
        frames: num(raw, 'frames', 0, 1e9),
        frameMsP50: num(raw, 'frameMsP50', 0, 1e5),
        frameMsP95: num(raw, 'frameMsP95', 0, 1e5),
        ...(jsHeapMB !== undefined && { jsHeapMB }),
        ...(batteryLevel !== undefined && { batteryLevel }),
        ...(charging !== undefined && { charging }),
        ...(batteryTempC !== undefined && { batteryTempC }),
        ...(cameraPath !== undefined && { cameraPath }),
        ...Object.fromEntries(Object.entries(camOpt).filter(([, x]) => x !== undefined)),
      };
      return rec;
    }
    case 'marker-range': {
      allowOnly(
        raw,
        [
          ...COMMON,
          't',
          'markerId',
          'sizeM',
          'surface',
          'distanceM',
          'viewAngleDeg',
          'imageWidth',
          'imageHeight',
          'frames',
          'detectedFrames',
          'distanceEstP50M',
          'intrinsics',
          'detectMsP50',
        ],
        'marker-range',
      );
      const frames = int(raw, 'frames', 1, 1e6);
      const detectedFrames = int(raw, 'detectedFrames', 0, 1e6);
      if (detectedFrames > frames) throw new ValidationError('"detectedFrames" exceeds "frames"');
      const viewAngleDeg = optNum(raw, 'viewAngleDeg', 0, 90);
      const distanceEstP50M = optNum(raw, 'distanceEstP50M', 0, 100);
      const detectMsP50 = optNum(raw, 'detectMsP50', 0, 1e5);
      const rec: MarkerRangeRecord = {
        kind,
        v,
        runId,
        t: iso(raw, 't'),
        markerId: int(raw, 'markerId', 0, 1000),
        sizeM: num(raw, 'sizeM', 0.02, 2),
        surface: oneOf(raw, 'surface', ['floor', 'wall', 'free'] as const),
        distanceM: num(raw, 'distanceM', 0.05, 100),
        imageWidth: int(raw, 'imageWidth', 16, 10000),
        imageHeight: int(raw, 'imageHeight', 16, 10000),
        frames,
        detectedFrames,
        intrinsics: oneOf(raw, 'intrinsics', ['xr-projection', 'focal-estimate', 'prior'] as const),
        ...(viewAngleDeg !== undefined && { viewAngleDeg }),
        ...(distanceEstP50M !== undefined && { distanceEstP50M }),
        ...(detectMsP50 !== undefined && { detectMsP50 }),
      };
      return rec;
    }
    default:
      throw new ValidationError(`unknown record kind ${JSON.stringify(kind)}`);
  }
}

/** Parse a JSONL bench file. Throws ValidationError with the line number on the first bad line. */
export function parseJsonl(text: string): BenchRecord[] {
  if (utf8Bytes(text) > LIMITS.maxFileBytes) {
    throw new ValidationError(`file larger than ${LIMITS.maxFileBytes} bytes`);
  }
  const out: BenchRecord[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (line === '') continue;
    if (utf8Bytes(line) > LIMITS.maxLineBytes) {
      throw new ValidationError(`line longer than ${LIMITS.maxLineBytes} bytes`, i + 1);
    }
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      throw new ValidationError('invalid JSON', i + 1);
    }
    try {
      out.push(validateRecord(raw));
    } catch (e) {
      if (e instanceof ValidationError) throw new ValidationError(e.message, i + 1);
      throw e;
    }
  }
  return out;
}
