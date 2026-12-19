import { describe, expect, it } from 'vitest';
import { pushAvailability } from './push';
import { installBannerKind, isStandaloneDisplay, type InstallEnvironment } from './install';

const CHROME = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Mobile Safari/537.36';
const WEBVIEW = 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130 Mobile Safari/537.36';
const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const IOS_WEBVIEW = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';

const env = (over: Partial<InstallEnvironment>): InstallEnvironment => ({
  userAgent: CHROME,
  isIos: false,
  isStandalone: false,
  hasPrompt: false,
  installed: false,
  dismissed: false,
  pushCardDismissed: false,
  ...over,
});

describe('installBannerKind', () => {
  it('offers the button only when Chromium gave us a prompt', () => {
    expect(installBannerKind(env({ hasPrompt: true }))).toBe('prompt');
    expect(installBannerKind(env({}))).toBe('hidden');
  });

  it('points Android in-app browsers to Chrome', () => {
    expect(installBannerKind(env({ userAgent: WEBVIEW }))).toBe('android-in-app');
    expect(installBannerKind(env({ userAgent: `${CHROME} Instagram 300.0` }))).toBe('android-in-app');
  });

  it('gives iOS the Share tip, and asks in-app browsers to open Safari', () => {
    expect(installBannerKind(env({ userAgent: SAFARI, isIos: true }))).toBe('ios');
    expect(installBannerKind(env({ userAgent: IOS_WEBVIEW, isIos: true }))).toBe('ios-in-app');
    expect(installBannerKind(env({ userAgent: `${SAFARI} FBAN/FBIOS`, isIos: true }))).toBe('ios-in-app');
  });

  it('stays away once installed or dismissed', () => {
    for (const over of [{ isStandalone: true }, { installed: true }, { dismissed: true }]) {
      expect(installBannerKind(env({ hasPrompt: true, ...over }))).toBe('hidden');
    }
    expect(installBannerKind(env({ userAgent: SAFARI, isIos: true, pushCardDismissed: true }))).toBe('hidden');
    // On Android, "no" to notifications says nothing about installing.
    expect(installBannerKind(env({ hasPrompt: true, pushCardDismissed: true }))).toBe('prompt');
  });
});

describe('an installed iPhone app', () => {
  it.each([
    [true, undefined],
    [false, true],
  ])('drops the banner and lets the notifications card return (media query %s, navigator.standalone %s)', (media, legacy) => {
    const standalone = isStandaloneDisplay(media, legacy);
    expect(installBannerKind(env({ userAgent: SAFARI, isIos: true, isStandalone: standalone }))).toBe('hidden');
    expect(pushAvailability({ hasKey: true, hasServiceWorker: true, hasPushManager: true, permission: 'default', isIos: true, isStandalone: standalone })).toBe('available');
  });

  it('is not assumed when neither signal is there', () => {
    expect(isStandaloneDisplay(false, undefined)).toBe(false);
  });
});
