import { INVITE_SECTIONS, isInviteSection, type InviteSection } from '@/app/paths';

export type InviteTabId = 'home' | 'rsvp' | 'games' | 'camera' | 'vault' | 'gifts' | 'wishes';

export interface InviteTab {
  id: InviteTabId;
  label: string;
  /** Where the tab links to. */
  section: InviteSection;
  /** Every section that keeps this tab highlighted. */
  covers: readonly InviteSection[];
}

/** Five one-word tabs (at most nine characters) so the bar never wraps at 360 px. Games sit under Home. */
export const INVITE_TABS: readonly InviteTab[] = [
  { id: 'home', label: 'Home', section: 'home', covers: ['home', 'schedule', 'menu', 'travel', 'games'] },
  { id: 'rsvp', label: 'RSVP', section: 'rsvp', covers: ['rsvp'] },
  { id: 'camera', label: 'Camera', section: 'camera', covers: ['camera'] },
  { id: 'vault', label: 'Vault', section: 'vault', covers: ['vault'] },
  { id: 'gifts', label: 'Gifts', section: 'gifts', covers: ['gifts', 'wishes'] },
];

/** A walk-in's bar: the three things they can do. The database enforces the same limits. */
export const WALK_IN_TABS: readonly InviteTab[] = [
  { id: 'games', label: 'Games', section: 'games', covers: ['games'] },
  { id: 'camera', label: 'Camera', section: 'camera', covers: ['camera'] },
  { id: 'wishes', label: 'Wishes', section: 'wishes', covers: ['wishes'] },
];

export function tabsFor(walkIn: boolean): readonly InviteTab[] {
  return walkIn ? WALK_IN_TABS : INVITE_TABS;
}

/** `/invite/<token>[/<section>]` → section (unknown or missing → home). */
export function sectionFromPathname(pathname: string): InviteSection {
  const segment = pathname.split('/').filter(Boolean)[2] ?? 'home';
  return isInviteSection(segment) ? segment : 'home';
}

export function tabForSection(section: InviteSection, tabs: readonly InviteTab[] = INVITE_TABS): InviteTabId {
  const tab = tabs.find((candidate) => candidate.covers.includes(section));
  return tab ? tab.id : (tabs[0]?.id ?? 'home');
}

export function allSectionsCovered(): boolean {
  return INVITE_SECTIONS.every((section) => INVITE_TABS.filter((tab) => tab.covers.includes(section)).length === 1);
}
