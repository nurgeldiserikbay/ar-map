/** Per-run diagnostics for #318. Neither camera motion nor a completed lap can be proven here. */
export function isFloorTest(id: string) {
  return id === 'floor-start' || id === 'floor-blank';
}

const labels = {
  'insufficient-data': 'Недостаточно данных. Проверьте свет и датчики, дождитесь конца минуты.',
  'marker-visible': 'В кадре была метка. Повторите на однотонном полу без метки.',
  'unexpected-ready': 'На однотонном полу трекер сообщил о готовности. Проверьте условия теста.',
  'blank-not-ready': 'На однотонном полу готовности не было, деталей мало. Ожидаемый результат.',
  'not-ready': 'Трекер не достиг готовности на полу с рисунком.',
  'missing-check': 'Мало замеров. При обходе удерживайте контрольную метку в кадре.',
  'outside-targets': 'Есть отклонения от ориентиров 5 с, 5 % и 5 см.',
  'within-targets': 'Замеры в пределах ориентиров 5 с, 5 % и 5 см.',
};

type Evidence = {
  readyS: number | null;
  check: { spanS: number; scaleErrPct: number; wanderMaxCm: number } | null;
  hints: Record<string, number>;
};

export function floorResult(id: string, start: Evidence | null, run: {
  seconds: number;
  frames: number;
  markers: { anyMarker: number } | null;
  imu: { api: string; measuredHz: number } | null;
}, errors: number) {
  const result = (status: keyof typeof labels) => ({ status, message: labels[status] });
  const blank = id === 'floor-blank';
  if (blank && run.markers?.anyMarker) return result('marker-visible');
  // Even a brief ready state before a restart or an early stop deserves review.
  if (blank && start && start.readyS !== null) return result('unexpected-ready');
  if (!start || errors || run.seconds < 58 || run.frames < 60 || !run.markers ||
      !run.imu || ['none', 'off'].includes(run.imu.api) || !(run.imu.measuredHz > 0))
    return result('insufficient-data');
  if (blank) return result((start.hints['low-texture'] ?? 0) > run.frames / 2 ? 'blank-not-ready' : 'insufficient-data');
  if (start.readyS === null) return result('not-ready');
  const c = start.check;
  if (!c || c.spanS < 30 || !Number.isFinite(c.scaleErrPct) || !Number.isFinite(c.wanderMaxCm))
    return result('missing-check');
  return result(start.readyS <= 5 && Math.abs(c.scaleErrPct) <= 5 && c.wanderMaxCm <= 5 ? 'within-targets' : 'outside-targets');
}
