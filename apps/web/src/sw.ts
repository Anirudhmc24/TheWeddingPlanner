/// <reference lib="webworker" />
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { payloadFromFormData, shareInbox } from './shared/share-inbox';

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null } | string>;
};

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

// Offline app shell: any page navigation (deep links under /hq, /invite, /e/…)
// is answered with the precached index.html and the SPA router takes over.
registerRoute(new NavigationRoute(createHandlerBoundToURL('index.html')));

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') void self.skipWaiting();
});

// Control open pages right after activation, so the very first visit already works offline.
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// --- Android Web Share Target (manifest.share_target → POST /share-target) ---
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'POST' || url.pathname !== '/share-target') return;
  event.respondWith(
    (async () => {
      try {
        const form = await event.request.formData();
        await shareInbox.put(payloadFromFormData(form, crypto.randomUUID(), new Date()));
        return Response.redirect('/hq/intake?shared=1', 303);
      } catch {
        return Response.redirect('/hq/intake?shared=error', 303);
      }
    })(),
  );
});

// --- Web Push (announcements) ---
interface PushPayload {
  title: string;
  body?: string;
  url?: string;
  tag?: string;
}

self.addEventListener('push', (event) => {
  let data: PushPayload = { title: 'Update' };
  try {
    data = { ...data, ...(event.data?.json() as Partial<PushPayload>) };
  } catch {
    data.body = event.data?.text() ?? '';
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body ?? '',
      tag: data.tag ?? 'announcement',
      icon: '/icons/icon.svg',
      data: { url: data.url ?? '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data as { url?: string } | null)?.url ?? '/';
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const existing = windows.find((w) => new URL(w.url).pathname === target);
      if (existing) return existing.focus();
      return self.clients.openWindow(target);
    })(),
  );
});
