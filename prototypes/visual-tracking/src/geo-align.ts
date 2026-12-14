/**
 * Outdoor geo-alignment: where a map (local frame, metres, +Y up, floor or
 * ground at y = 0) lies on the Earth, from GPS fixes taken while walking and,
 * optionally, compass headings. Result: T_ENU_from_map, a rotation about the
 * vertical (yaw) plus a translation, at an ENU tangent frame whose origin is
 * the first fix, with uncertainty (docs/contracts/spatial-frames-v1.md: "an
 * arbitrary room requires a measured T_ENU_from_room ... with uncertainty").
 *
 * Generic and on-device: no network, no provider, no map of the user's
 * surroundings leaves the phone. GPS on phones: 3–15 m outdoors, worse near
 * tall buildings; compass: ±5–20° outdoors, much worse indoors near metal.
 * So heading from GPS alone needs a walk of tens of metres; the compass gives
 * a usable heading at once, and the two are combined with their σ.
 *
 * Frames. Local map frame at yaw 0 is the contract's "aligned local
 * geographic frame" (+X east, +Z south, so ENU = (x, −z, y)). Yaw ψ rotates
 * the map's horizontal plane counter-clockwise seen from above (east
 * towards north): ENU_h = Rot(ψ)·(x, −z) + t_h, up = y + t_up.
 */
import { ecefFromLla, enuFromEcef } from '../../marker-core/src/frames.ts';
import type { Vec3 } from './geometry.ts';

export interface GeoFix {
  /** WGS84 geodetic degrees, ellipsoidal height in metres (null when unknown). */
  latDeg: number;
  lonDeg: number;
  altM?: number | null;
  /** Horizontal accuracy, metres (1 σ; the Geolocation API's `accuracy` is ~68 %, use it as is). */
  accuracyM: number;
  altAccuracyM?: number | null;
  /** Where the phone was in the map frame at the time of the fix (camera or device position). */
  mapPos: Vec3;
}

export interface CompassSample {
  /** Camera (or device) forward direction in the map frame. */
  forwardMap: Vec3;
  /** Compass heading of the same direction, degrees clockwise from true north. */
  headingDeg: number;
  /** 1 σ, degrees. */
  sigmaDeg: number;
}

export interface GeoAlignOptions {
  /** GPS-only heading needs the fixes to be spread at least this far from their centre, metres. */
  minSpanM?: number;
  /** Fixes farther than this many σ from the fitted alignment are dropped (two passes). */
  outlierSigma?: number;
}

export interface GeoAlignment {
  /** ENU tangent origin (the first fix). */
  origin: { latDeg: number; lonDeg: number; altM: number };
  /** Map yaw: ENU_h = Rot(yaw)·(x, −z) + t. Radians. */
  yawRad: number;
  /** ENU position of the map origin (up is null when no fix had an altitude). */
  t: [number, number, number | null];
  sigmaYawDeg: number;
  /** Horizontal position σ of the map origin, metres. */
  sigmaPosM: number;
  sigmaUpM: number | null;
  /** Where the heading came from. */
  headingFrom: 'gps' | 'compass' | 'gps+compass';
  fixesUsed: number;
  fixesDropped: number;
  /** Largest distance of a used fix from the weighted centre, metres. */
  spanM: number;
  /** RMS horizontal residual of the used fixes, metres. */
  rmsM: number;
}

export type GeoAlignResult = { ok: true; alignment: GeoAlignment } | { ok: false; reason: 'too-few-fixes' | 'span-too-small' | 'invalid-fix' };

const DEG = Math.PI / 180;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Map point → ENU (east, north, up) under an alignment; up is NaN without altitude. */
export function enuFromMap(a: GeoAlignment, p: Vec3): Vec3 {
  const c = Math.cos(a.yawRad);
  const s = Math.sin(a.yawRad);
  const x = p[0];
  const y = -p[2];
  return [c * x - s * y + a.t[0], s * x + c * y + a.t[1], a.t[2] == null ? NaN : p[1] + a.t[2]];
}

/** ENU → map point (inverse of enuFromMap; up ignored when unknown). */
export function mapFromEnu(a: GeoAlignment, e: Vec3): Vec3 {
  const c = Math.cos(a.yawRad);
  const s = Math.sin(a.yawRad);
  const dx = e[0] - a.t[0];
  const dy = e[1] - a.t[1];
  const x = c * dx + s * dy;
  const y = -s * dx + c * dy;
  return [x, a.t[2] == null ? 0 : e[2] - a.t[2], -y];
}

/** Map yaw of a compass heading: true north in the map's horizontal plane. */
export function northInMap(a: GeoAlignment): Vec3 {
  return mapFromEnuDir(a, [0, 1]);
}

function mapFromEnuDir(a: GeoAlignment, d: [number, number]): Vec3 {
  const c = Math.cos(a.yawRad);
  const s = Math.sin(a.yawRad);
  return [c * d[0] + s * d[1], 0, -(-s * d[0] + c * d[1])];
}

/** Horizontal 1 σ of a map point's ENU position, metres: origin σ plus the lever arm of the yaw σ. */
export function pointSigmaM(a: GeoAlignment, p: Vec3, centre: Vec3 = [0, 0, 0]): number {
  const r = Math.hypot(p[0] - centre[0], p[2] - centre[2]);
  return Math.hypot(a.sigmaPosM, r * a.sigmaYawDeg * DEG);
}

/**
 * Fit T_ENU_from_map from GPS fixes (and compass samples). Weighted 2-D
 * Procrustes for yaw and translation (weights 1/σ²), circular weighted mean
 * with the compass, two passes of outlier rejection. Without compass samples
 * the fixes must span `minSpanM` (default 10 m), since the yaw σ is about
 * σ_gps / span.
 */
export function alignMapToEnu(fixes: readonly GeoFix[], compass: readonly CompassSample[] = [], o: GeoAlignOptions = {}): GeoAlignResult {
  const minSpan = o.minSpanM ?? 10;
  const kOut = o.outlierSigma ?? 3;
  if (!fixes.length) return { ok: false, reason: 'too-few-fixes' };
  for (const f of fixes) {
    if (![f.latDeg, f.lonDeg, f.accuracyM, ...f.mapPos].every(Number.isFinite) || f.accuracyM <= 0 || Math.abs(f.latDeg) > 90) return { ok: false, reason: 'invalid-fix' };
  }
  const f0 = fixes[0]!;
  const h0 = f0.altM ?? 0;
  const origin = { latDeg: f0.latDeg, lonDeg: f0.lonDeg, altM: h0 };
  const pts = fixes.map((f) => {
    const e = enuFromEcef(ecefFromLla(f.latDeg, f.lonDeg, f.altM ?? h0), f0.latDeg, f0.lonDeg, h0);
    return { e, a: [f.mapPos[0], -f.mapPos[2]] as [number, number], w: 1 / (f.accuracyM * f.accuracyM), f };
  });

  // Compass: each sample is a direct yaw measurement.
  const cmp = compass
    .filter((s) => Number.isFinite(s.headingDeg) && s.sigmaDeg > 0 && Math.hypot(s.forwardMap[0], s.forwardMap[2]) > 0.3)
    .map((s) => {
      const local = Math.atan2(-s.forwardMap[2], s.forwardMap[0]); // angle of (x, −z) from east
      const enu = Math.atan2(Math.cos(s.headingDeg * DEG), Math.sin(s.headingDeg * DEG)); // heading → angle from east
      return { yaw: wrap(enu - local), w: 1 / (s.sigmaDeg * DEG) ** 2 };
    });

  let used = pts;
  let fit: ReturnType<typeof fitOnce> | null = null;
  for (let pass = 0; pass < 3; pass++) {
    if (used.length < (cmp.length ? 1 : 3)) return { ok: false, reason: 'too-few-fixes' };
    fit = fitOnce(used, cmp, minSpan);
    if (!fit) return { ok: false, reason: 'span-too-small' };
    if (pass === 2) break;
    const keep = used.filter((p) => residual(fit!, p) <= kOut * Math.max(p.f.accuracyM, 1e-3));
    if (keep.length === used.length) break;
    used = keep;
  }
  const r = fit!;
  // Altitude: weighted mean of (fix height − map height).
  const alt = used.filter((p) => p.f.altM != null && Number.isFinite(p.f.altM));
  let tUp: number | null = null;
  let sigmaUp: number | null = null;
  if (alt.length) {
    let sw = 0;
    let s = 0;
    for (const p of alt) {
      const sa = p.f.altAccuracyM && p.f.altAccuracyM > 0 ? p.f.altAccuracyM : 2 * p.f.accuracyM;
      const w = 1 / (sa * sa);
      sw += w;
      s += w * (p.e[2] - p.f.mapPos[1]);
    }
    tUp = s / sw;
    sigmaUp = Math.sqrt(1 / sw);
  }
  const rms = Math.sqrt(used.reduce((s, p) => s + residual(r, p) ** 2, 0) / used.length);
  return {
    ok: true,
    alignment: {
      origin,
      yawRad: r.yaw,
      t: [r.t[0], r.t[1], tUp],
      sigmaYawDeg: r.sigmaYaw / DEG,
      sigmaPosM: r.sigmaPos,
      sigmaUpM: sigmaUp,
      headingFrom: r.from,
      fixesUsed: used.length,
      fixesDropped: fixes.length - used.length,
      spanM: r.span,
      rmsM: rms,
    },
  };
}

type Pt = { e: Vec3; a: [number, number]; w: number; f: GeoFix };

function fitOnce(ps: readonly Pt[], cmp: readonly { yaw: number; w: number }[], minSpan: number) {
  let sw = 0;
  let ax = 0, ay = 0, bx = 0, by = 0;
  for (const p of ps) {
    sw += p.w;
    ax += p.w * p.a[0];
    ay += p.w * p.a[1];
    bx += p.w * p.e[0];
    by += p.w * p.e[1];
  }
  ax /= sw; ay /= sw; bx /= sw; by /= sw;
  let sc = 0, ss = 0, srr = 0, span = 0;
  for (const p of ps) {
    const x = p.a[0] - ax, y = p.a[1] - ay;
    const u = p.e[0] - bx, v = p.e[1] - by;
    sc += p.w * (x * u + y * v);
    ss += p.w * (x * v - y * u);
    srr += p.w * (x * x + y * y);
    span = Math.max(span, Math.hypot(x, y));
  }
  // GPS yaw and its σ (information Σ w r²); usable only with enough spread.
  const gpsOk = ps.length >= 3 && span >= minSpan && srr > 0;
  const gpsYaw = Math.atan2(ss, sc);
  const gpsInfo = gpsOk ? srr : 0;
  let cInfo = 0, cs = 0, cc = 0;
  for (const c of cmp) {
    cInfo += c.w;
    cs += c.w * Math.sin(c.yaw);
    cc += c.w * Math.cos(c.yaw);
  }
  if (!gpsInfo && !cInfo) return null;
  const yaw = Math.atan2(gpsInfo * Math.sin(gpsYaw) + cs, gpsInfo * Math.cos(gpsYaw) + cc);
  const sigmaYaw = Math.sqrt(1 / (gpsInfo + cInfo));
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const t: [number, number] = [bx - (c * ax - s * ay), by - (s * ax + c * ay)];
  const from: GeoAlignment['headingFrom'] = gpsInfo && cInfo ? 'gps+compass' : gpsInfo ? 'gps' : 'compass';
  // σ of the map origin: centre σ plus the lever arm from the weighted centre to the origin.
  const sigmaPos = Math.hypot(Math.sqrt(1 / sw), Math.hypot(ax, ay) * sigmaYaw);
  return { yaw, t, sigmaYaw, sigmaPos, span, from };
}

function residual(r: { yaw: number; t: [number, number] }, p: Pt): number {
  const c = Math.cos(r.yaw), s = Math.sin(r.yaw);
  return Math.hypot(c * p.a[0] - s * p.a[1] + r.t[0] - p.e[0], s * p.a[0] + c * p.a[1] + r.t[1] - p.e[1]);
}
