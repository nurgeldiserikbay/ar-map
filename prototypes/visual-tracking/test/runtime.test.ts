import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startVoTracking } from '../src/runtime.ts';
import { startImu } from '../src/sensors.ts';
import type { FromWorker, ToWorker } from '../src/protocol.ts';

vi.mock('../src/sensors.ts', () => ({ startImu: vi.fn() }));

class FakeWorker {
  onmessage: ((ev: MessageEvent<FromWorker>) => void) | null = null;
  onerror: ((ev: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  postMessage = vi.fn((_msg: ToWorker, _transfer?: Transferable[]) => {});
  terminate = vi.fn();
  reply(data: FromWorker) {
    this.onmessage?.({ data } as MessageEvent<FromWorker>);
  }
}

function fixture() {
  const stopTrack = vi.fn();
  const stopImu = vi.fn();
  const stream = {
    getTracks: () => [{ stop: stopTrack }],
    getVideoTracks: () => [{ getSettings: () => ({ frameRate: 30 }) }],
  } as unknown as MediaStream;
  const video = {
    srcObject: null as MediaStream | null,
    muted: false, playsInline: false, videoWidth: 640, videoHeight: 480,
    play: vi.fn(async () => {}),
    requestVideoFrameCallback: vi.fn((_cb: VideoFrameRequestCallback) => 42),
    cancelVideoFrameCallback: vi.fn(),
  };
  const worker = new FakeWorker();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn(async () => stream) } });
  vi.stubGlobal('screen', { orientation: { angle: 0 } });
  vi.stubGlobal('OffscreenCanvas', class { getContext() { return {}; } });
  vi.mocked(startImu).mockResolvedValue({ info: { api: 'devicemotion', requestedHz: 60, notes: [] }, stop: stopImu });
  const options = {
    video: video as unknown as HTMLVideoElement,
    marker: { id: 0, sizeM: 0.15 },
    createWorker: () => worker as unknown as Worker,
  };
  return { worker, video, stream, stopTrack, stopImu, options };
}

describe('VO runtime lifecycle and correlated queries', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  async function captureFixture(supported = true) {
    const f = fixture();
    const grab = vi.fn(async () => ({ close: vi.fn() }));
    vi.stubGlobal('createImageBitmap', grab);
    const drawImage = vi.fn();
    vi.stubGlobal('OffscreenCanvas', class {
      getContext() { return { drawImage, getImageData: () => ({ data: new Uint8ClampedArray(16) }) }; }
    });
    const tracking = await startVoTracking(f.options);
    const tick = () => f.video.requestVideoFrameCallback.mock.calls.at(-1)![0](performance.now(), {} as VideoFrameCallbackMetadata);
    tick();
    expect(drawImage).toHaveBeenCalledTimes(1);
    f.worker.reply({ type: 'frame', workerMs: 10, out: {}, ba: {}, vision: {}, bitmapSupported: supported,
      buffer: new ArrayBuffer(16) } as FromWorker);
    return { ...f, tick, tracking, grab, drawImage };
  }

  it('keeps RGBA for legacy workers and only transfers one bitmap at a time for capable workers', async () => {
    const legacy = await captureFixture(false);
    legacy.tick();
    expect(legacy.grab).not.toHaveBeenCalled();
    expect(legacy.drawImage).toHaveBeenCalledTimes(2);
    legacy.tracking.stop();
    const f = await captureFixture();
    f.tick();
    f.tick();
    await Promise.resolve();
    expect(f.grab).toHaveBeenCalledTimes(1);
    expect(f.tracking.stats().dropped).toBe(1);
    const [msg, transfer] = f.worker.postMessage.mock.calls.at(-1)!;
    if (msg.type !== 'frame') throw new Error('expected frame');
    expect(msg.bitmap).toBeDefined();
    expect(transfer).toEqual([msg.buffer, msg.bitmap]);
    expect(f.drawImage).toHaveBeenCalledTimes(1);
    f.worker.reply({ type: 'error', seq: msg.seq, message: 'bitmap read failed: context' });
    f.tick();
    expect(f.drawImage).toHaveBeenCalledTimes(2);
    f.tracking.stop();
  });

  it('sends a second frame once the times are measured, in capture order', async () => {
    vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
    const f = await captureFixture();
    const reply = () => f.worker.reply({ type: 'frame', workerMs: 40, out: {}, ba: {}, vision: {}, bitmapSupported: true, buffer: new ArrayBuffer(16) } as FromWorker);
    const sent = () => f.worker.postMessage.mock.calls.map(([m]) => m).filter((m) => m.type === 'frame');
    const settle = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };
    // A camera frame every 33 ms, 40 ms of work each: the second one offered during the work is dropped at first.
    for (let i = 0; i < 12; i++) {
      f.tick();
      await settle();
      vi.advanceTimersByTime(33);
      if (i < 6) f.tick();
      await settle();
      vi.advanceTimersByTime(7);
      reply();
      vi.advanceTimersByTime(26);
    }
    const before = sent().length;
    let late!: (b: { close: () => void }) => void;
    const overtaken = { close: vi.fn() };
    f.grab.mockImplementationOnce(() => new Promise((r) => { late = r; }) as never);
    f.tick();
    vi.advanceTimersByTime(33);
    f.tick();
    await settle();
    // Both were captured; the second bitmap came first, so the first is dropped.
    expect(sent().length).toBe(before + 1);
    late(overtaken);
    await settle();
    expect(overtaken.close).toHaveBeenCalledTimes(1);
    expect(sent().length).toBe(before + 1);
    vi.advanceTimersByTime(33);
    f.tick();
    await settle();
    expect(sent().length).toBe(before + 2);
    // Two are in flight now: no third one.
    vi.advanceTimersByTime(33);
    f.tick();
    await settle();
    expect(sent().length).toBe(before + 2);
    const ts = sent().map((m) => m.tMs);
    expect([...ts].sort((a, b) => a - b)).toEqual(ts);
    f.tracking.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('falls back after a rejected bitmap and releases the busy slot', async () => {
    const f = await captureFixture();
    f.grab.mockRejectedValueOnce(new Error('unsupported'));
    f.tick();
    await Promise.resolve();
    f.tick();
    expect(f.drawImage).toHaveBeenCalledTimes(2);
    expect(f.tracking.stats().errors).toBe(1);
    f.tracking.stop();
  });

  it.each(['stop', 'reset', 'timeout'] as const)('closes a late bitmap after %s without posting it', async (action) => {
    vi.useFakeTimers();
    const f = await captureFixture();
    const bitmap = { close: vi.fn() };
    f.grab.mockResolvedValueOnce(bitmap);
    f.tick();
    if (action === 'timeout') vi.advanceTimersByTime(1001);
    else f.tracking[action]();
    await Promise.resolve();
    expect(bitmap.close).toHaveBeenCalledTimes(1);
    expect(f.worker.postMessage.mock.calls.filter(([m]) => m.type === 'frame')).toHaveLength(1);
    if (action === 'timeout') {
      f.tick();
      expect(f.drawImage).toHaveBeenCalledTimes(2);
    }
    f.tracking.stop();
  });

  it('cleans up the camera and IMU if play is rejected', async () => {
    const f = fixture();
    f.video.play.mockRejectedValueOnce(new Error('play failed'));
    await expect(startVoTracking(f.options)).rejects.toThrow('play failed');
    expect(f.stopTrack).toHaveBeenCalledTimes(1);
    expect(f.stopImu).toHaveBeenCalledTimes(1);
    expect(f.video.srcObject).toBeNull();
  });

  it('does not stop the caller-owned stream when worker creation fails', async () => {
    const f = fixture();
    await expect(startVoTracking({ ...f.options, stream: f.stream, createWorker: () => { throw new Error('worker failed'); } })).rejects.toThrow('worker failed');
    expect(f.stopTrack).not.toHaveBeenCalled();
    expect(f.stopImu).toHaveBeenCalledTimes(1);
    expect(f.video.srcObject).toBe(f.stream);
  });

  it('terminates an already-created worker when startup fails', async () => {
    const f = fixture();
    f.worker.postMessage.mockImplementationOnce(() => { throw new Error('start message failed'); });
    await expect(startVoTracking(f.options)).rejects.toThrow('start message failed');
    expect(f.worker.terminate).toHaveBeenCalledTimes(1);
    expect(f.stopTrack).toHaveBeenCalledTimes(1);
    expect(f.stopImu).toHaveBeenCalledTimes(1);
  });

  it('correlates query errors without interfering with another query', async () => {
    const f = fixture();
    const tracking = await startVoTracking(f.options);
    const error = vi.fn();
    tracking.onError(error);
    const g = tracking.roomGeometry();
    const c = tracking.scanCoverage();
    f.worker.reply({ type: 'geometry', id: 1, geometry: null, ms: 0, error: 'room geometry computation failed' });
    f.worker.reply({ type: 'coverage', id: 2, coverage: null, hint: null });
    await expect(g).resolves.toBeNull();
    await expect(c).resolves.toEqual({ coverage: null, hint: null });
    expect(error).toHaveBeenCalledExactlyOnceWith('room geometry computation failed');
    tracking.stop();
  });

  it('times out, ignores late replies, and permits a new query', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const tracking = await startVoTracking(f.options);
    const error = vi.fn();
    tracking.onError(error);
    const g = tracking.roomGeometry();
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(g).resolves.toBeNull();
    expect(error).toHaveBeenCalledExactlyOnceWith('worker request timed out');
    f.worker.reply({ type: 'geometry', id: 1, geometry: null, ms: 0, error: 'late' });
    expect(error).toHaveBeenCalledTimes(1);
    const c = tracking.scanCoverage();
    f.worker.reply({ type: 'coverage', id: 2, coverage: null, hint: null });
    await expect(c).resolves.toEqual({ coverage: null, hint: null });
    tracking.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('settles pending calls on fatal errors and releases resources once', async () => {
    const f = fixture();
    const tracking = await startVoTracking(f.options);
    const error = vi.fn();
    tracking.onError(error);
    const g = tracking.roomGeometry();
    const c = tracking.scanCoverage();
    f.worker.onerror?.({ message: 'worker crashed' } as ErrorEvent);
    await expect(g).resolves.toBeNull();
    await expect(c).resolves.toBeNull();
    await expect(tracking.roomGeometry()).resolves.toBeNull();
    await expect(tracking.scanCoverage()).resolves.toBeNull();
    expect(error).toHaveBeenCalledExactlyOnceWith('worker crashed');
    tracking.stop();
    expect(f.worker.terminate).toHaveBeenCalledTimes(1);
    expect(f.stopTrack).toHaveBeenCalledTimes(1);
    expect(f.stopImu).toHaveBeenCalledTimes(1);
    expect(f.video.cancelVideoFrameCallback).toHaveBeenCalledWith(42);
    expect(f.video.srcObject).toBeNull();
  });

  it('settles synchronous send failures and cancels outstanding queries on reset', async () => {
    const f = fixture();
    const tracking = await startVoTracking(f.options);
    const error = vi.fn();
    tracking.onError(error);
    f.worker.postMessage.mockImplementationOnce(() => { throw new Error('post failed'); });
    await expect(tracking.roomGeometry()).resolves.toBeNull();
    expect(error).toHaveBeenCalledExactlyOnceWith('worker request could not be sent');
    const c = tracking.scanCoverage();
    tracking.reset();
    await expect(c).resolves.toBeNull();
    f.worker.reply({ type: 'coverage', id: 2, coverage: null, hint: null, error: 'late' });
    expect(error).toHaveBeenCalledTimes(1);
    tracking.stop();
  });
});
