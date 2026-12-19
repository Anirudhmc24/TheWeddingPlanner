const KEY = 'wh-last-invite-token';

/**
 * The last invitation opened on this device, so the installed app (/invite/open) can return to it.
 * A bearer secret like the walk-in token: kept on the device only, never logged, never sent anywhere
 * but the claim call.
 */
export function rememberInviteToken(token: string): void {
  try {
    window.localStorage.setItem(KEY, token);
  } catch {
    // private mode or full storage: the personal link still works
  }
}

/** Forgets `token` only if it is the saved one, so a bad link never wipes a good one. */
export function forgetInviteToken(token: string): void {
  try {
    if (window.localStorage.getItem(KEY) === token) window.localStorage.removeItem(KEY);
  } catch {
    // nothing to clear
  }
}

export function recallInviteToken(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}
