/**
 * The real map server (server/src/http.mjs, ChatGPT) over a real Postgres with
 * the server/db migrations applied (CI applies them; see
 * .github/workflows/cross-module.yml). Queries run as the restricted role
 * ar_map_api, sessions are issued as ar_map_identity: the same privilege split
 * as in production. The identity provider itself does not exist yet, so the
 * test seeds a project and its actors as the operator would.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { createMapServer } from '../../server/src/http.mjs';

export const hasDb = !!process.env.PGHOST;

export interface Actor {
  token: string;
}

export interface Backend {
  baseUrl: string;
  owner: Actor;
  /** Contributor: submits drafts (the server requires reviewer ≠ submitter). */
  mapper: Actor;
  reader: Actor;
  /** Same project, not a member of the space. */
  stranger: Actor;
  close(): Promise<void>;
}

const newToken = () => randomBytes(32).toString('base64url'); // 43 chars, [A-Za-z0-9_-]
const digest = (t: string) => createHash('sha256').update(t).digest('hex');

export async function startBackend(): Promise<Backend> {
  const operator = new pg.Pool({ max: 2 });
  const api = new pg.Pool({ max: 8, options: '-c role=ar_map_api' });
  const project = `it-${randomUUID()}`;
  const actors = { owner: newToken(), mapper: newToken(), reader: newToken(), stranger: newToken() };
  await operator.query('INSERT INTO ar_map.projects(id) VALUES($1)', [project]);
  for (const name of Object.keys(actors)) {
    await operator.query('INSERT INTO ar_map.project_actors(project_id,actor_id,child_mode,adult_write_consent) VALUES($1,$2,false,$3)', [project, name, name !== 'reader']);
  }
  const c = await operator.connect();
  try {
    await c.query('SET ROLE ar_map_identity');
    for (const [name, token] of Object.entries(actors)) {
      await c.query('SELECT ar_map.issue_session($1,$2,$3,$4,900)', [project, name, `${project}-${name}`, digest(token)]);
    }
  } finally {
    await c.query('RESET ROLE');
    c.release();
  }
  const server = createMapServer({ db: { query: (sql: string, args: unknown[]) => api.query(sql, args) } });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}/`,
    owner: { token: actors.owner },
    mapper: { token: actors.mapper },
    reader: { token: actors.reader },
    stranger: { token: actors.stranger },
    async close() {
      await new Promise((ok) => server.close(ok));
      await api.end();
      await operator.end();
    },
  };
}

export async function http(b: Backend, who: Actor, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(b.baseUrl + path.replace(/^\//, ''), {
    method,
    headers: { authorization: `Bearer ${who.token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* map head bodies are JSON too; other bodies are not used */
  }
  return { status: res.status, headers: res.headers, json: json as Record<string, unknown> };
}

/** Publishes a minimal 'device' fixture revision (submitted by the mapper, reviewed by the owner). */
function status(what: string, got: number, want: number) {
  if (got !== want) throw new Error(`${what}: HTTP ${got}, expected ${want}`);
}

export async function publish(b: Backend, spaceId: string, mapId: string, frameId: string, expected: { revision: string | null; generation: number }, key: string) {
  // Minimal device fixture in the map frame (anchors do not depend on the landmarks).
  const draft = { schema: 1, spaceId, mapId, baseRevision: expected.revision, frameId, convention: 'RH_Y_UP', producer: 'device', descriptorAlgorithm: null, landmarks: [{ id: `fixture-${key}`, position: [0, 0, 0], descriptor: null, observations: 1 }] };
  const sub1 = await http(b, b.mapper, 'POST', `v1/spaces/${spaceId}/maps/${mapId}/drafts`, draft, { 'idempotency-key': key, 'x-map-generation': String(expected.generation) });
  status('draft', sub1.status, 202);
  const candidateId = sub1.json.candidateId as string;
  status('review', (await http(b, b.owner, 'POST', `v1/spaces/${spaceId}/maps/${mapId}/review`, { candidateId, accept: true })).status, 200);
  const pub = await http(b, b.owner, 'POST', `v1/spaces/${spaceId}/maps/${mapId}/publish`, { candidateId, expectedRevision: expected.revision, expectedGeneration: expected.generation });
  status('publish', pub.status, 200);
  const head = await http(b, b.owner, 'GET', `v1/spaces/${spaceId}/maps/${mapId}/head`);
  status('head', head.status, 200);
  return { revision: head.headers.get('x-map-revision')!, generation: Number(head.headers.get('x-map-generation')) };
}
