import { missRetryDelay } from '@/features/camera/lib/signing';

/** Links last 900 s; ask again this long before they lapse. */
export const SIGN_TTL_MS = 900_000;
export const SIGN_REFRESH_BEFORE_MS = 120_000;
export const SIGN_BATCH = 100;

export interface SignRequest {
  path: string;
  /** When the object should exist: a missing one right after this is probably still landing. */
  viewableAtMs: number;
}

interface Entry {
  url: string | null;
  at: number;
}

/** Whether a path needs signing now: never signed, link nearly expired, or a missing object due a retry. */
export function needsSigning(entry: Entry | undefined, viewableAtMs: number, nowMs: number): boolean {
  if (!entry) return true;
  if (entry.url === null) return nowMs - entry.at >= missRetryDelay(viewableAtMs, nowMs);
  return nowMs - entry.at >= SIGN_TTL_MS - SIGN_REFRESH_BEFORE_MS;
}

export type SignFn = (paths: readonly string[]) => Promise<Map<string, string | null>>;

/**
 * Keeps signed links between refreshes so a Realtime burst or a poll doesn't re-sign hundreds of
 * thumbnails. `resolve` returns a url (or null for an object that isn't in storage) for every request.
 */
export function createSignCache(sign: SignFn, now: () => number = Date.now) {
  const entries = new Map<string, Entry>();
  return {
    async resolve(requests: readonly SignRequest[]): Promise<Map<string, string | null>> {
      const nowMs = now();
      const wanted = new Set(requests.map((r) => r.path));
      for (const path of entries.keys()) if (!wanted.has(path)) entries.delete(path);
      const stale = requests.filter((r) => needsSigning(entries.get(r.path), r.viewableAtMs, nowMs)).map((r) => r.path);
      for (let i = 0; i < stale.length; i += SIGN_BATCH) {
        const signed = await sign(stale.slice(i, i + SIGN_BATCH));
        for (const path of stale.slice(i, i + SIGN_BATCH)) entries.set(path, { url: signed.get(path) ?? null, at: nowMs });
      }
      return new Map(requests.map((r) => [r.path, entries.get(r.path)?.url ?? null]));
    },
  };
}
