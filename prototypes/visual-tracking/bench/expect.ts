/**
 * Pass/fail rules per scenario. They encode the ADR P0-07 behaviour (no
 * fabricated pose, conflict instead of silent snapping, recovery) and loose
 * regression bounds on the SYNTHETIC numbers. Bounds are regression guards
 * for this renderer, not accuracy targets for phones.
 */
import type { Scenario } from '../sim/scenarios.ts';
import type { Metrics } from './metrics.ts';

export function checkExpectations(s: Scenario, m: Metrics): string[] {
  const e = s.expect;
  const fail: string[] = [];
  if (m.initialized !== e.initializes) fail.push(e.initializes ? 'never initialised' : 'initialised without the configured marker');
  if (m.grossErrors > 0) fail.push(`${m.grossErrors} poses with error > 0.5 m (fabricated pose)`);
  if (e.minTrackedAfterExitS !== undefined) {
    const best = Math.max(0, ...m.excursions.map((x) => x.trackedS));
    if (best < e.minTrackedAfterExitS) fail.push(`tracked ${best.toFixed(1)} s after the marker left, need ≥ ${e.minTrackedAfterExitS} s`);
  }
  if (e.reacquires && !m.driftEvents.some((d) => d.accepted)) fail.push('no accepted marker re-acquisition');
  if (e.conflict && m.conflicts === 0) fail.push('moved marker copy was not reported as a conflict');
  if (!e.conflict && m.conflicts > 0) fail.push(`${m.conflicts} unexpected marker conflicts`);
  if (m.falseLoops > 0) fail.push(`${m.falseLoops} accepted loop closures made the true error worse (false loop)`);
  // Drift this small is below what a closure can measure (loopMinCorrectionSigma): it rightly leaves it alone.
  if (e.closesLoop && !(m.ateMaxM <= 0.06) && !m.loops.some((l) => l.trueErrBeforeM !== null && l.trueErrAfterM !== null && l.trueErrAfterM < l.trueErrBeforeM)) fail.push('no markerless loop closure that reduced the error');
  if (e.recovers && m.losses > m.recoveries) fail.push(`lost ${m.losses}×, recovered ${m.recoveries}×`);
  const maxAte = e.maxAteM ?? 0.25;
  if (e.initializes && Number.isFinite(m.ateMaxM) && m.ateMaxM > maxAte) fail.push(`ATE max ${(m.ateMaxM * 100).toFixed(0)} cm > ${(maxAte * 100).toFixed(0)} cm`);
  return fail;
}
