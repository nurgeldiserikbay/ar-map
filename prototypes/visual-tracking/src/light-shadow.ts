/**
 * Shadows of virtual objects that match the room's real light, from a
 * LightEstimate. Engine-free:
 *  - `shadowSettings` gives what an engine with shadow maps needs: the
 *    direction the directional light shines along, how dark its shadows are
 *    and how soft;
 *  - `floorShadow` projects an object's points onto the real floor along that
 *    direction and returns the outline (convex hull, map frame), for engines
 *    or pages without shadow maps: draw it as a dark, blurred polygon.
 *
 * With no main light found yet (or a weak one) the shadow is a soft contact
 * shadow straight down: that always looks right, a wrong long shadow does not.
 * Frame RH Y-up like the rest of AR Map; a left-handed engine flips z.
 */
import type { Vec3 } from './geometry.ts';
import type { LightEstimate } from './light-estimate.ts';

export interface ShadowSettings {
  /** Unit vector the light shines along (from the light towards the scene), map frame. */
  shineDir: Vec3;
  /** 0..1, how dark the shadow is (multiply into the shadow's alpha / darkness). */
  strength: number;
  /** 0..1, how soft: 0 crisp (sun, bare lamp), 1 very blurred (overcast, diffuse room). */
  softness: number;
  /** True when the direction comes from a found main light; false: contact shadow straight down. */
  directional: boolean;
}

export interface ShadowOptions {
  /** Below this main-light confidence the shadow falls straight down. Default 0.35. */
  minConfidence?: number;
  /** The light is never lower than this above the horizon, deg (very long shadows look wrong). Default 20. */
  minElevationDeg?: number;
}

const DOWN: Vec3 = [0, -1, 0];

export function shadowSettings(e: LightEstimate, o: ShadowOptions = {}): ShadowSettings {
  const minConf = o.minConfidence ?? 0.35;
  const minEl = ((o.minElevationDeg ?? 20) * Math.PI) / 180;
  // Dark room: faint shadows; bright room: clearer ones.
  const base = 0.25 + 0.35 * Math.min(1, Math.max(0, e.intensity) / 0.6);
  const m = e.main;
  if (!m || m.confidence < minConf || m.dir[1] <= 0) {
    return { shineDir: DOWN, strength: base * 0.8, softness: 0.85, directional: false };
  }
  // Clamp elevation: a light at the horizon would throw endless shadows.
  let [x, y, z] = m.dir;
  const h = Math.hypot(x, z);
  const el = Math.atan2(y, h);
  if (el < minEl && h > 1e-9) {
    y = Math.sin(minEl);
    const k = Math.cos(minEl) / h;
    x *= k;
    z *= k;
  }
  const n = Math.hypot(x, y, z);
  const shineDir: Vec3 = [-x / n, -y / n, -z / n];
  // Higher contrast → a more point-like source → darker, crisper shadow.
  const c = Math.min(1, Math.max(0, (m.contrast - 1) / 4));
  return {
    shineDir,
    strength: Math.min(0.85, base + 0.3 * c * m.confidence),
    softness: Math.max(0.15, 0.8 - 0.6 * c * m.confidence),
    directional: true,
  };
}

/**
 * Outline of the shadow of `points` (e.g. the 8 corners of an object's
 * bounding box, map frame) on the floor plane y = `floorY`, cast along
 * `shineDir`. Returns the convex hull as [x, z] pairs, counter-clockwise
 * seen from above, or [] when the light does not shine downwards. `growM`
 * widens it (a contact shadow should show around the object's footprint).
 */
export function floorShadow(points: readonly Vec3[], shineDir: Vec3, floorY = 0, growM = 0): [number, number][] {
  if (!(shineDir[1] < -1e-6)) return [];
  const pts: [number, number][] = [];
  for (const p of points) {
    const t = (floorY - p[1]) / shineDir[1];
    // Points below the floor cast at themselves.
    const s = Math.max(0, t);
    pts.push([p[0] + s * shineDir[0], p[2] + s * shineDir[2]]);
  }
  const hull = convexHull(pts);
  if (!(growM > 0) || hull.length < 3) return hull;
  // Grow outwards (soft edge, contact shadow wider than the footprint): push each vertex from the centroid.
  const cx = hull.reduce((a, p) => a + p[0], 0) / hull.length;
  const cz = hull.reduce((a, p) => a + p[1], 0) / hull.length;
  return hull.map(([x, z]) => {
    const d = Math.hypot(x - cx, z - cz) || 1;
    return [x + ((x - cx) / d) * growM, z + ((z - cz) / d) * growM] as [number, number];
  });
}

/** Corners of an axis-aligned box. */
export function boxCorners(min: Vec3, max: Vec3): Vec3[] {
  const out: Vec3[] = [];
  for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) out.push([x, y, z]);
  return out;
}

/** Andrew's monotone chain; counter-clockwise in (x, z) with z pointing "down" on a top view, i.e. as math axes (x right, z up). */
function convexHull(p: [number, number][]): [number, number][] {
  const s = [...p].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (s.length < 3) return s;
  const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: [number, number][] = [];
  for (const q of s) {
    while (lo.length >= 2 && cross(lo[lo.length - 2]!, lo[lo.length - 1]!, q) <= 0) lo.pop();
    lo.push(q);
  }
  const up: [number, number][] = [];
  for (let i = s.length - 1; i >= 0; i--) {
    const q = s[i]!;
    while (up.length >= 2 && cross(up[up.length - 2]!, up[up.length - 1]!, q) <= 0) up.pop();
    up.push(q);
  }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
