import type { InviteSection } from '@/app/paths';

/** What a walk-in (a guest who joined with the venue code) can open. The database enforces the same limits. */
export const WALK_IN_SECTIONS: readonly InviteSection[] = ['games', 'camera', 'wishes'];

export function sectionAllowed(section: InviteSection, walkIn: boolean): boolean {
  return !walkIn || WALK_IN_SECTIONS.includes(section);
}

export const WALK_IN_NAME_MAX = 30;

// Mirrors join_as_walk_in: no digits, markup, slashes, @ or control characters. Letters of any script pass.
const BAD_CHARS = /[0-9<>&"@/\\\u0000-\u001f\u007f]/;

export type NameCheck = { ok: true; first: string; initial: string } | { ok: false; message: string };

/** One first name and one letter, the same shape the wall already shows ("Priya S."). */
export function checkWalkInName(firstRaw: string, initialRaw: string): NameCheck {
  const first = firstRaw.trim();
  const initial = initialRaw.trim();
  if (first.length === 0) return { ok: false, message: 'Please enter your first name.' };
  if ([...first].length > WALK_IN_NAME_MAX) return { ok: false, message: 'That first name is a little long. Please shorten it.' };
  if (BAD_CHARS.test(first)) return { ok: false, message: 'Please use letters only in your name.' };
  if ([...initial].length !== 1) return { ok: false, message: 'Please add just one letter for your last name.' };
  if (BAD_CHARS.test(initial) || /\s/.test(initial)) return { ok: false, message: 'Please use a letter for your last name.' };
  return { ok: true, first, initial: initial.toLocaleUpperCase() };
}

export type JoinFailure = 'closed' | 'full' | 'busy' | 'already' | 'name' | 'retry';

/** SQLSTATEs raised by join_as_walk_in. Anything else (offline, 5xx) is worth retrying. */
export function classifyJoinError(error: unknown): JoinFailure {
  if (typeof error !== 'object' || error === null) return 'retry';
  const code = 'code' in error ? error.code : undefined;
  const message = 'message' in error && typeof error.message === 'string' ? error.message : '';
  if (code === '22023') return message.includes('first name') ? 'name' : 'closed';
  if (code === 'P0001') {
    if (message.includes('already signed in')) return 'already';
    if (message.includes('full')) return 'full';
    if (message.includes('joining right now')) return 'busy';
  }
  return 'retry';
}

export const JOIN_FAILURE_COPY: Record<JoinFailure, string> = {
  closed: 'This join link isn’t working any more. Please ask the family for the current one.',
  full: 'The family has reached the limit for joining this way. Please ask them to add you.',
  busy: 'Lots of people are joining right now. Please try again in a minute.',
  already: 'You’re already in on this device. Open your invitation link to carry on.',
  name: 'Please check your name and try again.',
  retry: 'We couldn’t reach the celebration. Check your connection and try again.',
};
