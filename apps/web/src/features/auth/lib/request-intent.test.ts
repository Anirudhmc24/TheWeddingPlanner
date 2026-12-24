import { describe, expect, it } from 'vitest';
import { consumeRequestIntent, markRequestIntent } from './request-intent';

function memory(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

describe('request intent', () => {
  it('is absent until the login page marks it', () => {
    expect(consumeRequestIntent(memory())).toBe(false);
  });

  it('is used once', () => {
    const store = memory();
    markRequestIntent(store, 1_000);
    expect(consumeRequestIntent(store, 2_000)).toBe(true);
    expect(consumeRequestIntent(store, 2_000)).toBe(false);
  });

  it('expires after an hour and is cleared either way', () => {
    const store = memory();
    markRequestIntent(store, 0);
    expect(consumeRequestIntent(store, 60 * 60 * 1000 + 1)).toBe(false);
    expect(consumeRequestIntent(store, 1)).toBe(false);
  });

  it('ignores a note that is garbage', () => {
    const store = memory();
    store.setItem('wh-request-access', 'soon');
    expect(consumeRequestIntent(store)).toBe(false);
  });
});
