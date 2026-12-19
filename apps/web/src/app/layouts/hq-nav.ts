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
