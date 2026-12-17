/**
 * When to ask Storage for signed links again.
 *
 * A link that comes back "not found" is normally an upload that never finished, and those are
 * only worth re-checking slowly. Right at the reveal (or just after an upload) it can also be a
 * race: the page's clock reached the reveal a moment before the database's did, or the object
 * was still landing. So a shot that only just became viewable is retried quickly, and older
 * misses back off to the long interval so Storage isn't asked over and over.
 */
export const SIGN_REFRESH_MS = 10 * 60_000;
export const SIGN_RETRY_FAST_MS = 15_000;
/** A shot counts as "just became viewable" for this long. */
export const SIGN_FRESH_WINDOW_MS = 5 * 60_000;

export interface SignItem {
  path: string;
  /** When the shot could first be seen: the reveal time for a disposable roll, else when it was taken. */
  viewableAtMs: number;
}

/** How long to wait before re-checking one missing link. */
export function missRetryDelay(viewableAtMs: number, nowMs: number): number {
  return nowMs - viewableAtMs < SIGN_FRESH_WINDOW_MS ? SIGN_RETRY_FAST_MS : SIGN_REFRESH_MS;
}

/** Delay until the next signing pass: fast if a freshly viewable shot is missing, else the long refresh. */
export function nextSignDelay(items: readonly SignItem[], urls: ReadonlyMap<string, string | null>, nowMs: number): number {
  let delay = SIGN_REFRESH_MS;
  for (const item of items) {
    if (urls.get(item.path) === null || !urls.has(item.path)) delay = Math.min(delay, missRetryDelay(item.viewableAtMs, nowMs));
  }
  return delay;
}
