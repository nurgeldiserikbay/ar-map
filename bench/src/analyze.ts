import type {
  AnchorErrorRecord,
  BenchRecord,
  DriftRecord,
  Lighting,
  MarkerRangeRecord,
  PerfRecord,
  RelocalizationRecord,
  RunRecord,
  SessionKind,
  TapRepeatRecord,
  Vec3,
} from './schema.ts';
import { MIN_N_FOR_P95, max, percentile, rms, wilson } from './stats.ts';
import { ValidationError } from './validate.ts';

/** Hypothesis thresholds. Per docs/collaboration.md these are hypotheses, not commitments. */
export interface Thresholds {
  /** Horizontal anchor error p95, metres. Roadmap stage 2 states "< 10 cm at home". */
  horizontalP95M: number;
  /** Lower bound of the 95% Wilson interval for relocalization success. */
  successRateLowerBound: number;
  /** Time to relocalize p95, ms. */
  timeToRelocalizeP95Ms: number;
  /** Per-frame detection rate (95% CI lower bound) for a distance to count as "in range". */
  markerDetectLowerBound: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  horizontalP95M: 0.1,
  successRateLowerBound: 0.9,
  timeToRelocalizeP95Ms: 10_000,
  markerDetectLowerBound: 0.8,
};

export type GateStatus = 'pass' | 'fail' | 'insufficient-data';

export interface Dist {
  n: number;
  p50: number;
  p95: number;
  max: number;
  /** True when n < MIN_N_FOR_P95: p95 is then just the worst sample. */
  p95Unreliable: boolean;
}

function dist(values: readonly number[]): Dist {
  return {
    n: values.length,
    p50: percentile(values, 50),
    p95: percentile(values, 95),
    max: max(values),
    p95Unreliable: values.length < MIN_N_FOR_P95,
  };
}

export interface AccuracyGroup {
  key: string;
  device: string;
  method: string;
  lighting: Lighting;
  sessionKind: SessionKind;
  relocalization: {
    attempts: number;
    successes: number;
    rate: number;
    rateCi95: [number, number];
    timeToRelocalizeMs: Dist;
    failureReasons: Record<string, number>;
    /** Marker methods: successful attempts confirmed by ≥ 2 markers / attempts that reported the flag. */
    verified: { yes: number; reported: number } | null;
    /** Marker methods: markers rejected as outliers, summed over attempts. */
    markersRejected: number;
  };
  accuracy: Partial<
    Record<
      AnchorErrorRecord['measuredBy'],
      { horizontalM: Dist; verticalAbsM: Dist | null; error3dM: Dist | null; byDistance: { bucket: string; horizontalM: Dist }[] }
    >
  >;
  gates: { name: string; status: GateStatus; detail: string }[];
}

export interface DeviceGroup {
  key: string;
  device: string;
  method: string;
  lighting: Lighting;
  tapRepeat: { marks: number; spreadHorizontalRmsM: Dist } | null;
  drift: { loops: number; returnErrorHorizontalM: Dist; percentOfPath: Dist } | null;
  perf: {
    windows: number;
    frameMsP50Median: number;
    frameMsP95Worst: number;
    approxFpsMedian: number;
    jsHeapMBMax: number | null;
    batteryDropPerHour: number | null;
    batteryTempCMax: number | null;
    /** Camera → detector pipeline, per camera path (only windows that report it). */
    camera: { path: string; windows: number; readMsP95Worst: number | null; detectMsP50Median: number | null; detectMsP95Worst: number | null }[];
  } | null;
}

export interface MarkerRangeRow {
  distanceM: number;
  frames: number;
  detected: number;
  rate: number;
  rateCi95: [number, number];
  /** (estimated − tape) / tape, median over holds that report it. */
  distanceEstRelErr: number | null;
}

export interface MarkerRangeGroup {
  key: string;
  device: string;
  method: string;
  lighting: Lighting;
  sizeM: number;
  surface: string;
  imageWidth: number;
  intrinsics: string;
  rows: MarkerRangeRow[];
  /** Largest tested distance whose detection rate CI lower bound is ≥ the threshold, and every shorter distance too. */
  reliableRangeM: number | null;
}

export interface Report {
  generatedAt: string;
  synthetic: boolean;
  runs: number;
  thresholds: Thresholds;
  accuracyGroups: AccuracyGroup[];
  deviceGroups: DeviceGroup[];
  markerRange: MarkerRangeGroup[];
  warnings: string[];
}

export interface AnalyzeOptions {
  thresholds?: Thresholds;
  /** Allow analysing synthetic runs. Synthetic and real runs are never mixed. */
  allowSynthetic?: boolean;
  now?: Date;
}

const DISTANCE_BUCKETS: [number, number, string][] = [
  [0, 1, '0-1 m'],
  [1, 2, '1-2 m'],
  [2, 4, '2-4 m'],
  [4, Infinity, '4+ m'],
];

function groupBy<T>(items: readonly T[], key: (t: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const it of items) {
    const k = key(it);
    const arr = m.get(k);
    if (arr) arr.push(it);
    else m.set(k, [it]);
  }
  return m;
}

function centroid(points: readonly Vec3[]): Vec3 {
  const c: Vec3 = [0, 0, 0];
  for (const p of points) {
    c[0] += p[0];
    c[1] += p[1];
    c[2] += p[2];
  }
  return [c[0] / points.length, c[1] / points.length, c[2] / points.length];
}

export function analyze(records: readonly BenchRecord[], opts: AnalyzeOptions = {}): Report {
  const thresholds = opts.thresholds ?? DEFAULT_THRESHOLDS;
  const warnings: string[] = [];

  const runs = new Map<string, RunRecord>();
  for (const r of records) {
    if (r.kind !== 'run') continue;
    if (runs.has(r.runId)) throw new ValidationError(`duplicate run record for runId ${r.runId}`);
    runs.set(r.runId, r);
  }
  const synthFlags = new Set([...runs.values()].map((r) => r.synthetic));
  if (synthFlags.size > 1) {
    throw new ValidationError('synthetic and real runs must not be analysed together');
  }
  const synthetic = synthFlags.has(true);
  if (synthetic && !opts.allowSynthetic) {
    throw new ValidationError('input contains synthetic runs; pass allowSynthetic to analyse them');
  }

  const runOf = (r: BenchRecord): RunRecord => {
    const run = runs.get(r.runId);
    if (!run) throw new ValidationError(`record of kind ${r.kind} references unknown runId ${r.runId}`);
    return run;
  };

  const attempts = new Map<string, RelocalizationRecord>();
  for (const r of records) {
    if (r.kind !== 'reloc') continue;
    runOf(r);
    const k = `${r.runId}/${r.attemptId}`;
    if (attempts.has(k)) throw new ValidationError(`duplicate attempt ${k}`);
    attempts.set(k, r);
  }

  const errors: { rec: AnchorErrorRecord; attempt: RelocalizationRecord }[] = [];
  for (const r of records) {
    if (r.kind !== 'anchor-error') continue;
    runOf(r);
    const attempt = attempts.get(`${r.runId}/${r.attemptId}`);
    if (!attempt) throw new ValidationError(`anchor-error references unknown attempt ${r.runId}/${r.attemptId}`);
    if (!attempt.success) {
      throw new ValidationError(`anchor-error recorded for failed attempt ${r.runId}/${r.attemptId}`);
    }
    errors.push({ rec: r, attempt });
  }

  // ---- accuracy / relocalization groups: device × method × lighting × sessionKind
  const accKey = (run: RunRecord, sk: SessionKind) =>
    `${run.device.model} | ${run.method} | ${run.conditions.lighting} | ${sk}`;
  const attemptGroups = groupBy([...attempts.values()], (a) => accKey(runOf(a), a.sessionKind));
  const errorGroups = groupBy(errors, (e) => accKey(runOf(e.rec), e.attempt.sessionKind));
  const accKeys = new Set([...attemptGroups.keys(), ...errorGroups.keys()]);

  const accuracyGroups: AccuracyGroup[] = [];
  for (const key of [...accKeys].sort()) {
    const atts = attemptGroups.get(key) ?? [];
    const errs = errorGroups.get(key) ?? [];
    const sample = atts[0] ?? errs[0]!.attempt;
    const run = runOf(sample);
    const successes = atts.filter((a) => a.success).length;
    const w = wilson(successes, atts.length);
    const failureReasons: Record<string, number> = {};
    for (const a of atts) {
      if (!a.success) {
        const reason = a.failureReason ?? 'unspecified';
        failureReasons[reason] = (failureReasons[reason] ?? 0) + 1;
      }
    }
    const ttr = atts.filter((a) => a.success).map((a) => a.timeToRelocalizeMs!);

    const accuracy: AccuracyGroup['accuracy'] = {};
    for (const [by, list] of groupBy(errs, (e) => e.rec.measuredBy)) {
      const recs = list.map((e) => e.rec);
      const vert = recs.filter((r) => r.verticalM !== undefined).map((r) => Math.abs(r.verticalM!));
      const e3 = recs.filter((r) => r.errorVec).map((r) => Math.hypot(...r.errorVec!));
      accuracy[by as AnchorErrorRecord['measuredBy']] = {
        horizontalM: dist(recs.map((r) => r.horizontalM)),
        verticalAbsM: vert.length ? dist(vert) : null,
        error3dM: e3.length ? dist(e3) : null,
        byDistance: DISTANCE_BUCKETS.map(([lo, hi, bucket]) => ({
          bucket,
          horizontalM: dist(recs.filter((r) => r.distanceFromOriginM >= lo && r.distanceFromOriginM < hi).map((r) => r.horizontalM)),
        })).filter((b) => b.horizontalM.n > 0),
      };
    }

    const gates: AccuracyGroup['gates'] = [];
    // Prefer the SDK-independent measurement for the accuracy gate.
    const accForGate = accuracy.ruler ?? accuracy['xr-tap'];
    const gateSource = accuracy.ruler ? 'ruler' : 'xr-tap';
    if (!accForGate) {
      gates.push({ name: 'horizontal p95', status: 'insufficient-data', detail: 'no anchor-error records' });
    } else if (accForGate.horizontalM.p95Unreliable) {
      gates.push({
        name: 'horizontal p95',
        status: 'insufficient-data',
        detail: `n=${accForGate.horizontalM.n} (${gateSource}) < ${MIN_N_FOR_P95}`,
      });
    } else {
      const ok = accForGate.horizontalM.p95 <= thresholds.horizontalP95M;
      gates.push({
        name: 'horizontal p95',
        status: ok ? 'pass' : 'fail',
        detail: `${fmtM(accForGate.horizontalM.p95)} (${gateSource}) vs ≤ ${fmtM(thresholds.horizontalP95M)}`,
      });
    }
    if (atts.length === 0) {
      gates.push({ name: 'success rate', status: 'insufficient-data', detail: 'no attempts' });
    } else {
      // The lower CI bound can only reach 0.9 with enough attempts, so this gate self-reports small n as a failure to prove.
      const ok = w.lo >= thresholds.successRateLowerBound;
      gates.push({
        name: 'success rate',
        status: ok ? 'pass' : atts.length < MIN_N_FOR_P95 ? 'insufficient-data' : 'fail',
        detail: `${successes}/${atts.length}, 95% CI [${pct(w.lo)}, ${pct(w.hi)}] vs lower bound ≥ ${pct(thresholds.successRateLowerBound)}`,
      });
    }
    if (ttr.length < MIN_N_FOR_P95) {
      gates.push({ name: 'time to relocalize p95', status: 'insufficient-data', detail: `n=${ttr.length} < ${MIN_N_FOR_P95}` });
    } else {
      const p95 = percentile(ttr, 95);
      gates.push({
        name: 'time to relocalize p95',
        status: p95 <= thresholds.timeToRelocalizeP95Ms ? 'pass' : 'fail',
        detail: `${Math.round(p95)} ms vs ≤ ${thresholds.timeToRelocalizeP95Ms} ms`,
      });
    }

    accuracyGroups.push({
      key,
      device: run.device.model,
      method: run.method,
      lighting: run.conditions.lighting,
      sessionKind: sample.sessionKind,
      relocalization: {
        attempts: atts.length,
        successes,
        rate: w.p,
        rateCi95: [w.lo, w.hi],
        timeToRelocalizeMs: dist(ttr),
        failureReasons,
        verified: atts.some((a) => a.verified !== undefined)
          ? { yes: atts.filter((a) => a.success && a.verified === true).length, reported: atts.filter((a) => a.verified !== undefined).length }
          : null,
        markersRejected: atts.reduce((n, a) => n + (a.markersRejected ?? 0), 0),
      },
      accuracy,
      gates,
    });
  }

  // ---- device groups: device × method × lighting
  const devKey = (run: RunRecord) => `${run.device.model} | ${run.method} | ${run.conditions.lighting}`;
  const taps = groupBy(records.filter((r): r is TapRepeatRecord => r.kind === 'tap-repeat'), (r) => devKey(runOf(r)));
  const drifts = groupBy(records.filter((r): r is DriftRecord => r.kind === 'drift'), (r) => devKey(runOf(r)));
  const perfs = groupBy(records.filter((r): r is PerfRecord => r.kind === 'perf'), (r) => devKey(runOf(r)));
  const devKeys = new Set([...taps.keys(), ...drifts.keys(), ...perfs.keys()]);
  const deviceGroups: DeviceGroup[] = [];
  for (const key of [...devKeys].sort()) {
    const any = (taps.get(key) ?? drifts.get(key) ?? perfs.get(key))![0]!;
    const run = runOf(any);
    const t = taps.get(key);
    const d = drifts.get(key);
    const p = perfs.get(key);

    let perf: DeviceGroup['perf'] = null;
    if (p) {
      const sorted = [...p].sort((a, b) => a.t.localeCompare(b.t));
      const heaps = sorted.filter((x) => x.jsHeapMB !== undefined).map((x) => x.jsHeapMB!);
      const temps = sorted.filter((x) => x.batteryTempC !== undefined).map((x) => x.batteryTempC!);
      const batt = sorted.filter((x) => x.batteryLevel !== undefined && x.charging !== true);
      let batteryDropPerHour: number | null = null;
      if (batt.length >= 2) {
        const first = batt[0]!;
        const last = batt[batt.length - 1]!;
        const hours = (Date.parse(last.t) - Date.parse(first.t)) / 3_600_000;
        if (hours >= 0.05) batteryDropPerHour = (first.batteryLevel! - last.batteryLevel!) / hours;
        else warnings.push(`${key}: battery window shorter than 3 min, drop rate not computed`);
      }
      const p50s = sorted.map((x) => x.frameMsP50);
      const medP50 = percentile(p50s, 50);
      perf = {
        windows: sorted.length,
        frameMsP50Median: medP50,
        frameMsP95Worst: max(sorted.map((x) => x.frameMsP95)),
        approxFpsMedian: medP50 > 0 ? 1000 / medP50 : Number.NaN,
        jsHeapMBMax: heaps.length ? max(heaps) : null,
        batteryDropPerHour,
        batteryTempCMax: temps.length ? max(temps) : null,
        camera: [...groupBy(sorted.filter((x) => x.cameraPath !== undefined), (x) => x.cameraPath!)].map(([path, ws]) => {
          const reads = ws.filter((x) => x.cameraReadMsP95 !== undefined).map((x) => x.cameraReadMsP95!);
          const d50 = ws.filter((x) => x.detectMsP50 !== undefined).map((x) => x.detectMsP50!);
          const d95 = ws.filter((x) => x.detectMsP95 !== undefined).map((x) => x.detectMsP95!);
          return {
            path,
            windows: ws.length,
            readMsP95Worst: reads.length ? max(reads) : null,
            detectMsP50Median: d50.length ? percentile(d50, 50) : null,
            detectMsP95Worst: d95.length ? max(d95) : null,
          };
        }),
      };
    }

    deviceGroups.push({
      key,
      device: run.device.model,
      method: run.method,
      lighting: run.conditions.lighting,
      tapRepeat: t
        ? {
            marks: t.length,
            spreadHorizontalRmsM: dist(
              t.map((rec) => {
                const c = centroid(rec.samples);
                return rms(rec.samples.map((s) => Math.hypot(s[0] - c[0], s[2] - c[2])));
              }),
            ),
          }
        : null,
      drift: d
        ? {
            loops: d.length,
            returnErrorHorizontalM: dist(d.map((x) => Math.hypot(x.returnErrorVec[0], x.returnErrorVec[2]))),
            percentOfPath: dist(
              d.filter((x) => x.pathLengthM > 0).map((x) => (100 * Math.hypot(x.returnErrorVec[0], x.returnErrorVec[2])) / x.pathLengthM),
            ),
          }
        : null,
      perf,
    });
  }

  for (const g of accuracyGroups) {
    if (g.accuracy['xr-tap'] && !g.accuracy.ruler) {
      warnings.push(
        `${g.key}: only xr-tap errors; they depend on the platform's own tracking. Add ruler measurements for an SDK-independent reference.`,
      );
    }
  }
  if (runs.size === 0) warnings.push('no run records');

  // ---- marker detection range: device × method × lighting × size × surface × image width × intrinsics
  const ranges = records.filter((r): r is MarkerRangeRecord => r.kind === 'marker-range');
  const rangeKey = (r: MarkerRangeRecord) => {
    const run = runOf(r);
    return `${devKey(run)} | ${(r.sizeM * 100).toFixed(1)} cm | ${r.surface} | ${r.imageWidth}px | ${r.intrinsics}`;
  };
  const markerRange: MarkerRangeGroup[] = [];
  for (const [key, list] of [...groupBy(ranges, rangeKey)].sort(([a], [b]) => a.localeCompare(b))) {
    const run = runOf(list[0]!);
    // Holds at the same tape distance (±1 cm) are pooled.
    const byDist = groupBy(list, (r) => (Math.round(r.distanceM * 100) / 100).toFixed(2));
    const rows: MarkerRangeRow[] = [...byDist]
      .map(([d, rs]) => {
        const frames = rs.reduce((n, r) => n + r.frames, 0);
        const detected = rs.reduce((n, r) => n + r.detectedFrames, 0);
        const w = wilson(detected, frames);
        const rel = rs.filter((r) => r.distanceEstP50M !== undefined).map((r) => (r.distanceEstP50M! - r.distanceM) / r.distanceM);
        return { distanceM: Number(d), frames, detected, rate: w.p, rateCi95: [w.lo, w.hi] as [number, number], distanceEstRelErr: rel.length ? percentile(rel, 50) : null };
      })
      .sort((a, b) => a.distanceM - b.distanceM);
    let reliableRangeM: number | null = null;
    for (const row of rows) {
      if (row.rateCi95[0] >= thresholds.markerDetectLowerBound) reliableRangeM = row.distanceM;
      else break;
    }
    markerRange.push({
      key,
      device: run.device.model,
      method: run.method,
      lighting: run.conditions.lighting,
      sizeM: list[0]!.sizeM,
      surface: list[0]!.surface,
      imageWidth: list[0]!.imageWidth,
      intrinsics: list[0]!.intrinsics,
      rows,
      reliableRangeM,
    });
    if (rows.length < 3) warnings.push(`${key}: marker range measured at fewer than 3 distances`);
  }

  return {
    generatedAt: (opts.now ?? new Date()).toISOString(),
    synthetic,
    runs: runs.size,
    thresholds,
    accuracyGroups,
    deviceGroups,
    markerRange,
    warnings,
  };
}

export function fmtM(m: number): string {
  if (!Number.isFinite(m)) return '—';
  return m < 1 ? `${(m * 100).toFixed(1)} cm` : `${m.toFixed(2)} m`;
}

function pct(x: number): string {
  return Number.isFinite(x) ? `${(x * 100).toFixed(0)}%` : '—';
}

function fmtDist(d: Dist, f: (x: number) => string = fmtM): string {
  if (d.n === 0) return '—';
  return `${f(d.p50)} / ${f(d.p95)}${d.p95Unreliable ? '*' : ''} / ${f(d.max)} (n=${d.n})`;
}

const ms = (x: number) => (Number.isFinite(x) ? `${Math.round(x)} ms` : '—');

export function toMarkdown(r: Report): string {
  const out: string[] = [];
  out.push('# Bench report');
  out.push('');
  if (r.synthetic) {
    out.push('> **SYNTHETIC DATA.** This report was produced from generated records to test the analyzer. It is not a measurement.');
    out.push('');
  }
  out.push(`Generated ${r.generatedAt}. Runs: ${r.runs}.`);
  out.push('');
  out.push(
    `Distributions are p50 / p95 / max (n). Percentiles use the nearest-rank method; \`*\` marks p95 with n < ${MIN_N_FOR_P95}, which is just the worst sample. Thresholds are hypotheses (docs/collaboration.md).`,
  );
  out.push('');
  out.push('## Relocalization and anchor accuracy');
  out.push('');
  for (const g of r.accuracyGroups) {
    out.push(`### ${g.device} · ${g.method} · light: ${g.lighting} · ${g.sessionKind}`);
    out.push('');
    const rl = g.relocalization;
    out.push(`- Relocalization: ${rl.successes}/${rl.attempts} (${pct(rl.rate)}, 95% CI ${pct(rl.rateCi95[0])}–${pct(rl.rateCi95[1])})`);
    out.push(`- Time to relocalize: ${fmtDist(rl.timeToRelocalizeMs, ms)}`);
    const reasons = Object.entries(rl.failureReasons);
    if (reasons.length) out.push(`- Failures: ${reasons.map(([k, v]) => `${k} × ${v}`).join(', ')}`);
    if (rl.verified) out.push(`- Confirmed by ≥ 2 markers: ${rl.verified.yes}/${rl.verified.reported}; markers rejected as moved: ${rl.markersRejected}`);
    for (const [by, a] of Object.entries(g.accuracy)) {
      out.push(`- Error, ${by}: horizontal ${fmtDist(a.horizontalM)}`);
      if (a.verticalAbsM) out.push(`  - |vertical| ${fmtDist(a.verticalAbsM)}`);
      if (a.error3dM) out.push(`  - 3D ${fmtDist(a.error3dM)}`);
      for (const b of a.byDistance) out.push(`  - at ${b.bucket} from origin: ${fmtDist(b.horizontalM)}`);
    }
    out.push('');
    out.push('| Gate (hypothesis) | Status | Detail |');
    out.push('| --- | --- | --- |');
    for (const gate of g.gates) out.push(`| ${gate.name} | ${gate.status} | ${gate.detail} |`);
    out.push('');
  }
  if (r.deviceGroups.length) {
    out.push('## Noise floor, drift and performance');
    out.push('');
    for (const g of r.deviceGroups) {
      out.push(`### ${g.device} · ${g.method} · light: ${g.lighting}`);
      out.push('');
      if (g.tapRepeat) out.push(`- Tap repeatability (RMS horizontal spread per mark): ${fmtDist(g.tapRepeat.spreadHorizontalRmsM)}`);
      if (g.drift) {
        out.push(`- Loop drift, horizontal: ${fmtDist(g.drift.returnErrorHorizontalM)}`);
        out.push(`- Loop drift, % of path: ${fmtDist(g.drift.percentOfPath, (x) => `${x.toFixed(2)}%`)}`);
      }
      if (g.perf) {
        const p = g.perf;
        out.push(
          `- Frame time: median p50 ${p.frameMsP50Median.toFixed(1)} ms (~${p.approxFpsMedian.toFixed(0)} FPS), worst p95 ${p.frameMsP95Worst.toFixed(1)} ms over ${p.windows} windows`,
        );
        out.push(`- JS heap max: ${p.jsHeapMBMax === null ? 'n/a' : `${p.jsHeapMBMax.toFixed(0)} MB`}`);
        out.push(`- Battery drop: ${p.batteryDropPerHour === null ? 'n/a' : `${pct(p.batteryDropPerHour)}/h`}`);
        out.push(`- Battery temperature max: ${p.batteryTempCMax === null ? 'n/a (enter from adb)' : `${p.batteryTempCMax.toFixed(1)} °C`}`);
        const f = (x: number | null) => (x === null ? 'n/a' : `${x.toFixed(1)} ms`);
        for (const c of p.camera) {
          out.push(`- Camera path ${c.path} (${c.windows} windows): read p95 worst ${f(c.readMsP95Worst)}, detect p50 ${f(c.detectMsP50Median)}, detect p95 worst ${f(c.detectMsP95Worst)}`);
        }
      }
      out.push('');
    }
  }
  if (r.markerRange.length) {
    out.push('## Marker detection range');
    out.push('');
    out.push(
      `Per-frame detection rate with 95% Wilson CI. "Reliable range" = largest distance such that this and every shorter tested distance has CI lower bound ≥ ${pct(r.thresholds.markerDetectLowerBound)} (hypothesis).`,
    );
    out.push('');
    for (const g of r.markerRange) {
      out.push(`### ${g.device} · ${g.method} · light: ${g.lighting} · marker ${(g.sizeM * 100).toFixed(1)} cm on ${g.surface} · ${g.imageWidth} px · intrinsics: ${g.intrinsics}`);
      out.push('');
      out.push(`Reliable range: ${g.reliableRangeM === null ? 'none of the tested distances' : fmtM(g.reliableRangeM)}`);
      out.push('');
      out.push('| Distance | Detected / frames | Rate (95% CI) | Distance estimate error (median) |');
      out.push('| --- | --- | --- | --- |');
      for (const row of g.rows) {
        out.push(
          `| ${fmtM(row.distanceM)} | ${row.detected}/${row.frames} | ${pct(row.rate)} (${pct(row.rateCi95[0])}–${pct(row.rateCi95[1])}) | ${row.distanceEstRelErr === null ? '—' : `${(row.distanceEstRelErr * 100).toFixed(1)}%`} |`,
        );
      }
      out.push('');
    }
  }
  if (r.warnings.length) {
    out.push('## Warnings');
    out.push('');
    for (const w of r.warnings) out.push(`- ${w}`);
    out.push('');
  }
  return out.join('\n');
}
