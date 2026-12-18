import { INVITE_SECTIONS, isInviteSection, type InviteSection } from '@/app/paths';

export type InviteTabId = 'itinerary' | 'games' | 'camera' | 'photos' | 'gifts';

export interface InviteTab {
  id: InviteTabId;
  label: string;
  /** Where the tab links to. */
  section: InviteSection;
  /** Every section that keeps this tab highlighted. */
  covers: readonly InviteSection[];
}

/** Five one-word tabs (at most nine characters) so the bar never wraps at 360 px. */
export const INVITE_TABS: readonly InviteTab[] = [
  { id: 'itinerary', label: 'Itinerary', section: 'home', covers: ['home', 'schedule', 'rsvp', 'menu', 'travel'] },
  { id: 'games', label: 'Games', section: 'games', covers: ['games'] },
  { id: 'camera', label: 'Camera', section: 'camera', covers: ['camera'] },
  { id: 'photos', label: 'Photos', section: 'vault', covers: ['vault'] },
  { id: 'gifts', label: 'Wishes', section: 'gifts', covers: ['gifts', 'wishes'] },
];

/** `/invite/<token>[/<section>]` → section (unknown or missing → home). */
export function sectionFromPathname(pathname: string): InviteSection {
  const segment = pathname.split('/').filter(Boolean)[2] ?? 'home';
  return isInviteSection(segment) ? segment : 'home';
}

export function tabForSection(section: InviteSection): InviteTabId {
  const tab = INVITE_TABS.find((candidate) => candidate.covers.includes(section));
  return tab ? tab.id : 'itinerary';
}

export function allSectionsCovered(): boolean {
  return INVITE_SECTIONS.every((section) => INVITE_TABS.filter((tab) => tab.covers.includes(section)).length === 1);
}
