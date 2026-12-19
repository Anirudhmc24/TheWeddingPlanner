/**
 * Which web app manifest a page gets. `vite.config.ts` inlines the source of both functions into
 * index.html, so they must stay self-contained: no imports, no references to anything outside them.
 */
export function isIosDevice(userAgent: string, platform: string, maxTouchPoints: number): boolean {
  // iPadOS identifies itself as a Mac; a touch screen is what gives it away.
  return /iPhone|iPad|iPod/.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1);
}

/**
 * - `/join/…`: none until the walk-in is redirected to their own invitation.
 * - `/invite/…` on iOS: no start_url, so the icon keeps the invite URL (a home-screen app there has its
 *   own storage and could not look up a saved link).
 * - `/invite/…` elsewhere: starts at /invite/open (Chromium will not install without a start_url).
 * - everything else: the planner app.
 */
export function manifestHref(pathname: string, isIos: boolean): string | null {
  if (/^\/join(\/|$)/.test(pathname)) return null;
  if (/^\/invite(\/|$)/.test(pathname)) return isIos ? '/invite.webmanifest' : '/invite-android.webmanifest';
  return '/manifest.webmanifest';
}
