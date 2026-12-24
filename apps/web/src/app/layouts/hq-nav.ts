import { paths, type HqSection } from '../paths';

export interface HqNavItem {
  id: string;
  label: string;
  /** Second key of the `g` + key go-to shortcut. */
  key?: string;
  to: (projectId: string) => string;
}

function section(id: HqSection, label: string, key?: string): HqNavItem {
  return key
    ? { id, label, key, to: (projectId) => paths.hqProject(projectId, id) }
    : { id, label, to: (projectId) => paths.hqProject(projectId, id) };
}

/** The daily-driver modules. Vendors and Intake are org-level routes. */
export const HQ_PRIMARY_NAV: readonly HqNavItem[] = [
  section('overview', 'Overview', 'o'),
  { id: 'vendors', label: 'Vendors', key: 'v', to: () => paths.hqVendorDirectory() },
  section('quotes', 'Quotations', 'q'),
  section('budget', 'Budget', 'b'),
  section('tasks', 'Tasks', 't'),
  { id: 'intake', label: 'WhatsApp Intake', key: 'i', to: () => paths.hqIntake() },
  section('photos', 'Photos', 'p'),
  section('gifts', 'Gifts', 'g'),
];

export const HQ_MORE_NAV: readonly HqNavItem[] = [
  section('payments', 'Payments'),
  section('decisions', 'Decisions'),
  section('guests', 'Guests'),
  section('rsvp', 'RSVP'),
  section('events', 'Events'),
  section('announcements', 'Announcements'),
  section('games', 'Games'),
  section('wall', 'Live wall'),
  section('memories', 'Memories', 'm'),
  section('privacy', 'Privacy', 'y'),
  section('settings', 'Settings', 's'),
];

export const HQ_NAV: readonly HqNavItem[] = [...HQ_PRIMARY_NAV, ...HQ_MORE_NAV];

/** Resolve the second key of a `g` sequence to a destination, or null. */
export function shortcutTarget(key: string, projectId: string): string | null {
  const item = HQ_NAV.find((entry) => entry.key === key.toLowerCase());
  return item ? item.to(projectId) : null;
}

export interface HqArea {
  id: 'overview' | 'guests' | 'media' | 'money' | 'intake';
  label: string;
  /** One short word for the phone's bottom bar. */
  short: string;
  /** Item ids shown as this area's tabs; the area itself links to the first. */
  items: readonly string[];
}

export const HQ_AREAS: readonly HqArea[] = [
  { id: 'overview', label: 'Overview', short: 'Home', items: ['overview', 'settings'] },
  { id: 'guests', label: 'Guests', short: 'Guests', items: ['guests', 'rsvp', 'events', 'announcements', 'privacy'] },
  { id: 'media', label: 'Media & Wall', short: 'Media', items: ['photos', 'memories', 'wall', 'games'] },
  { id: 'money', label: 'Money & Gifts', short: 'Money', items: ['budget', 'quotes', 'payments', 'vendors', 'gifts'] },
  { id: 'intake', label: 'Intake & Tasks', short: 'Tasks', items: ['intake', 'tasks', 'decisions'] },
];

export function areaItems(area: HqArea): readonly HqNavItem[] {
  return area.items.flatMap((id) => HQ_NAV.find((item) => item.id === id) ?? []);
}

/** The area holding the open page: `/hq/vendors…`, `/hq/intake` or `/hq/p/:id/<section>…`. */
export function areaForPath(pathname: string): HqArea | undefined {
  const parts = pathname.split('/').filter(Boolean);
  const section = parts[1] === 'p' ? parts[3] : parts[1];
  return HQ_AREAS.find((area) => area.items.includes(section ?? ''));
}
