const KEY = 'wh-walk-in-token';

/**
 * A walk-in's personal invite token, kept only so that scanning the venue code again on the same
 * device returns to their invitation instead of failing. It is a bearer secret like the session
 * itself: never logged, never sent anywhere but the claim call.
 */
export function rememberWalkInToken(token: string): void {
  try {
    window.localStorage.setItem(KEY, token);
  } catch {
    // private mode or full storage: the URL they land on still works
  }
}

export function forgetWalkInToken(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // nothing to clear
  }
}

export function recallWalkInToken(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}
