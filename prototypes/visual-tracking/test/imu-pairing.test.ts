import { afterEach, describe, expect, it, vi } from 'vitest';
import { startImu } from '../src/sensors.ts';

class Sensor extends EventTarget {
  x = 1;
  y = 2;
  z = 3;
  timestamp: number | null = null;
  stops = 0;
  start() {}
  stop() { this.stops++; }
  read(t: number) {
    this.timestamp = t;
    this.dispatchEvent(new Event('reading'));
  }
}

function fixture() {
  const acc = new Sensor();
  const gyro = new Sensor();
  vi.stubGlobal('Accelerometer', class { constructor() { return acc; } });
  vi.stubGlobal('Gyroscope', class { constructor() { return gyro; } });
  vi.stubGlobal('DeviceMotionEvent', class {});
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('navigator', { permissions: { query: async () => ({ state: 'granted' }) } });
  return { acc, gyro };
}

describe('Generic Sensor IMU pairs', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('falls back if only the gyroscope starts delivering', async () => {
    vi.useFakeTimers();
    const { gyro, acc } = fixture();
    gyro.start = () => gyro.read(10);
    const samples: number[] = [];
    const pending = startImu(s => samples.push(s.tMs));
    await vi.advanceTimersByTimeAsync(1501);
    const source = await pending;
    expect(source.info.api).toBe('devicemotion');
    acc.read(1502);
    gyro.read(1503);
    expect(samples).toEqual([]);
    expect([gyro.stops, acc.stops]).toEqual([1, 1]);
    source.stop();
  });

  it('keeps only finite, ordered gyro readings paired with recent acceleration', async () => {
    // Page clock near the sensor timestamps: SensorClock takes them as they are (over 1 s apart it would shift them).
    vi.spyOn(performance, 'now').mockReturnValue(20);
    const { gyro, acc } = fixture();
    const samples: number[] = [];
    gyro.start = () => {
      gyro.read(1);
      acc.read(10);
      gyro.read(12);
    };
    const source = await startImu(s => samples.push(s.tMs));
    expect(source.info.api).toBe('generic-sensor');
    gyro.read(12);
    gyro.read(11);
    gyro.read(NaN);
    gyro.read(500);
    acc.x = NaN;
    acc.read(501);
    gyro.read(502);
    acc.x = 1;
    acc.read(505);
    acc.read(13);
    gyro.read(506);
    source.stop();
    source.stop();
    gyro.read(507);
    expect(samples).toEqual([12, 506]);
    expect([gyro.stops, acc.stops]).toEqual([1, 1]);
  });

  it('cleans up both sensors when the second start throws', async () => {
    const { gyro, acc } = fixture();
    gyro.start = () => { throw new Error('unavailable'); };
    const source = await startImu(() => {});
    expect(source.info.api).toBe('devicemotion');
    expect([gyro.stops, acc.stops]).toEqual([1, 1]);
    source.stop();
  });
});
