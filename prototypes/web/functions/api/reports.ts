/**
 * Upload of device test reports from the test site (lab.html) so they can be
 * read and analysed without the tester sending files by hand.
 *
 *   POST /api/reports   header x-upload-key: <key>, body: tracking-lab report JSON
 *   GET  /api/reports   header x-upload-key: <key>  → { ok: true } (checks the key)
 *
 * Stored in the KV namespace bound as REPORTS for 90 days; read with the
 * Cloudflare API (docs/device-reports.md). Only device reports are accepted:
 * format ar-map/tracking-lab-report, synthetic: false, at most 2 MiB. The
 * report has numbers, poses and settings only (no images, no map points).
 */
interface Env {
  REPORTS: { put(key: string, value: string, o: { expirationTtl: number; metadata: Record<string, unknown> }): Promise<void> };
  UPLOAD_KEY: string;
}
type Handler = (ctx: { request: Request; env: Env }) => Promise<Response>;

const MAX_BYTES = 2 * 1024 * 1024;
const TTL_S = 90 * 24 * 3600;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

async function keyOk(req: Request, env: Env): Promise<boolean> {
  const got = req.headers.get('x-upload-key') ?? '';
  if (!env.UPLOAD_KEY || got.length !== env.UPLOAD_KEY.length) return false;
  // Constant-time compare of the digests.
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(got)), crypto.subtle.digest('SHA-256', enc.encode(env.UPLOAD_KEY))]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i]! ^ y[i]!;
  return d === 0;
}

export const onRequestGet: Handler = async ({ request, env }) =>
  (await keyOk(request, env)) ? json(200, { ok: true }) : json(401, { ok: false, error: 'BAD_KEY' });

export const onRequestPost: Handler = async ({ request, env }) => {
  if (!(await keyOk(request, env))) return json(401, { ok: false, error: 'BAD_KEY' });
  const len = Number(request.headers.get('content-length') ?? '0');
  if (len > MAX_BYTES) return json(413, { ok: false, error: 'TOO_LARGE' });
  const text = await request.text();
  if (text.length > MAX_BYTES) return json(413, { ok: false, error: 'TOO_LARGE' });
  let r: { format?: unknown; synthetic?: unknown; test?: unknown; variant?: unknown; profile?: unknown };
  try {
    r = JSON.parse(text);
  } catch {
    return json(400, { ok: false, error: 'NOT_JSON' });
  }
  if (r?.format !== 'ar-map/tracking-lab-report' || r.synthetic !== false) return json(400, { ok: false, error: 'NOT_A_DEVICE_REPORT' });
  const s = (v: unknown) => (typeof v === 'string' ? v.slice(0, 40).replace(/[^\w.-]/g, '_') : '-');
  const id = `${new Date().toISOString()}-${s(r.profile)}-${s(r.test)}-${crypto.randomUUID().slice(0, 8)}`;
  await env.REPORTS.put(`lab/${id}`, text, {
    expirationTtl: TTL_S,
    metadata: { profile: s(r.profile), test: s(r.test), variant: s(r.variant), bytes: text.length },
  });
  return json(201, { ok: true, id });
};
