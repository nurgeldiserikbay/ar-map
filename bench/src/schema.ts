/**
 * P0-04 bench record schema, version 1.
 *
 * A bench file is JSON Lines: one record per line. Every record carries
 * `v` (schema version) and `runId`. Records are produced on the device by a
 * prototype (e.g. prototypes/room-anchor) and analysed offline by `cli.ts`.
 *
 * Conventions (EXPERIMENTAL until P0-01 is approved):
 *  - Units: metres, milliseconds, degrees.
 *  - Vectors are expressed in the *room frame* of the run: right-handed,
 *    +Y up (gravity-aligned), origin and +X defined by the relocalization
 *    method (see docs/p0-02-room-anchor-prototype.md). Not georeferenced.
 *  - Errors are `estimate - groundTruth`.
 *
 * Privacy: records must not contain images, geolocation, account ids,
 * names or free-form personal data. `notes` fields are limited in length
 * and are meant for conditions ("lamp off", "curtains open").
 *
 * Input is treated as untrusted: see validate.ts.
 */

export const SCHEMA_VERSION = 1 as const;

export type Vec3 = [number, number, number];

export type Lighting = 'bright' | 'normal' | 'dim' | 'mixed' | 'unknown';

/** How the session that relocalized relates to the session that created the anchor. */
export type SessionKind =
  /** Same XR session, no reload: measures tracking + frame re-registration. */
  | 'same-session'
  /** New XR session in the same page load (exit and re-enter AR). */
  | 'new-session'
  /** Page/app reloaded: anchors come only from persistent storage. */
  | 'app-restart';

export interface RunRecord {
  kind: 'run';
  v: typeof SCHEMA_VERSION;
  runId: string;
  startedAt: string;
  /** True for generated data used only to test the analyzer. Never mixed with real results. */
  synthetic: boolean;
  appVersion: string;
  /** Relocalization method id, e.g. "reference-points-2pt", "marker-aruco", "cloud-anchors". */
  method: string;
  device: {
    /** Device model string, e.g. "SM-A515F". Required: results are per device. */
    model: string;
    os?: string;
    browser?: string;
  };
  conditions: {
    roomId: string;
    lighting: Lighting;
    notes?: string;
  };
}

export interface RelocalizationRecord {
  kind: 'reloc';
  v: typeof SCHEMA_VERSION;
  runId: string;
  attemptId: string;
  t: string;
  sessionKind: SessionKind;
  success: boolean;
  /** From the start of the attempt (session ready) until a room frame is available. null on failure. */
  timeToRelocalizeMs: number | null;
  failureReason?: string;
}

export interface AnchorErrorRecord {
  kind: 'anchor-error';
  v: typeof SCHEMA_VERSION;
  runId: string;
  attemptId: string;
  anchorId: string;
  /** Id of the physical ground-truth mark the anchor was created on. */
  targetId: string;
  /**
   * How the error was measured:
   *  - "xr-tap": user aimed the reticle at the physical mark; error vector is
   *    computed from the XR hit test. Depends on the platform's own tracking.
   *  - "ruler": user placed a physical token where the virtual anchor appears
   *    and measured token→mark with a ruler. Independent of the SDK.
   */
  measuredBy: 'xr-tap' | 'ruler';
  /** Full error vector in the room frame, if known (xr-tap). */
  errorVec?: Vec3;
  /** Horizontal (XZ-plane) error magnitude, metres. Always present. */
  horizontalM: number;
  /** Vertical error, metres (signed), if known. */
  verticalM?: number;
  /** Distance from the room-frame origin to the target, metres (lever arm for yaw error). */
  distanceFromOriginM: number;
}

/** Repeated aiming at the same physical mark without changing the frame: noise floor of xr-tap. */
export interface TapRepeatRecord {
  kind: 'tap-repeat';
  v: typeof SCHEMA_VERSION;
  runId: string;
  markId: string;
  samples: Vec3[];
}

/** Walk a loop and come back to a mark: tracking drift over a path. */
export interface DriftRecord {
  kind: 'drift';
  v: typeof SCHEMA_VERSION;
  runId: string;
  markId: string;
  pathLengthM: number;
  durationMs: number;
  returnErrorVec: Vec3;
}

export interface PerfRecord {
  kind: 'perf';
  v: typeof SCHEMA_VERSION;
  runId: string;
  t: string;
  windowMs: number;
  frames: number;
  frameMsP50: number;
  frameMsP95: number;
  jsHeapMB?: number;
  batteryLevel?: number;
  charging?: boolean;
  /** Battery temperature in °C, entered manually from `adb shell dumpsys battery`. */
  batteryTempC?: number;
}

export type BenchRecord =
  | RunRecord
  | RelocalizationRecord
  | AnchorErrorRecord
  | TapRepeatRecord
  | DriftRecord
  | PerfRecord;

export type RecordKind = BenchRecord['kind'];
