/**
 * Web Studio upload against the Unity golden upload (sdk/vectors/studio-upload-v0.bin, written by the C# SDK) and
 * the server's own decoder, plus the offline outbox and HTTP status handling.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
// @ts-expect-error plain .mjs from the server tree, no types
import { decodeStudioUpload } from '../../../server/studio/upload.mjs';
import {
  frameStudioUpload, MemoryStudioOutboxStore, newStudioCaptureId, sha256Hex, StudioError, StudioOutbox, studioManifest, submitStudioCapture,
  type StudioCaptureInfo,
} from '../src/index.ts';

const golden = new Uint8Array(readFileSync(new URL('../../vectors/studio-upload-v0.bin', import.meta.url)));
const goldenMap = golden.subarray(4 + new DataView(golden.buffer, golden.byteOffset).getUint32(0, false));

const info = (over: Partial<StudioCaptureInfo> = {}): StudioCaptureInfo => ({
  captureId: 'cap-golden', taskId: 'task-1', spaceId: 'space-1', mapId: 'room-1', frameId: 'frame-1', baseRevision: 'rev-7', generation: 3,
  platform: 'unity-android', provider: 'arcore', buildId: 'phone-test-387e4631', durationMs: 95000,
  frames: 2400, trackingFrames: 2210, coverage: 0.625, positionSigmaM: 0.04, calibrated: true, ...over,
});

describe('studio upload (web)', () => {
  it('writes the same bytes as the Unity SDK, and the server decodes them', async () => {
    const body = frameStudioUpload(await studioManifest(info(), goldenMap), goldenMap);
    expect(Buffer.from(body).equals(Buffer.from(golden))).toBe(true);
    const { manifest } = decodeStudioUpload(Buffer.from(body));
    expect(manifest.captureId).toBe('cap-golden');
    expect(await sha256Hex(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('a web capture (wasm-vo, unknown coverage) is accepted by the server decoder', async () => {
    const c = info({ captureId: newStudioCaptureId(), platform: 'web', provider: 'wasm-vo', coverage: null, positionSigmaM: null, calibrated: false });
    const { manifest } = decodeStudioUpload(Buffer.from(frameStudioUpload(await studioManifest(c, goldenMap), goldenMap)));
    expect(manifest.quality.coverage).toBeNull();
    expect(manifest.captureId).toMatch(/^cap-[0-9a-f]{32}$/);
  });

  it('refuses bad captures before they are queued', async () => {
    const cases: Partial<StudioCaptureInfo>[] = [
      { captureId: 'a b' }, { generation: -1 }, { generation: 2 ** 53 }, { provider: 'arkit' }, { durationMs: 0 }, { frames: 0 },
      { trackingFrames: 2401 }, { coverage: 1.5 }, { coverage: Number.NaN }, { positionSigmaM: -1 }, { positionSigmaM: null }, // calibrated needs sigma
      { spaceId: 'space-2' }, { baseRevision: null }, { frameId: 'frame-2' },
    ];
    for (const c of cases) await expect(studioManifest(info(c), goldenMap), JSON.stringify(c)).rejects.toBeInstanceOf(StudioError);
    const synthetic = new TextEncoder().encode(new TextDecoder().decode(goldenMap).replace('"producer":"device"', '"producer":"synthetic"'));
    await expect(studioManifest(info(), synthetic)).rejects.toThrow(/producer/);
    await expect(studioManifest(info(), new Uint8Array([0xff]))).rejects.toThrow(/UTF-8/);
    expect(() => frameStudioUpload(new Uint8Array(0), goldenMap)).toThrow(StudioError);
  });

  it('outbox resends the same bytes until the server takes them, and stops on final answers', async () => {
    const box = new StudioOutbox(new MemoryStudioOutboxStore());
    await box.add(info({ captureId: 'cap-a' }), goldenMap);
    await expect(box.add(info({ captureId: 'cap-a' }), goldenMap)).rejects.toBeInstanceOf(StudioError);
    const bodies: Uint8Array[] = [];
    const answers = [new StudioError('network', true), new StudioError('unauthorized', true), new StudioError('not-found', true)];
    const send = async (s: string, m: string, t: string, body: Uint8Array) => {
      expect([s, m, t]).toEqual(['space-1', 'room-1', 'task-1']);
      bodies.push(body);
      const a = answers.shift();
      if (a) throw a;
      return { candidateId: 'cand-9', replayed: false };
    };
    for (let i = 0; i < 3; i++) expect(await box.submitPending(send)).toBe(0);
    expect(await box.submitPending(send)).toBe(1);
    const [it] = await box.items();
    expect([it!.state, it!.attempts, it!.candidateId, it!.lastError]).toEqual(['submitted', 4, 'cand-9', null]);
    expect(bodies).toHaveLength(4);
    for (const b of bodies) expect(Buffer.from(b).equals(Buffer.from(bodies[0]!))).toBe(true);
    expect(await box.submitPending(send)).toBe(0);

    await box.add(info({ captureId: 'cap-b' }), goldenMap);
    const conflict = async () => { throw new StudioError('conflict', false); };
    expect((await box.submit('cap-b', conflict)).state).toBe('rejected');
    expect((await box.submit('cap-b', conflict)).attempts).toBe(1);
  });

  it('posts octet-stream with a bearer per request and maps statuses', async () => {
    const token = 'tok_0123456789abcdefghijklmnopqrstuvwxyzABCDEF';
    let seen: { url: string; init: RequestInit } | undefined;
    let status = 202;
    let reply = '{"candidateId":"cand-1","replayed":false,"state":"quarantined-at-submission","qualityVerified":false}';
    const fetchFake = (async (url: string, init: RequestInit) => { seen = { url, init }; return new Response(reply, { status }); }) as unknown as typeof fetch;
    const o = { baseUrl: 'https://maps.example.test/', getToken: async () => token, fetch: fetchFake };
    expect(await submitStudioCapture(o, 'space-1', 'room-1', 'task-1', golden)).toEqual({ candidateId: 'cand-1', replayed: false });
    expect(seen!.url).toBe('https://maps.example.test/v1/spaces/space-1/maps/room-1/studio/tasks/task-1/capture');
    expect(seen!.init.method).toBe('POST');
    expect((seen!.init.headers as Record<string, string>)['content-type']).toBe('application/octet-stream');
    expect((seen!.init.headers as Record<string, string>).authorization).toBe('Bearer ' + token);
    expect(seen!.init.redirect).toBe('manual');
    for (const [st, code, retry] of [[401, 'unauthorized', true], [403, 'forbidden', false], [404, 'not-found', true], [409, 'conflict', false],
      [413, 'invalid', false], [422, 'invalid', false], [429, 'rate-limited', true], [503, 'network', true]] as const) {
      status = st;
      const e = await submitStudioCapture(o, 'space-1', 'room-1', 'task-1', golden).catch((x) => x);
      expect([e.code, e.retryable], String(st)).toEqual([code, retry]);
    }
    status = 200; reply = '{"candidateId":"bad id","replayed":true}';
    expect((await submitStudioCapture(o, 'space-1', 'room-1', 'task-1', golden).catch((x) => x)).code).toBe('bad-response');
    await expect(submitStudioCapture({ ...o, baseUrl: 'http://maps.example.test/' }, 'space-1', 'room-1', 'task-1', golden)).rejects.toThrow(/baseUrl/);
    await expect(submitStudioCapture({ ...o, getToken: async () => 'short' }, 'space-1', 'room-1', 'task-1', golden)).rejects.toMatchObject({ code: 'unauthorized' });
  });
});
