/**
 * "I came here to ask for access." The login page leaves this note before sending the person off to confirm their
 * email, so that on coming back, signed in but on no team, the request is sent for them. It lives for an hour in the
 * browser tab (sessionStorage), carries nothing but a time, and is used once.
 */
const KEY = 'wh-request-access';
const ONE_HOUR = 60 * 60 * 1000;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function markRequestIntent(store: Store, now: number = Date.now()): void {
  store.setItem(KEY, String(now));
}

export function consumeRequestIntent(store: Store, now: number = Date.now()): boolean {
  const raw = store.getItem(KEY);
  if (raw === null) return false;
  store.removeItem(KEY);
  const at = Number(raw);
  return Number.isFinite(at) && now - at >= 0 && now - at <= ONE_HOUR;
}
