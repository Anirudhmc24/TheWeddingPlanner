import { describe, expect, it } from 'vitest';
import { missRetryDelay, nextSignDelay, SIGN_FRESH_WINDOW_MS, SIGN_REFRESH_MS, SIGN_RETRY_FAST_MS } from './signing';

const reveal = Date.parse('2027-04-29T09:00:00Z');

describe('missRetryDelay', () => {
  it('retries quickly while a shot is freshly viewable, slowly once it is old', () => {
    expect(missRetryDelay(reveal, reveal + 1_000)).toBe(SIGN_RETRY_FAST_MS);
    expect(missRetryDelay(reveal, reveal + SIGN_FRESH_WINDOW_MS - 1)).toBe(SIGN_RETRY_FAST_MS);
    expect(missRetryDelay(reveal, reveal + SIGN_FRESH_WINDOW_MS)).toBe(SIGN_REFRESH_MS);
  });
  it('treats a reveal the page thinks is slightly ahead of its own clock as fresh', () => {
    expect(missRetryDelay(reveal, reveal - 2_000)).toBe(SIGN_RETRY_FAST_MS);
  });
});

describe('nextSignDelay', () => {
  const items = [{ path: 'a.webp', viewableAtMs: reveal }, { path: 'b.webp', viewableAtMs: reveal }];

  it('a boundary "not found" is retried fast, and the next pass that succeeds goes back to the long refresh', () => {
    const t1 = reveal + 1_000;
    const miss = new Map<string, string | null>([['a.webp', null], ['b.webp', 'https://x/b']]);
    expect(nextSignDelay(items, miss, t1)).toBe(SIGN_RETRY_FAST_MS);
    const t2 = t1 + SIGN_RETRY_FAST_MS;
    const recovered = new Map<string, string | null>([['a.webp', 'https://x/a'], ['b.webp', 'https://x/b']]);
    expect(nextSignDelay(items, recovered, t2)).toBe(SIGN_REFRESH_MS);
  });

  it('an old orphan keeps the long interval, so Storage isn’t asked every 15 seconds', () => {
    const old = [{ path: 'o.webp', viewableAtMs: reveal - 3 * 60 * 60_000 }];
    expect(nextSignDelay(old, new Map([['o.webp', null]]), reveal)).toBe(SIGN_REFRESH_MS);
  });

  it('one fresh miss among old ones still speeds the retry up', () => {
    const mixed = [{ path: 'o.webp', viewableAtMs: reveal - 3 * 60 * 60_000 }, { path: 'n.webp', viewableAtMs: reveal }];
    expect(nextSignDelay(mixed, new Map([['o.webp', null], ['n.webp', null]]), reveal + 5_000)).toBe(SIGN_RETRY_FAST_MS);
  });

  it('a path the server never answered for counts as a miss', () => {
    expect(nextSignDelay(items, new Map(), reveal + 1_000)).toBe(SIGN_RETRY_FAST_MS);
  });

  it('nothing to sign means the long interval', () => {
    expect(nextSignDelay([], new Map(), reveal)).toBe(SIGN_REFRESH_MS);
  });
});
