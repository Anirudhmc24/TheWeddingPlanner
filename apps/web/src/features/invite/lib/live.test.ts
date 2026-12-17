import { describe, expect, it } from 'vitest';
import { isAllowedEndpoint, notificationPayload } from '../../../../../../supabase/functions/push-send/payload';
import { notificationTarget } from '@/shared/push-target';
import { bannerFor, currentFeed, type GuestAnnouncement } from './announcements';
import { base64UrlToBytes, pushAvailability, sameApplicationServerKey, type PushEnvironment } from './push';

describe('sameApplicationServerKey', () => {
  const expected = new Uint8Array([4, 1, 2, 3]);
  it('accepts the same key', () => {
    expect(sameApplicationServerKey(new Uint8Array([4, 1, 2, 3]).buffer, expected)).toBe(true);
  });
  it.each([[new Uint8Array([4, 1, 2, 9]).buffer], [new Uint8Array([4, 1, 2]).buffer], [null], [undefined]])('rejects %j', (current) => {
    expect(sameApplicationServerKey(current, expected)).toBe(false);
  });
});

const row = (id: string, at: string | null, kind: GuestAnnouncement['kind'] = 'info', expires: string | null = null): GuestAnnouncement => ({
  id, kind, title: id, body: null, published_at: at, expires_at: expires,
});
const now = Date.parse('2027-04-28T12:00:00Z');

describe('announcement feed', () => {
  const feed = currentFeed(
    [row('old', '2027-04-28T08:00:00Z'), row('draft', null), row('gone', '2027-04-28T11:30:00Z', 'urgent', '2027-04-28T11:59:00Z'), row('new', '2027-04-28T11:00:00Z')],
    now,
  );
  it('is newest first, without drafts or expired rows', () => {
    expect(feed.map((a) => a.id)).toEqual(['new', 'old']);
  });
  it('puts the newest urgent announcement in the banner', () => {
    expect(bannerFor([row('a', 'x'), row('b', 'x', 'urgent'), row('c', 'x', 'urgent')])?.id).toBe('b');
  });
  it('falls back to the newest, or nothing', () => {
    expect(bannerFor(feed)?.id).toBe('new');
    expect(bannerFor([])).toBeNull();
  });
});

describe('pushAvailability', () => {
  const env: PushEnvironment = { hasKey: true, hasServiceWorker: true, hasPushManager: true, permission: 'default', isIos: false, isStandalone: false };
  it.each<[Partial<PushEnvironment>, string]>([
    [{}, 'available'],
    [{ permission: 'granted' }, 'available'],
    [{ permission: 'denied' }, 'denied'],
    [{ hasKey: false }, 'unsupported'],
    [{ hasServiceWorker: false }, 'unsupported'],
    [{ hasPushManager: false }, 'unsupported'],
    [{ isIos: true, hasPushManager: false, permission: null }, 'needs-install'],
    [{ isIos: true, isStandalone: true }, 'available'],
  ])('%j → %s', (patch, expected) => {
    expect(pushAvailability({ ...env, ...patch })).toBe(expected);
  });
});

describe('base64UrlToBytes', () => {
  it('decodes unpadded base64url', () => {
    expect([...base64UrlToBytes('-_8')]).toEqual([251, 255]);
    expect([...base64UrlToBytes('AQID')]).toEqual([1, 2, 3]);
  });
});

describe('notificationTarget', () => {
  const path = '/invite/abcdefghijklmnopqrstuvwxyz';
  it('allows a stored invite path', () => {
    expect(notificationTarget(path)).toBe(path);
  });
  it.each([undefined, null, 42, '', '/hq', '//evil.example', 'https://evil.example/invite/abcdefghijklmnopqrstuvwxyz', `${path}/../../hq`])('sends %s to /', (stored) => {
    expect(notificationTarget(stored)).toBe('/');
  });
});

describe('push-send payload', () => {
  it('carries title, body and a tag, and no URL', () => {
    expect(JSON.parse(notificationPayload({ id: 'a1', title: ' Buses at 6 ', body: null }))).toEqual({ title: 'Buses at 6', body: '', tag: 'a1' });
  });
  it('clips long text so the encrypted payload stays small', () => {
    const payload = notificationPayload({ id: 'a1', title: 'x'.repeat(500), body: 'क'.repeat(5000) });
    expect(new TextEncoder().encode(payload).length).toBeLessThan(3000);
  });
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://web.push.apple.com/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://wns2-pn1p.notify.windows.com/w/?token=abc',
  ])('allows %s', (endpoint) => {
    expect(isAllowedEndpoint(endpoint)).toBe(true);
  });
  it.each([
    'http://fcm.googleapis.com/x', 'https://evil.example/x', 'https://169.254.169.254/', 'https://fcm.googleapis.com.evil.example/x',
    'https://fcm.googleapis.com@evil.example/x', 'https://fcm.googleapis.com:8443/x', 'not a url',
  ])('refuses %s', (endpoint) => {
    expect(isAllowedEndpoint(endpoint)).toBe(false);
  });
});
