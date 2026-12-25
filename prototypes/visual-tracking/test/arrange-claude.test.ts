/**
 * The Claude adapter for room-arrange hints, against a fake fetch (no network, no key):
 * the request shape (model, schema, browser header) and the answer handling (hints, refusal, junk).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { claudeArrangeHints, CLAUDE_ARRANGE_MODEL } from '../src/arrange-claude.ts';
import { arrangeRoom, type ArrangeItem } from '../src/room-arrange.ts';
import type { RoomGeometry } from '../src/room-geometry.ts';

const vectors = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'sdk', 'vectors', 'room-arrange-v0.json'), 'utf8'));
const j = vectors.rooms.bedroom;
const room: RoomGeometry = { ...j, grid: { ...j.grid, cells: Uint8Array.from(j.grid.cells) } };

const items: ArrangeItem[] = [
  { id: 'bed', size: [1.4, 0.5, 2.0], kind: 'wall' },
  { id: 'table', size: [0.8, 0.75, 0.8], kind: 'center' },
  { id: 'chair', size: [0.5, 0.9, 0.5] },
  { id: 'plant', size: [0.4, 1.2, 0.4], kind: 'corner' },
];

function fakeFetch(answer: { text?: string; stop_reason?: string }) {
  const calls: { url: string; headers: Headers; body: any }[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
    const msg = {
      id: 'msg_test',
      type: 'message',
      role: 'assistant',
      model: CLAUDE_ARRANGE_MODEL,
      content: answer.text === undefined ? [] : [{ type: 'text', text: answer.text }],
      stop_reason: answer.stop_reason ?? 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 10 },
    };
    return new Response(JSON.stringify(msg), { status: 200, headers: { 'content-type': 'application/json', 'request-id': 'req_test' } });
  }) as typeof fetch;
  return { f, calls };
}

describe('claudeArrangeHints', () => {
  it('sends the room prompt with the hints schema and returns checked hints', async () => {
    const { f, calls } = fakeFetch({ text: '{"hints":[{"id":"chair","near":"table","face":"table"},{"id":"bed","wall":0},{"id":"sofa","kind":"wall"}]}' });
    const r = await claudeArrangeHints(room, items, 'уютно', { apiKey: 'sk-test', fetch: f });
    expect(calls).toHaveLength(1);
    const c = calls[0]!;
    expect(c.url).toContain('/v1/messages');
    expect(`${c.headers.get('x-api-key')} ${c.headers.get('authorization')}`).toContain('sk-test');
    expect(c.headers.get('anthropic-dangerous-direct-browser-access')).toBe('true');
    expect(c.headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01');
    expect(c.body.model).toBe('claude-opus-5-5');
    expect(c.body.fallbacks).toBe('default');
    expect(c.body.output_config.format.type).toBe('json_schema');
    expect(JSON.stringify(c.body.output_config.format.schema)).not.toContain('minimum');
    expect(c.body.messages[0].content).toContain('Wish: уютно');
    expect(c.body.messages[0].content).toContain('"plant"');
    expect(r.hints).toEqual([{ id: 'chair', near: 'table', face: 'table' }, { id: 'bed', wall: 0 }]);
    expect(r.warnings).toEqual(['unknown item "sofa"']);
    // The hints feed arrangeRoom as they are.
    const placed = arrangeRoom(room, items, { hints: r.hints });
    expect(placed.placed.length).toBeGreaterThanOrEqual(3);
    // The first call loads the SDK (dynamic import): seconds on a busy machine.
  }, 30_000);

  it('a refusal gives no hints and says so', async () => {
    const { f } = fakeFetch({ stop_reason: 'refusal' });
    const r = await claudeArrangeHints(room, items, '', { apiKey: 'sk-test', fetch: f });
    expect(r.hints).toEqual([]);
    expect(r.warnings).toEqual(['the model declined']);
  });

  it('an answer that is not the expected JSON gives no hints', async () => {
    const { f } = fakeFetch({ text: 'Sorry, I cannot see the room.' });
    const r = await claudeArrangeHints(room, items, '', { apiKey: 'sk-test', fetch: f });
    expect(r.hints).toEqual([]);
    expect(r.warnings).toEqual(['no JSON with a "hints" array']);
  });
});
