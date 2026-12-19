import { SIGN_REFRESH_BEFORE_MS, SIGN_TTL_MS } from '@/lib/sign-cache';

/**
 * vault-photos hands back links that last 900 s, and the guest's phone never sees a storage path (by design),
 * so the page re-asks for the whole list instead of re-signing paths. It uses the same lifetime and the same
 * "ask again two minutes before they lapse" margin as every other signed image in the app.
 */
export const VAULT_LINK_LIFETIME_MS = SIGN_TTL_MS;

/** Milliseconds until the links fetched at `fetchedAtMs` should be fetched again (0 = now). */
export function refetchDelayMs(fetchedAtMs: number, nowMs: number): number {
  return Math.max(0, fetchedAtMs + SIGN_TTL_MS - SIGN_REFRESH_BEFORE_MS - nowMs);
}

export function linksStale(fetchedAtMs: number, nowMs: number): boolean {
  return refetchDelayMs(fetchedAtMs, nowMs) === 0;
}
