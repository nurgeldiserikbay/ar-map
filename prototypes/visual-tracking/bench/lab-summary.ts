/**
 * Markdown table of device reports from lab.html (uploaded to the test site's
 * report store, or saved by hand): `npm run labsummary -- reports/*.json`.
 * Device numbers only: never mixed with the synthetic bench.
 */
import { readFileSync } from 'node:fs';

interface Rep {
  format: string;
  synthetic: boolean;
  createdAt: string;
  test: string;
  variant: string;
  profile: string;
  processing: { width: number; height: number };
  summary: {
    seconds: number;
    fps: number | null;
    workerMsP95: number;
    latencyMsP95: number;
    droppedShare: number;
    heapMaxMB: number | null;
    landmarksMax: number;
    coverage: number;
    losses: number;
    recoveryMs: number[];
    relocalizationMs: number[];
    driftAtReacquisition: { driftM: number; accepted: boolean }[];
    loops: { accepted: boolean }[];
    compute: { ba: string | null; vision: string | null };
    imu: { api: string; measuredHz: number } | null;
  };
  room?: { tape: string | null; scans: { summary: { spansM: number[]; heightM: number | null; walls: unknown[]; obstacles: { size: number[] }[]; grid: { free: number; unknown: number } | null; buildMs: number } }[] } | null;
}

const f = (x: number | null | undefined, d = 0) => (x === null || x === undefined || !Number.isFinite(x) ? '—' : x.toFixed(d));
const med = (a: number[]) => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1]! : null);

const files = process.argv.slice(2);
if (!files.length) {
  console.error('usage: npm run labsummary -- <report.json>...');
  process.exit(2);
}
const reps = files.map((p) => ({ p, r: JSON.parse(readFileSync(p, 'utf8')) as Rep })).filter(({ p, r }) => {
  const ok = r.format === 'ar-map/tracking-lab-report' && r.synthetic === false;
  if (!ok) console.error(`${p}: not a device report, skipped`);
  return ok;
});
console.log('Телефоны (не синтетика)\n');
console.log('| Когда | Телефон | Тест | Вариант | Обработка | с | кадр/с | обработка p95, мс | задержка p95, мс | пропуски | память, МБ | точек карты | с позой | потери | восстановление (медиана), с | дрейф, см | петли | вычисления | IMU |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const { r } of reps) {
  const s = r.summary;
  const drift = s.driftAtReacquisition.filter((d) => d.accepted).map((d) => (d.driftM * 100).toFixed(1)).join(', ') || '—';
  console.log(
    `| ${r.createdAt.slice(0, 16)} | ${r.profile} | ${r.test} | ${r.variant} | ${r.processing.width}×${r.processing.height} | ${f(s.seconds)} | ${f(s.fps, 1)} | ${f(s.workerMsP95)} | ${f(s.latencyMsP95)} | ${f(s.droppedShare * 100)} % | ${f(s.heapMaxMB)} | ${s.landmarksMax} | ${f(s.coverage * 100)} % | ${s.losses} | ${f(med(s.recoveryMs) === null ? null : med(s.recoveryMs)! / 1000, 2)} | ${drift} | ${s.loops.filter((l) => l.accepted).length}/${s.loops.length} | BA ${s.compute.ba ?? '—'}, зрение ${s.compute.vision ?? '—'} | ${s.imu ? `${s.imu.api} ${s.imu.measuredHz} Гц` : '—'} |`,
  );
}
const rooms = reps.filter(({ r }) => r.room?.scans.length);
if (rooms.length) {
  console.log('\nГеометрия комнаты: последняя сводка против рулетки\n');
  console.log('| Телефон | Рулетка | Между стенами, м | Высота, м | Стен | Предметы (Ш×В×Г, м) | Свободно | Неизвестно | Расчёт, мс |');
  console.log('|---|---|---|---|---|---|---|---|---|');
  for (const { r } of rooms) {
    const g = r.room!.scans.at(-1)!.summary;
    console.log(
      `| ${r.profile} | ${r.room!.tape ?? '—'} | ${g.spansM.map((x) => x.toFixed(2)).join(' × ') || '—'} | ${f(g.heightM, 2)} | ${g.walls.length} | ${g.obstacles.map((o) => o.size.map((x) => x.toFixed(2)).join('×')).join(', ') || '—'} | ${g.grid ? f(g.grid.free * 100) + ' %' : '—'} | ${g.grid ? f(g.grid.unknown * 100) + ' %' : '—'} | ${f(g.buildMs)} |`,
    );
  }
}
