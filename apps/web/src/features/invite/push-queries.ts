import { paths } from '@/app/paths';
import { readPublicEnv } from '@/lib/env';
import { getSupabase } from '@/lib/supabase';
import { pushTarget } from '@/shared/push-target';
import { runningStandalone } from './lib/install';
import { base64UrlToBytes, pushAvailability, sameApplicationServerKey, type PushAvailability } from './lib/push';

export type PushState = PushAvailability | 'on';

function availability(): PushAvailability {
  return pushAvailability({
    hasKey: readPublicEnv().vapidPublicKey !== null,
    hasServiceWorker: 'serviceWorker' in navigator,
    hasPushManager: 'PushManager' in window,
    permission: 'Notification' in window ? Notification.permission : null,
    // iPadOS reports itself as a Mac, but a Mac has no touch points.
    isIos: /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1),
    isStandalone: runningStandalone(),
  });
}

/** `on` means this browser is subscribed *and* the subscription is saved for this guest session. */
export async function loadPushState(): Promise<PushState> {
  const state = availability();
  if (state !== 'available') return state;
  const registration = await navigator.serviceWorker.getRegistration();
  // No service worker (dev server, or it failed to install): nothing could show a notification.
  if (!registration) return 'unsupported';
  const key = readPublicEnv().vapidPublicKey;
  const subscription = await registration.pushManager.getSubscription();
  // A subscription made under a different VAPID key can never receive our sends.
  if (!key || !subscription || !sameApplicationServerKey(subscription.options.applicationServerKey, base64UrlToBytes(key)) || Notification.permission !== 'granted') {
    return 'available';
  }
  const { data, error } = await getSupabase('guest')
    .from('push_subscriptions')
    .select('id')
    .eq('endpoint', subscription.endpoint)
    .maybeSingle();
  if (error) throw error;
  return data ? 'on' : 'available';
}

/** Must be called from a tap: browsers only show the permission prompt after a user gesture. */
export async function enablePush(token: string): Promise<PushState> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'available';
  const key = readPublicEnv().vapidPublicKey;
  if (!key) return 'unsupported';
  const registration = await navigator.serviceWorker.ready;
  const applicationServerKey = base64UrlToBytes(key);
  let subscription = await registration.pushManager.getSubscription();
  if (subscription && !sameApplicationServerKey(subscription.options.applicationServerKey, applicationServerKey)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
  const { endpoint, keys } = subscription.toJSON();
  const p256dh = keys?.['p256dh'];
  const auth = keys?.['auth'];
  if (!endpoint || !p256dh || !auth) throw new Error('incomplete push subscription');
  const { error } = await getSupabase('guest').rpc('save_push_subscription', {
    p_endpoint: endpoint,
    p_p256dh: p256dh,
    p_auth: auth,
  });
  if (error) throw error;
  await pushTarget.save(paths.invite(token));
  return 'on';
}

/**
 * Removes this session's server row. The browser subscription is left in place, because
 * another invitation opened on the same phone may still be using it.
 */
export async function disablePush(): Promise<PushState> {
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  if (subscription) {
    const { error } = await getSupabase('guest').rpc('delete_push_subscription', { p_endpoint: subscription.endpoint });
    if (error) throw error;
  }
  return 'available';
}
