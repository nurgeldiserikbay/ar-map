/**
 * Browser IMU source for the tracker (page side, needs the DOM): Generic
 * Sensor API (Gyroscope + Accelerometer, sensor timestamps) where available,
 * otherwise `devicemotion`. Works without WebXR / ARCore — this is the path
 * for phones that are not on the ARCore list (Redmi Note 13 Pro 4G).
 *
 * Units and axes are converted to imu.ts conventions (rad/s, m/s², device
 * frame). Rates in browsers are capped (Chrome: ~60 Hz) and timestamps are
 * the browser's, not the sensor driver's: the tracker estimates the offset to
 * the camera itself. Nothing here leaves the page.
 */
import type { Vec3 } from './geometry.ts';
import type { ImuSample } from './imu.ts';

export type ImuApi = 'generic-sensor' | 'devicemotion' | 'none';

export interface ImuSourceInfo {
  api: ImuApi;
  requestedHz: number;
  /** Why the preferred API was not used / why there is no IMU. */
  notes: string[];
  /**
   * Sensor timestamps were not in the page clock (performance.now) and were moved by this many
   * ms; null = used as they are. Set after the first samples.
   */
  clockShiftMs?: number | null;
}

/**
 * Puts Generic Sensor timestamps into the page clock (performance.now), which the camera
 * frame times use. The spec says they already are, but on the 2026-12-20 phone runs (Chrome
 * 159, A51 and Redmi Note 13 Pro 4G) they were hours to days off (now − timestamp =
 * −2.4e7 and −3.5e8 ms), so the camera/IMU time sync never found an offset.
 * When the first sample is more than 1 s off, the shift is the smallest delivery lag
 * (now − timestamp) seen over the first `learnMs`, then kept fixed; otherwise timestamps
 * pass unchanged.
 */
export class SensorClock {
  private shift: number | null | undefined = undefined;
  private firstNow = 0;
  constructor(readonly learnMs = 2000) {}
  /** Shift applied (ms), null when none, undefined before the first sample. */
  get shiftMs(): number | null | undefined {
    return this.shift;
  }
  map(timestamp: number, nowMs: number): number {
    const lag = nowMs - timestamp;
    if (this.shift === undefined) {
      this.firstNow = nowMs;
      this.shift = Math.abs(lag) > 1000 ? lag : null;
    } else if (this.shift !== null && lag < this.shift && nowMs - this.firstNow <= this.learnMs) {
      this.shift = lag;
    }
    return this.shift === null ? timestamp : timestamp + this.shift;
  }
}

export interface ImuSource {
  info: ImuSourceInfo;
  stop(): void;
}

interface SensorLike extends EventTarget {
  x: number | null;
  y: number | null;
  z: number | null;
  timestamp: number | null;
  start(): void;
  stop(): void;
}
type SensorCtor = new (o: { frequency: number; referenceFrame?: 'device' | 'screen' }) => SensorLike;

async function permitted(name: string): Promise<boolean> {
  try {
    const p = await navigator.permissions.query({ name } as PermissionDescriptor);
    return p.state !== 'denied';
  } catch {
    return true; // permission name unknown to this browser: try anyway
  }
}

function startGeneric(hz: number, onSample: (s: ImuSample) => void, notes: string[]): Promise<ImuSource | null> {
  const G = (globalThis as unknown as { Gyroscope?: SensorCtor }).Gyroscope;
  const A = (globalThis as unknown as { Accelerometer?: SensorCtor }).Accelerometer;
  if (!G || !A) {
    notes.push('Generic Sensor API недоступен');
    return Promise.resolve(null);
  }
  return Promise.all([permitted('gyroscope'), permitted('accelerometer')]).then(([pg, pa]) => {
    if (!pg || !pa) {
      notes.push('нет разрешения на гироскоп/акселерометр');
      return null;
    }
    return new Promise<ImuSource | null>((resolve) => {
      let gyro: SensorLike;
      let acc: SensorLike;
      try {
        gyro = new G({ frequency: hz, referenceFrame: 'device' });
        acc = new A({ frequency: hz, referenceFrame: 'device' });
      } catch (e) {
        notes.push(`Generic Sensor: ${String(e)}`);
        resolve(null);
        return;
      }
      let lastAcc: Vec3 | null = null;
      const clock = new SensorClock();
      const info: ImuSourceInfo = { api: 'generic-sensor', requestedHz: hz, notes, clockShiftMs: null };
      let accMs = -Infinity;
      let sentMs = -Infinity;
      let ready = false;
      let stopped = false;
      // Allow staggered delivery, but never integrate an indefinitely frozen
      // accelerometer with fresh gyro data. Both use the sensor time origin.
      const maxSkewMs = Math.max(100, 2000 / Math.max(1, hz));
      const timer = setTimeout(() => fail('нет пары измерений за 1,5 с'), 1500);
      function stop() {
        if (stopped) return;
        stopped = true;
        clearTimeout(timer);
        gyro.removeEventListener('error', onError);
        acc.removeEventListener('error', onError);
        gyro.removeEventListener('reading', readGyro);
        acc.removeEventListener('reading', readAcc);
        for (const sensor of [gyro, acc]) {
          try { sensor.stop(); } catch { /* a sensor may have failed to start */ }
        }
      }
      function fail(reason: string) {
        if (stopped) return;
        notes.push(`Generic Sensor: ${reason}`);
        stop();
        if (!ready) resolve(null);
      }
      function onError(e: Event) {
        fail((e as Event & { error?: Error }).error?.message ?? 'ошибка');
      }
      function readAcc() {
        const { x, y, z, timestamp } = acc;
        if (timestamp === null || timestamp <= accMs || x === null || y === null || z === null) return;
        if (![timestamp, x, y, z].every(Number.isFinite)) return;
        accMs = timestamp;
        lastAcc = [x, y, z];
      }
      function readGyro() {
        const { x, y, z, timestamp } = gyro;
        if (!lastAcc || timestamp === null || timestamp <= sentMs || x === null || y === null || z === null) return;
        if (![timestamp, x, y, z].every(Number.isFinite) || Math.abs(timestamp - accMs) > maxSkewMs) return;
        if (!ready) {
          ready = true;
          clearTimeout(timer);
          resolve({ info, stop });
        }
        sentMs = timestamp;
        const tMs = clock.map(timestamp, performance.now());
        info.clockShiftMs = clock.shiftMs ?? null;
        onSample({ tMs, gyro: [x, y, z], accel: lastAcc });
      }
      gyro.addEventListener('error', onError);
      acc.addEventListener('error', onError);
      gyro.addEventListener('reading', readGyro);
      acc.addEventListener('reading', readAcc);
      try {
        acc.start();
        if (!stopped) gyro.start();
      } catch (e) { fail(String(e)); }
    });
  });
}

async function startDeviceMotion(onSample: (s: ImuSample) => void, notes: string[], hz: number): Promise<ImuSource | null> {
  if (typeof DeviceMotionEvent === 'undefined') {
    notes.push('DeviceMotionEvent недоступен');
    return null;
  }
  const DM = DeviceMotionEvent as unknown as { requestPermission?: () => Promise<string> };
  if (DM.requestPermission && (await DM.requestPermission().catch(() => 'denied')) !== 'granted') {
    notes.push('devicemotion: нет разрешения');
    return null;
  }
  const d2r = Math.PI / 180;
  const h = (e: DeviceMotionEvent) => {
    const a = e.accelerationIncludingGravity;
    const r = e.rotationRate;
    if (!a || !r || a.x === null || a.y === null || a.z === null || r.alpha === null || r.beta === null || r.gamma === null) return;
    // rotationRate: alpha about z, beta about x, gamma about y, deg/s.
    onSample({ tMs: e.timeStamp, gyro: [r.beta * d2r, r.gamma * d2r, r.alpha * d2r], accel: [a.x, a.y, a.z] });
  };
  window.addEventListener('devicemotion', h);
  return { info: { api: 'devicemotion', requestedHz: hz, notes }, stop: () => window.removeEventListener('devicemotion', h) };
}

/** Start the best available IMU source; `none` when the phone/browser has none or permission is refused. */
export async function startImu(onSample: (s: ImuSample) => void, hz = 60): Promise<ImuSource> {
  const notes: string[] = [];
  const g = await startGeneric(hz, onSample, notes);
  if (g) return g;
  const d = await startDeviceMotion(onSample, notes, hz);
  if (d) return d;
  return { info: { api: 'none', requestedHz: hz, notes }, stop: () => {} };
}

/** Rate tracker for the UI. */
export class RateMeter {
  private times: number[] = [];
  add(t: number): void {
    this.times.push(t);
    if (this.times.length > 240) this.times.shift();
  }
  get hz(): number {
    const n = this.times.length;
    return n < 2 ? 0 : ((n - 1) * 1000) / (this.times[n - 1]! - this.times[0]!);
  }
}
