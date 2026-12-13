/**
 * SYNTHETIC map-building bench: build a map while tracking a scenario, export
 * it as map-draft-v1, measure landmark accuracy and σ calibration against
 * ground truth, and relocalise a second session (marker removed) against it.
 *
 *   npm run mapbench                       # walk-1m walk-3m → results/map-synthetic-<date>.{json,md}
 *   npm run mapbench -- --quick walk-1m    # shorter, for CI
 *
 * Not a phone measurement (docs/map-building.md).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateMapDraft } from '../../../contracts/map-v1.mjs';
import { scenario } from '../sim/scenarios.ts';
import { keyframePathM, landmarkErrors, relocalizeFromDraft, revisitScenario, runAndBuild, SYNTHETIC_DRAFT } from './map-metrics.ts';

const args = process.argv.slice(2);
const quick = args.includes('--quick');
const oi = args.indexOf('--out');
const outDir = oi >= 0 ? args[oi + 1]! : join(import.meta.dirname, 'results');
const names = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--out');
const list = names.length ? names : ['walk-1m', 'walk-3m', 'room-loop', 'large-area'];
const fps = quick ? 10 : 15;

const rows = [];
let failed = false;
for (const name of list) {
  const s = scenario(name);
  const t0 = performance.now();
  const { run, builder } = runAndBuild(s, { fps, maxSeconds: quick ? 8 : undefined });
  const { draft, local } = builder.toDraft(SYNTHETIC_DRAFT);
  const valid = validateMapDraft(draft);
  const bytes = Buffer.byteLength(JSON.stringify(draft));
  const { errors, ...err } = landmarkErrors(local, run, s);
  // Points made with the marker in view vs points moved by a drift correction
  // (honest larger σ, see Landmark.driftM): the accuracy gate is on the first.
  const med = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[xs.length >> 1]! : NaN);
  const markerErr = med(errors.filter((_, i) => local.landmarks[i]!.driftM === 0));
  const driftErrs = errors.filter((_, i) => local.landmarks[i]!.driftM > 0);
  const reloc = relocalizeFromDraft(draft, revisitScenario(s), { fps: 10, maxSeconds: quick ? 2 : 3 });
  const sig = local.landmarks.map((l) => l.sigmaM!).sort((a, b) => a - b);
  const row = {
    scenario: name,
    frames: run.frames.length,
    keyframes: local.keyframes.length,
    keyframePathM: keyframePathM(local.keyframes),
    stats: local.stats,
    draftBytes: bytes,
    draftValid: valid.ok,
    sigmaMedianM: sig[sig.length >> 1] ?? NaN,
    landmarkError: err,
    markerPoints: { n: errors.length - driftErrs.length, medianErrM: markerErr },
    driftPoints: { n: driftErrs.length, medianErrM: med(driftErrs) },
    relocalization: reloc,
    seconds: (performance.now() - t0) / 1000,
  };
  const ok = valid.ok && markerErr < 0.015 && err.within95 > 0.85 && reloc.firstPoseFrame !== null && reloc.medianPosErrM < 0.02;
  failed ||= !ok;
  console.error(`${name}: ${ok ? 'ok' : 'FAIL'} — ${local.stats.exported} landmarks, median err ${(markerErr * 1000).toFixed(1)} mm (marker) / ${(med(driftErrs) * 1000).toFixed(1)} mm (${driftErrs.length} after drift correction), reloc ${reloc.firstPoseFrame === null ? 'none' : (reloc.medianPosErrM * 1000).toFixed(1) + ' mm'} (${row.seconds.toFixed(0)} s)`);
  rows.push(row);
}

const mm = (x: number) => (Number.isFinite(x) ? (x * 1000).toFixed(1) : '—');
const md = [
  `# Построение карт — СИНТЕТИКА (${new Date().toISOString().slice(0, 10)})`,
  '',
  'Отрендеренные сцены с точной геометрией, не телефон. fps ' + fps + (quick ? ', --quick' : '') + '.',
  '',
  'Точки, сдвинутые поправкой дрейфа (возврат к маркеру, замыкание петли), идут в карту с честной увеличенной σ (не меньше 4 см): они нужны, чтобы узнать комнату с других сторон. Порог точности (медиана < 15 мм) — на точках, сделанных при маркере; σ проверяется по всем (доля в 95% эллипсе > 85%).',
  '',
  '| сценарий | кадров | ключевых кадров | точек в карте (из увиденных) | отброшено: σ неизвестна / σ велика / мало наблюдений / не заякорены | ошибка точек медиана / p90 / max, мм | медиана: точки при маркере / после поправки дрейфа (их число), мм | доля в 95% эллипсе | ошибка/σ (медиана) | размер черновика, КБ | релокализация: первый кадр (время, вычисления), медиана ошибки, мм |',
  '|---|---|---|---|---|---|---|---|---|---|---|',
  ...rows.map(
    (r) =>
      `| ${r.scenario} | ${r.frames} | ${r.keyframes} | ${r.stats.exported} (${r.stats.seen}) | ${r.stats.filtered.sigmaUnknown} / ${r.stats.filtered.sigmaTooLarge} / ${r.stats.filtered.fewObservations} / ${r.stats.filtered.notAnchored} | ${mm(r.landmarkError.medianM)} / ${mm(r.landmarkError.p90M)} / ${mm(r.landmarkError.maxM)} | ${mm(r.markerPoints.medianErrM)} / ${mm(r.driftPoints.medianErrM)} (${r.driftPoints.n}) | ${(r.landmarkError.within95 * 100).toFixed(0)}% | ${r.landmarkError.medianErrOverSigma.toFixed(2)} | ${(r.draftBytes / 1024).toFixed(0)} | ${r.relocalization.firstPoseFrame ?? "—"} (${r.relocalization.firstPoseMs ?? "—"} мс, вычисления ${r.relocalization.computeToFirstPoseMs?.toFixed(0) ?? "—"} мс), ${mm(r.relocalization.medianPosErrM)} |`,
  ),
  '',
];
mkdirSync(outDir, { recursive: true });
const stem = `map-synthetic-${new Date().toISOString().slice(0, 10)}`;
writeFileSync(join(outDir, stem + '.json'), JSON.stringify(rows, null, 2) + '\n');
writeFileSync(join(outDir, stem + '.md'), md.join('\n'));
console.error(`wrote ${join(outDir, stem)}.{json,md}`);
process.exit(failed ? 1 : 0);
