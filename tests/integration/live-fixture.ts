/**
 * Starts the real map server over Postgres (as in the integration tests),
 * publishes an empty map with an owner and a reader, writes the fixture JSON
 * to the file given as argv[2] and keeps serving until killed. Used by CI to
 * run the Unity SDK's C# clients against the real server
 * (sdk/unity/CoreTests/LiveServerTests.cs, ARMAP_LIVE_SERVER).
 * Run: node --experimental-strip-types live-fixture.ts /tmp/fixture.json
 */
import { writeFileSync } from 'node:fs';
import { http, publish, startBackend } from './server.ts';

const out = process.argv[2];
if (!out) throw new Error('usage: live-fixture.ts <out.json>');
const b = await startBackend();
const sp = await http(b, b.owner, 'POST', 'v1/spaces', { scope: 'home' });
const spaceId = sp.json.spaceId as string;
const mp = await http(b, b.owner, 'POST', `v1/spaces/${spaceId}/maps`, {});
const mapId = mp.json.mapId as string;
const frameId = mp.json.frameId as string;
for (const [actor, role] of [['reader', 'reader'], ['mapper', 'contributor']]) {
  const r = await http(b, b.owner, 'PUT', `v1/spaces/${spaceId}/members/${actor}`, { role });
  if (r.status !== 200) throw new Error(`member ${actor}: ${r.status}`);
}
const head = await publish(b, spaceId, mapId, frameId, { revision: null, generation: 0 }, 'live-1');
writeFileSync(out, JSON.stringify({ url: b.baseUrl, owner: b.owner.token, reader: b.reader.token, spaceId, mapId, frameId, revision: head.revision, generation: head.generation }));
// Keep-alive client connections can hold server.close(); never outlive the step.
const stop = () => {
  setTimeout(() => process.exit(0), 2000).unref();
  void b.close().then(() => process.exit(0));
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
