// Pure helpers for push-send. No Deno APIs, so Vitest covers them from apps/web.

const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/,
];

/** Second line of defence behind the check constraint in 016: we POST to this URL. */
export function isAllowedEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  return url.protocol === 'https:' && !url.port && !url.username && !url.password &&
    PUSH_HOSTS.some((host) => host.test(url.hostname));
}

function clip(text: string, max: number): string {
  const chars = Array.from(text.trim());
  return chars.length <= max ? chars.join('') : `${chars.slice(0, max - 1).join('')}…`;
}

/** What the service worker receives. No URL: the server doesn't know a guest's invite token. */
export function notificationPayload(row: { id: string; title: string; body: string | null }): string {
  return JSON.stringify({ title: clip(row.title, 120), body: clip(row.body ?? '', 400), tag: row.id });
}
