/**
 * Adaptive performance for weak phones: device profiles (starting settings)
 * and a controller that trades tracking effort for frame rate at run time.
 *
 * Profiles are STARTING POINTS chosen from the CPU class of each phone, not
 * measurements: Galaxy A51 (Exynos 9611, 4× Cortex-A73 2.3 GHz) and Redmi
 * Note 13 Pro 4G (Helio G99, 2× Cortex-A76 2.2 GHz, no ARCore). They must be
 * replaced by the numbers from the test page runs.
 *
 * Controller: exponential average of the worker time per frame against a
 * budget (share of the camera frame interval). Over budget for `upMs` → one
 * level cheaper; well under budget for `downMs` → one level richer. Levels
 * only change knobs that are safe mid-session (no resolution change: that
 * would invalidate tracks and intrinsics).
 */
import type { TrackerConfig } from './tracker.ts';

export interface PerfLevel {
  maxTracks: number;
  /** Marker detector every N frames while tracking. */
  detectEvery: number;
  loopEvery: number;
  relocEvery: number;
  loopClosure: boolean;
}

/** Level 0 = richest. */
export const PERF_LEVELS: readonly PerfLevel[] = [
  { maxTracks: 160, detectEvery: 2, loopEvery: 4, relocEvery: 2, loopClosure: true },
  { maxTracks: 130, detectEvery: 3, loopEvery: 6, relocEvery: 2, loopClosure: true },
  { maxTracks: 100, detectEvery: 4, loopEvery: 10, relocEvery: 3, loopClosure: true },
  { maxTracks: 75, detectEvery: 6, loopEvery: 20, relocEvery: 4, loopClosure: false },
];

export interface DeviceProfile {
  id: string;
  label: string;
  /** Processing width, px (height follows the camera aspect). */
  width: number;
  startLevel: number;
  /** Frame rate to hold; the budget is a share of its interval. */
  targetFps: number;
  imuHz: number;
  note: string;
}

export const DEVICE_PROFILES: readonly DeviceProfile[] = [
  {
    id: 'galaxy-a51',
    label: 'Samsung Galaxy A51',
    width: 320,
    startLevel: 1,
    targetFps: 20,
    imuHz: 60,
    note: 'Exynos 9611; в списке ARCore, но трекинг здесь без ARCore. Гипотеза: 320 px, уровень 1.',
  },
  {
    id: 'redmi-note-13-pro-4g',
    label: 'Xiaomi Redmi Note 13 Pro 4G',
    width: 320,
    startLevel: 1,
    targetFps: 20,
    imuHz: 60,
    note: 'Helio G99; нет ARCore (только Note 13 Pro+). Гипотеза: 320 px, уровень 1.',
  },
  { id: 'default', label: 'Другое устройство', width: 320, startLevel: 0, targetFps: 20, imuHz: 60, note: 'Начальные настройки; контроллер подстроит.' },
  { id: 'desktop', label: 'Компьютер (отладка)', width: 480, startLevel: 0, targetFps: 30, imuHz: 60, note: 'Без IMU.' },
];

export function profileById(id: string): DeviceProfile {
  return DEVICE_PROFILES.find((p) => p.id === id) ?? DEVICE_PROFILES.find((p) => p.id === 'default')!;
}

/** Tracker settings of a level (the detector cadence is applied by the caller). */
export function trackerKnobs(l: PerfLevel): Partial<TrackerConfig> {
  return { maxTracks: l.maxTracks, loopEvery: l.loopEvery, relocEvery: l.relocEvery, loopClosure: l.loopClosure };
}

export interface AdaptiveOptions {
  /** Share of the frame interval the worker may use (rest: capture, transfer, drawing). */
  budgetShare: number;
  upMs: number;
  downMs: number;
  /** "Well under budget" threshold, share of the budget. */
  downShare: number;
  alpha: number;
}

export class AdaptiveController {
  private ema: number | null = null;
  private overSince: number | null = null;
  private underSince: number | null = null;
  level: number;
  changes = 0;
  readonly opts: AdaptiveOptions;

  constructor(
    readonly targetFps: number,
    startLevel = 0,
    o: Partial<AdaptiveOptions> = {},
  ) {
    this.level = Math.max(0, Math.min(PERF_LEVELS.length - 1, startLevel));
    this.opts = { budgetShare: 0.75, upMs: 1000, downMs: 4000, downShare: 0.55, alpha: 0.15, ...o };
  }

  get budgetMs(): number {
    return (1000 / this.targetFps) * this.opts.budgetShare;
  }

  get current(): PerfLevel {
    return PERF_LEVELS[this.level]!;
  }

  get averageMs(): number | null {
    return this.ema;
  }

  /** One processed frame: its worker time and the frame's time (ms). Returns true when the level changed. */
  update(frameMs: number, tMs: number): boolean {
    const o = this.opts;
    this.ema = this.ema === null ? frameMs : this.ema + o.alpha * (frameMs - this.ema);
    const b = this.budgetMs;
    if (this.ema > b) {
      this.underSince = null;
      this.overSince ??= tMs;
      if (tMs - this.overSince >= o.upMs && this.level < PERF_LEVELS.length - 1) {
        this.level++;
        this.changes++;
        this.overSince = null;
        return true;
      }
    } else if (this.ema < b * o.downShare) {
      this.overSince = null;
      this.underSince ??= tMs;
      if (tMs - this.underSince >= o.downMs && this.level > 0) {
        this.level--;
        this.changes++;
        this.underSince = null;
        return true;
      }
    } else {
      this.overSince = null;
      this.underSince = null;
    }
    return false;
  }
}
