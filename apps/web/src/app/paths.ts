/**
 * Route contract — the single source of truth for every URL in the app.
 * Components build links ONLY through these helpers (see ARCHITECTURE.md §3).
 */

export const HQ_SECTIONS = [
  'overview',
  'vendors',
  'quotes',
  'intake',
  'payments',
  'budget',
  'tasks',
  'decisions',
  'guests',
  'rsvp',
  'events',
  'announcements',
  'games',
  'wall',
  'memories',
  'photos',
  'privacy',
  'gifts',
  'settings',
] as const;
export type HqSection = (typeof HQ_SECTIONS)[number];

export const INVITE_SECTIONS = [
  'home',
  'schedule',
  'rsvp',
  'travel',
  'menu',
  'games',
  'camera',
  'vault',
  'gifts',
  'wishes',
] as const;
export type InviteSection = (typeof INVITE_SECTIONS)[number];

/** Invite tokens are base64url, 22–128 chars (issue_invite_token emits 43). */
const INVITE_TOKEN_RE = /^[A-Za-z0-9_-]{22,128}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;

export function isPlausibleInviteToken(token: string): boolean {
  return INVITE_TOKEN_RE.test(token);
}

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export function isProjectSlug(value: string): boolean {
  return SLUG_RE.test(value);
}

export function isHqSection(value: string): value is HqSection {
  return (HQ_SECTIONS as readonly string[]).includes(value);
}

export function isInviteSection(value: string): value is InviteSection {
  return (INVITE_SECTIONS as readonly string[]).includes(value);
}

/**
 * Post-login redirect targets must stay inside the HQ app. Returns the value only
 * if it is a same-origin `/hq…` path (never `//host`, backslashes or control
 * characters) and not the login page itself; otherwise null.
 */
export function safeNext(value: string | null | undefined): string | null {
  if (!value) return null;
  if (!/^\/hq(?:[/?#]|$)/.test(value)) return null;
  if (/^\/hq\/login(?:[/?#]|$)/.test(value)) return null;
  if (value.includes('//') || value.includes('\\')) return null;
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  return value;
}

export const paths = {
  hqRoot: () => '/hq',
  hqLogin: (next?: string) => {
    const safe = safeNext(next);
    return safe ? `/hq/login?next=${encodeURIComponent(safe)}` : '/hq/login';
  },
  hqIntake: () => '/hq/intake',
  hqProject: (projectId: string, section: HqSection = 'overview') =>
    `/hq/p/${encodeURIComponent(projectId)}/${section}`,
  hqVendorDirectory: () => '/hq/vendors',
  hqVendor: (vendorId: string) => `/hq/vendors/${encodeURIComponent(vendorId)}`,
  hqQuote: (projectId: string, quoteId: string) =>
    `/hq/p/${encodeURIComponent(projectId)}/quotes/${encodeURIComponent(quoteId)}`,
  hqQuoteCompare: (projectId: string, quoteIds: readonly string[] = []) => {
    const base = `/hq/p/${encodeURIComponent(projectId)}/quotes/compare`;
    return quoteIds.length ? `${base}?q=${quoteIds.map(encodeURIComponent).join(',')}` : base;
  },
  hqIntakeShared: () => '/hq/intake?shared=1',
  invite: (token: string, section: InviteSection = 'home') =>
    section === 'home'
      ? `/invite/${encodeURIComponent(token)}`
      : `/invite/${encodeURIComponent(token)}/${section}`,
  /** Where the installed guest app starts; it forwards to the last invitation opened on the device. */
  inviteOpen: () => '/invite/open',
  /** The venue QR: a walk-in joins here with the project's join code. */
  join: (code: string) => `/join/${encodeURIComponent(code)}`,
  tv: (projectSlug: string, displayKey?: string) =>
    `/e/${encodeURIComponent(projectSlug)}/tv${displayKey ? `?k=${encodeURIComponent(displayKey)}` : ''}`,
} as const;
