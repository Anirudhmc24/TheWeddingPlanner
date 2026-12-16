export type PushAvailability = 'unsupported' | 'needs-install' | 'denied' | 'available';

export interface PushEnvironment {
  hasKey: boolean;
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  permission: 'default' | 'granted' | 'denied' | null;
  isIos: boolean;
  isStandalone: boolean;
}

export function pushAvailability(env: PushEnvironment): PushAvailability {
  if (!env.hasKey || !env.hasServiceWorker) return 'unsupported';
  // Safari on iPhone and iPad only exposes Web Push to home-screen web apps.
  if (env.isIos && !env.isStandalone) return 'needs-install';
  if (!env.hasPushManager || env.permission === null) return 'unsupported';
  return env.permission === 'denied' ? 'denied' : 'available';
}

/** VAPID public keys are base64url; `pushManager.subscribe` wants the raw bytes. */
export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}
