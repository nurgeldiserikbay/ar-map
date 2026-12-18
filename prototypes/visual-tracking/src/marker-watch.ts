/**
 * Lab diagnostics: did the detector see any ArUco marker, and was it the one the session waits for?
 * A run where the tracker never leaves 'initializing' looks the same whether no marker was in view,
 * a different id was printed, or the marker was too small/glary to decode. This keeps the counts
 * that tell those apart, for the report and for the on-screen hint. Pure, no DOM.
 */

export interface SeenMarker {
  id: number;
  /** Mean side in processing-frame pixels. */
  sidePx: number;
}

export interface MarkerWatchSummary {
  /** Frames on which the detector ran. */
  detectorRuns: number;
  /** Of those, frames with any decoded marker. */
  anyMarker: number;
  /** Of those, frames with the configured id. */
  configured: number;
  /** Frames per decoded id (any id). */
  ids: Record<string, number>;
  /** Median side of the configured marker when seen, px in the processing frame (null if never). */
  sidePxP50: number | null;
}

export type MarkerHint =
  | { kind: 'ok' }
  | { kind: 'none'; seconds: number }
  | { kind: 'other-id'; seconds: number; seenId: number }
  | { kind: 'small'; seconds: number; sidePx: number };

/** Below this side the marker pose is too weak to start reliably (about 1/16 of a 320 px frame). */
export const SMALL_MARKER_PX = 20;

export class MarkerWatch {
  private runs = 0;
  private any = 0;
  private hits = 0;
  private readonly ids = new Map<number, number>();
  private readonly sides: number[] = [];
  private lastConfiguredMs: number | null = null;
  private lastOtherId: number | null = null;
  private lastSidePx: number | null = null;

  constructor(
    readonly markerId: number,
    readonly startMs: number,
  ) {}

  /** One frame: `seen` is null when the detector did not run on it. */
  add(tMs: number, seen: SeenMarker[] | null): void {
    if (!seen) return;
    this.runs++;
    if (seen.length) this.any++;
    let mine: SeenMarker | null = null;
    for (const m of seen) {
      this.ids.set(m.id, (this.ids.get(m.id) ?? 0) + 1);
      if (m.id === this.markerId) mine = m;
      else this.lastOtherId = m.id;
    }
    if (mine) {
      this.hits++;
      this.lastConfiguredMs = tMs;
      this.lastSidePx = mine.sidePx;
      if (this.sides.length < 20_000) this.sides.push(mine.sidePx);
    }
  }

  summary(): MarkerWatchSummary {
    const s = [...this.sides].sort((a, b) => a - b);
    return {
      detectorRuns: this.runs,
      anyMarker: this.any,
      configured: this.hits,
      ids: Object.fromEntries([...this.ids].sort((a, b) => a[0] - b[0]).map(([k, v]) => [String(k), v])),
      sidePxP50: s.length ? +s[Math.floor((s.length - 1) / 2)]!.toFixed(1) : null,
    };
  }

  /**
   * What to tell the user while the tracker has no pose yet. `posed` = the tracker has published a
   * pose at least once; after that the regular hints apply and this returns 'ok'.
   */
  hint(tMs: number, posed: boolean, waitMs = 3000): MarkerHint {
    if (posed) return { kind: 'ok' };
    const since = this.lastConfiguredMs ?? this.startMs;
    const seconds = Math.max(0, (tMs - since) / 1000);
    if (this.lastConfiguredMs !== null && this.lastSidePx !== null && this.lastSidePx < SMALL_MARKER_PX && tMs - this.lastConfiguredMs < waitMs)
      return { kind: 'small', seconds, sidePx: this.lastSidePx };
    if (tMs - since < waitMs) return { kind: 'ok' };
    if (this.lastOtherId !== null) return { kind: 'other-id', seconds, seenId: this.lastOtherId };
    return { kind: 'none', seconds };
  }
}

/** The hint in plain Russian (the lab's language). */
export function markerHintRu(h: MarkerHint, markerId: number, markerCm: number): string | null {
  switch (h.kind) {
    case 'ok':
      return null;
    case 'small':
      return `Метка далеко или мелкая (${h.sidePx.toFixed(0)} px). Поднесите телефон ближе, чтобы метка занимала заметную часть экрана.`;
    case 'other-id':
      return `Видна другая метка (номер ${h.seenId}), а тест ждёт номер ${markerId}. Положите напечатанную метку номер ${markerId} или выберите номер ${h.seenId} в настройках.`;
    case 'none':
      return `Метка не видна уже ${h.seconds.toFixed(0)} с. Нужна напечатанная на бумаге метка номер ${markerId} (сторона чёрного квадрата ${markerCm} см), без бликов, с белой рамкой вокруг; с экрана ноутбука она часто не читается.`;
  }
}
