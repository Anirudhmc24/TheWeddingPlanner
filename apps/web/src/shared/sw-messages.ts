/**
 * The page asks a waiting service worker to take over. workbox-window (what
 * vite-plugin-pwa's registerSW uses) posts `{ type: 'SKIP_WAITING' }`. The bare string
 * is accepted too, so an older page build can still trigger an update.
 */
export function isSkipWaitingMessage(data: unknown): boolean {
  if (data === 'SKIP_WAITING') return true;
  return typeof data === 'object' && data !== null && 'type' in data && data.type === 'SKIP_WAITING';
}
