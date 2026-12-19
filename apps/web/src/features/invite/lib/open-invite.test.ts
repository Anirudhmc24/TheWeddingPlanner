import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetInviteToken, recallInviteToken, rememberInviteToken } from './last-invite-store';
import { openInviteTarget } from './open-invite';

const TOKEN = 'a'.repeat(43);
const OTHER = 'b'.repeat(43);

afterEach(() => vi.unstubAllGlobals());

describe('openInviteTarget', () => {
  it('opens a saved invitation', () => {
    expect(openInviteTarget(TOKEN)).toBe(`/invite/${TOKEN}`);
  });

  it('falls back when nothing usable is saved, and never treats "open" as a token', () => {
    expect(openInviteTarget(null)).toBeNull();
    expect(openInviteTarget('')).toBeNull();
    expect(openInviteTarget('open')).toBeNull();
    expect(openInviteTarget('../hq/login')).toBeNull();
  });
});

describe('last invite store', () => {
  it('keeps the newest token and only forgets the one that failed', () => {
    const data = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => data.get(k) ?? null,
        setItem: (k: string, v: string) => data.set(k, v),
        removeItem: (k: string) => data.delete(k),
      },
    });
    rememberInviteToken(TOKEN);
    rememberInviteToken(OTHER);
    forgetInviteToken(TOKEN);
    expect(recallInviteToken()).toBe(OTHER);
    forgetInviteToken(OTHER);
    expect(recallInviteToken()).toBeNull();
  });
});
