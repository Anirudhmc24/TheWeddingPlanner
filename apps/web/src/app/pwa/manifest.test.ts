import { describe, expect, it } from 'vitest';
import { isIosDevice, manifestHref } from './manifest';

const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';

describe('isIosDevice', () => {
  it('knows iPhones, and iPads that claim to be Macs', () => {
    expect(isIosDevice(IPHONE, 'iPhone', 5)).toBe(true);
    expect(isIosDevice(MAC, 'MacIntel', 5)).toBe(true);
    expect(isIosDevice(MAC, 'MacIntel', 0)).toBe(false);
    expect(isIosDevice(ANDROID, 'Linux armv8l', 5)).toBe(false);
  });
});

describe('manifestHref', () => {
  it('gives guests their own manifest per platform and everyone else the planner one', () => {
    expect(manifestHref('/invite/abc/rsvp', false)).toBe('/invite-android.webmanifest');
    expect(manifestHref('/invite/open', false)).toBe('/invite-android.webmanifest');
    expect(manifestHref('/invite/abc', true)).toBe('/invite.webmanifest');
    expect(manifestHref('/hq/login', false)).toBe('/manifest.webmanifest');
    expect(manifestHref('/', true)).toBe('/manifest.webmanifest');
    expect(manifestHref('/invitees', false)).toBe('/manifest.webmanifest');
  });

  it('offers nothing while a walk-in is still on the join page', () => {
    expect(manifestHref('/join/ABC123', false)).toBeNull();
    expect(manifestHref('/join/ABC123', true)).toBeNull();
  });
});
