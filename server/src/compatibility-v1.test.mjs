// Fixed legacy game wire requests as of 2026-12-18; do not generate them from the
// server's current schema/types. Real listeners, injected test-only repositories.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createIdentityServer } from './identity-http.mjs';
import { createMapServer } from './http.mjs';

async function listen(t, server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => {
    server.closeAllConnections();
    server.close(resolve);
  }));
  return 'http://127.0.0.1:' + server.address().port;
}

const token = 'x'.repeat(43);
const authorization = 'Bearer ' + token;
const jsonHeaders = { authorization, 'content-type': 'application/json' };
const draft = {
  schema: 1, spaceId: 's', mapId: 'm', baseRevision: null, frameId: 'f',
  convention: 'RH_Y_UP', producer: 'device', descriptorAlgorithm: null,
  landmarks: [{ id: 'p', position: [1, 2, 3], descriptor: null, observations: 1 }],
};
const bytes = Buffer.from(JSON.stringify(draft));
const sha = createHash('sha256').update(bytes).digest('hex');

test('legacy v1 backend receives exact identity exchange response', async t => {
  const response = { sessionId: 'session', token, expiresAt: '2027-01-01T00:00:00Z' };
  const origin = await listen(t, createIdentityServer({
    exchange: async assertion => {
      assert.equal(assertion, 'legacy-signed-assertion');
      return response;
    },
  }));
  const r = await fetch(origin + '/v1/session/exchange', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: '{"assertion":"legacy-signed-assertion"}',
  });
  assert.equal(r.status, 201);
  assert.match(r.headers.get('content-type'), /^application\/json/);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await r.json(), {
    sessionId: 'session', token, expiresAt: '2027-01-01T00:00:00Z',
  });
});

test('legacy v1 game reads the exact map bytes and anchor v2 shape', async t => {
  const server = createMapServer({ db: { query: async (sql, args) => {
    if (sql.includes('read_published_map')) {
      return { rows: [{ revision_id: 'r1', generation: '1', digest: sha, body: bytes }] };
    }
    if (sql.includes('create_anchor')) {
      assert.deepEqual(args.slice(1, 9), ['s', 'm', 'f', 'r1', 1, [1, 2, 3], [0, 0, 0, 1], 'legacy']);
      return { rows: [{ anchor_id: 'a1', replayed: false }] };
    }
    if (sql.includes('read_anchors')) {
      return { rows: [{ anchor_id: 'a1', frame_id: 'f', created_revision: 'r1',
        head_revision: 'r1', generation: '1', anchor_version: '9007199254740993',
        pose_t: [1, 2, 3], pose_q: [0, 0, 0, 1] }] };
    }
    assert.fail('Unexpected query: ' + sql);
  } } });
  const origin = await listen(t, server);
  const map = origin + '/v1/spaces/s/maps/m';
  const head = await fetch(map + '/head', { headers: { authorization } });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('cache-control'), 'no-store');
  assert.equal(head.headers.get('x-map-revision'), 'r1');
  assert.equal(head.headers.get('x-map-generation'), '1');
  assert.equal(head.headers.get('x-map-sha256'), sha);
  assert.deepEqual(Buffer.from(await head.arrayBuffer()), bytes);
  const created = await fetch(map + '/anchors', {
    method: 'POST', headers: { ...jsonHeaders, 'idempotency-key': 'legacy' },
    body: '{"schema":2,"convention":"RH_Y_UP","frameId":"f","mapRevision":"r1","generation":1,"t":[1,2,3],"q":[0,0,0,1]}',
  });
  assert.equal(created.status, 201);
  assert.deepEqual(await created.json(), { anchorId: 'a1', replayed: false });
  const read = await fetch(map + '/anchors/a1', { headers: { authorization } });
  assert.equal(read.status, 200);
  assert.deepEqual(await read.json(), {
    schema: 2, convention: 'RH_Y_UP', anchorId: 'a1', spaceId: 's', mapId: 'm',
    frameId: 'f', createdRevision: 'r1', mapRevision: 'r1', generation: '1',
    anchorVersion: '9007199254740993', t: [1, 2, 3], q: [0, 0, 0, 1], covariance6: null,
  });
  const denied = await fetch(map + '/head');
  assert.equal(denied.status, 401);
  await denied.arrayBuffer();
});
