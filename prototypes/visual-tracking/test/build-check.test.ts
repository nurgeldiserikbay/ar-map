import { describe, expect, it } from 'vitest';
import { isStale, liveBuild } from '../src/build-check.ts';

describe('lab build check', () => {
  it('reloads only when the site has another build and the page is not a dev build', () => {
    expect(isStale('abc-1', 'abc-2')).toBe(true);
    expect(isStale('abc-1', 'abc-1')).toBe(false);
    expect(isStale('dev', 'abc-2')).toBe(false);
    expect(isStale('abc-1', null)).toBe(false);
    expect(isStale('abc-1', '')).toBe(false);
  });
  it('reads version.json and gives null on errors', async () => {
    const ok = (async () => new Response(JSON.stringify({ build: 'x1' }))) as unknown as typeof fetch;
    const bad = (async () => new Response('nope', { status: 404 })) as unknown as typeof fetch;
    const boom = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    expect(await liveBuild(ok)).toBe('x1');
    expect(await liveBuild(bad)).toBeNull();
    expect(await liveBuild(boom)).toBeNull();
  });
});
