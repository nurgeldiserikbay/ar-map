// Arrange the player's items in a real room: walls, real furniture and the walkway are respected; an AI model
// (any LLM, called by the game — the SDK has no keys) may only give style hints, which are checked.
// Run: node arrange.mjs [room.json]   (room-geometry-v0 JSON; without it the test bedroom from sdk/vectors).
// A game gets the room from the tracker: buildRoomGeometry(mapPoints) or the Studio map.
import { readFileSync } from 'node:fs';
import { ARRANGE_HINTS_SCHEMA, arrangePrompt, arrangeRoom, parseArrangeHints } from '@ar-map/sdk-web';

const fromJson = (j) => ({ ...j, grid: j.grid && { ...j.grid, cells: Uint8Array.from(j.grid.cells) } });
const room = fromJson(
  process.argv[2]
    ? JSON.parse(readFileSync(process.argv[2], 'utf8'))
    : JSON.parse(readFileSync(new URL('../../sdk/vectors/room-arrange-v0.json', import.meta.url), 'utf8')).rooms.bedroom,
);

// What the player owns (the game's inventory; sizes in metres: width, height, depth; front = +z of the model).
const items = [
  { id: 'bed', size: [1.4, 0.5, 2.0], kind: 'wall', tags: ['bed'] },
  { id: 'wardrobe', size: [1.2, 2.0, 0.6], kind: 'wall', frontClearM: 0.6, tags: ['wardrobe'] },
  { id: 'table', size: [0.8, 0.75, 0.8], kind: 'center', tags: ['table'] },
  { id: 'chair', size: [0.5, 0.9, 0.5], tags: ['chair'] },
  { id: 'plant', size: [0.4, 1.2, 0.4], kind: 'corner', tags: ['plant'] },
  { id: 'dogbed', size: [0.6, 0.2, 0.5], tags: ['pet bed'] },
];

// 1. Optional AI step. ARMAP_CLAUDE=1 asks Claude (Anthropic API; credentials from ANTHROPIC_API_KEY or `ant auth login`);
// otherwise a typical canned answer. A game makes this call on its own server, with its own key.
const prompt = arrangePrompt(room, items, 'уютно: стол со стулом вместе, растение в углу');
async function askModel(text) {
  if (process.env.ARMAP_SHOW_PROMPT) console.log(text + '\n');
  if (!process.env.ARMAP_CLAUDE)
    return '```json\n{"hints":[{"id":"chair","near":"table","face":"table"},{"id":"bed","wall":0},{"id":"plant","order":0}]}\n```';
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic();
  // The hints schema as the output format; numeric bounds removed (parseArrangeHints checks them anyway).
  const schema = JSON.parse(JSON.stringify(ARRANGE_HINTS_SCHEMA, (k, v) => (k === 'minimum' ? undefined : v)));
  const response = await client.beta.messages.create({
    model: 'claude-opus-5-5',
    max_tokens: 4000,
    output_config: { effort: 'low', format: { type: 'json_schema', schema } },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default', // a policy decline is retried on the server's default fallback model
    messages: [{ role: 'user', content: text }],
  });
  if (response.stop_reason === 'refusal') return '';
  return response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
}
const { hints, warnings } = parseArrangeHints(await askModel(prompt), items, room);
if (warnings.length) console.log('ignored from the model:', warnings);

// 2. Geometry: every pose is checked whatever the model said. Keep the door and the window reachable.
const result = arrangeRoom(room, items, { hints, keepReachable: [[0, -2.2], [1.6, 1.2]] });

// 3. The game puts its models at result.placed[i].position with yawRad / rotation (handedness: 'lh' for Unity/Babylon).
for (const p of result.placed)
  console.log(`${p.id.padEnd(9)} at (${p.position.map((v) => v.toFixed(2)).join(', ')}), turn ${((p.yawRad * 180) / Math.PI).toFixed(0)}°${p.wall !== null ? `, against wall ${p.wall}` : ''}`);
for (const s of result.skipped) console.log(`${s.id.padEnd(9)} not placed: ${s.reason}`);
console.log(`walkable floor ${result.walkableM2.before.toFixed(1)} → ${result.walkableM2.after.toFixed(1)} m²\n`);

// Top view: . free floor, ? not seen, # real furniture, letters = placed items.
const g = room.grid;
const inside = (f, x, z) => [0, 1, 2, 3].every((k) => {
  const a = f[k], b = f[(k + 1) % 4];
  return (b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]) >= 0;
});
for (let j = g.rows - 1; j >= 0; j--) {
  let line = '';
  for (let i = 0; i < g.cols; i++) {
    const x = g.x0 + (i + 0.5) * g.cellM, z = g.z0 + (j + 0.5) * g.cellM;
    const hit = result.placed.find((p) => inside(p.footprint, x, z));
    line += hit ? hit.id[0].toUpperCase() : ['?', '.', '#', ' '][g.cells[j * g.cols + i]];
  }
  console.log(line);
}
