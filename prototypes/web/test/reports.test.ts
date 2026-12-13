// node --experimental-strip-types --test prototypes/web/test/reports.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet, onRequestPost } from '../functions/api/reports.ts';

const store = new Map<string, { value: string; metadata: Record<string, unknown> }>();
const env = {
  UPLOAD_KEY: 'k'.repeat(32),
  REPORTS: { put: async (key: string, value: string, o: { metadata: Record<string, unknown> }) => void store.set(key, { value, metadata: o.metadata }) },
};
const req = (body: unknown, key = env.UPLOAD_KEY, method = 'POST') =>
  new Request('https://x/api/reports', { method, headers: { 'x-upload-key': key, 'content-type': 'application/json' }, ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) });
const report = { format: 'ar-map/tracking-lab-report', synthetic: false, profile: 'galaxy-a51', test: 'room', variant: 'after', summary: {} };

test('checks the key', async () => {
  assert.equal((await onRequestGet({ request: req(null, env.UPLOAD_KEY, 'GET'), env })).status, 200);
  assert.equal((await onRequestGet({ request: req(null, 'x'.repeat(32), 'GET'), env })).status, 401);
  assert.equal((await onRequestPost({ request: req(report, 'short'), env })).status, 401);
  assert.equal((await onRequestGet({ request: req(null, '', 'GET'), env: { ...env, UPLOAD_KEY: '' } })).status, 401);
});

test('stores a device report with its profile and test', async () => {
  const r = await onRequestPost({ request: req(report), env });
  assert.equal(r.status, 201);
  const { id } = (await r.json()) as { id: string };
  assert.match(id, /galaxy-a51-room-/);
  const saved = store.get(`lab/${id}`)!;
  assert.deepEqual(JSON.parse(saved.value), report);
  assert.equal(saved.metadata.test, 'room');
});

test('refuses what is not a device report', async () => {
  assert.equal((await onRequestPost({ request: req('{bad'), env })).status, 400);
  assert.equal((await onRequestPost({ request: req({ ...report, synthetic: true }), env })).status, 400);
  assert.equal((await onRequestPost({ request: req({ format: 'other' }), env })).status, 400);
  assert.equal((await onRequestPost({ request: req({ ...report, pad: 'x'.repeat(2 * 1024 * 1024) }), env })).status, 413);
});
