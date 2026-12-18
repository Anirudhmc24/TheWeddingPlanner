import { describe, expect, it } from 'vitest';
import { SIGN_BATCH, SIGN_REFRESH_BEFORE_MS, SIGN_TTL_MS, createSignCache, needsSigning } from './sign-cache';

const OLD = 0; // viewable long ago, so a miss backs off to the slow retry

describe('needsSigning', () => {
  it('signs what was never signed', () => {
    expect(needsSigning(undefined, OLD, 1000)).toBe(true);
  });
  it('keeps a fresh link and refreshes one nearing expiry', () => {
    expect(needsSigning({ url: 'u', at: 0 }, OLD, 60_000)).toBe(false);
    expect(needsSigning({ url: 'u', at: 0 }, OLD, SIGN_TTL_MS - SIGN_REFRESH_BEFORE_MS - 1000)).toBe(false);
    expect(needsSigning({ url: 'u', at: 0 }, OLD, SIGN_TTL_MS - SIGN_REFRESH_BEFORE_MS)).toBe(true);
  });
  it('retries a missing object fast when it just arrived, slowly otherwise', () => {
    const now = 1_000_000;   // well past the 5-minute window after OLD
    expect(needsSigning({ url: null, at: now - 16_000 }, now - 1000, now)).toBe(true);
    expect(needsSigning({ url: null, at: now - 16_000 }, OLD, now)).toBe(false);
  });
});

describe('createSignCache', () => {
  function setup() {
    let clock = 0;
    const calls: string[][] = [];
    const cache = createSignCache(
      async (paths) => {
        calls.push([...paths]);
        return new Map(paths.map((p) => [p, p === 'missing' ? null : `signed:${p}`]));
      },
      () => clock,
    );
    return { cache, calls, advance: (ms: number) => { clock += ms; } };
  }
  it('signs once and serves the next refresh from memory', async () => {
    const { cache, calls } = setup();
    const reqs = [{ path: 'a', viewableAtMs: OLD }, { path: 'b', viewableAtMs: OLD }];
    expect((await cache.resolve(reqs)).get('a')).toBe('signed:a');
    await cache.resolve(reqs);
    expect(calls).toHaveLength(1);
  });
  it('re-signs only the paths that are new or nearly expired', async () => {
    const { cache, calls, advance } = setup();
    await cache.resolve([{ path: 'a', viewableAtMs: OLD }]);
    advance(60_000);
    await cache.resolve([{ path: 'a', viewableAtMs: OLD }, { path: 'b', viewableAtMs: OLD }]);
    expect(calls[1]).toEqual(['b']);
    advance(SIGN_TTL_MS);
    await cache.resolve([{ path: 'a', viewableAtMs: OLD }, { path: 'b', viewableAtMs: OLD }]);
    expect(calls[2]).toEqual(['a', 'b']);
  });
  it('reports a missing object as null and forgets paths that left the screen', async () => {
    const { cache, calls } = setup();
    expect((await cache.resolve([{ path: 'missing', viewableAtMs: OLD }])).get('missing')).toBeNull();
    await cache.resolve([{ path: 'a', viewableAtMs: OLD }]);
    await cache.resolve([{ path: 'missing', viewableAtMs: OLD }]);
    expect(calls).toHaveLength(3);
  });
  it('signs in batches', async () => {
    const { cache, calls } = setup();
    const reqs = Array.from({ length: SIGN_BATCH + 5 }, (_, i) => ({ path: `p${i}`, viewableAtMs: OLD }));
    await cache.resolve(reqs);
    expect(calls.map((c) => c.length)).toEqual([SIGN_BATCH, 5]);
  });
});
