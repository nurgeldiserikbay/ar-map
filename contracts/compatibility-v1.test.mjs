import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = relative => JSON.parse(readFileSync(new URL(relative, import.meta.url), 'utf8'));

test('strict map draft v1 wire schema remains compatible with the 2026-12-18 pilot', () => {
  // The legacy schema rejects additional fields. Keep its accepted wire shape fixed;
  // use a separately versioned schema when extending it. Do not rebaseline for CI.
  assert.deepEqual(
    read('../schemas/map-draft-v1.schema.json'),
    read('./fixtures/map-draft-v1.baseline.json'),
    'map draft v1 changed; preserve the baseline and negotiate a separate version',
  );
});
