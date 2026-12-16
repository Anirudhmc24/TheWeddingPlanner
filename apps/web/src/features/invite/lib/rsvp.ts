import type { Database, TablesInsert } from '@/types/database';

type RsvpStatus = Database['public']['Enums']['rsvp_status'];
export type Dietary = Database['public']['Enums']['dietary_pref'];

/** Guests answer with one of two choices; `maybe` and `pending` are HQ-only (migration 007). */
export type RsvpChoice = 'going' | 'not_going';

export const DIETARY_OPTIONS: ReadonlyArray<{ value: Dietary; label: string }> = [
  { value: 'veg', label: 'Vegetarian' },
  { value: 'non_veg', label: 'Non-veg' },
  { value: 'jain', label: 'Jain' },
  { value: 'vegan', label: 'Vegan' },
  { value: 'eggetarian', label: 'Eggetarian' },
  { value: 'other', label: 'Other' },
];

export const NOTES_MAX = 200;

export function choiceFromStatus(status: RsvpStatus | null | undefined): RsvpChoice | null {
  if (status === 'attending') return 'going';
  if (status === 'declined') return 'not_going';
  return null;
}

export function statusFromChoice(choice: RsvpChoice): RsvpStatus {
  return choice === 'going' ? 'attending' : 'declined';
}

export interface RsvpDraft {
  choice: RsvpChoice | null;
  plusOnes: number;
  dietary: Dietary | null;
  notes: string;
}

export interface RsvpPayload {
  choice: RsvpChoice;
  plusOnes: number;
  dietary: Dietary | null;
  notes: string | null;
}

export type RsvpValidation = { ok: true; value: RsvpPayload } | { ok: false; error: string };

export function validateRsvpPayload(draft: RsvpDraft, plusOnesAllowed: number): RsvpValidation {
  if (draft.choice !== 'going' && draft.choice !== 'not_going') {
    return { ok: false, error: 'Please let us know if you can come.' };
  }
  if (draft.choice === 'not_going') {
    return { ok: true, value: { choice: 'not_going', plusOnes: 0, dietary: null, notes: null } };
  }
  if (!Number.isInteger(draft.plusOnes) || draft.plusOnes < 0) {
    return { ok: false, error: 'Please choose how many guests are coming with you.' };
  }
  if (draft.plusOnes > plusOnesAllowed) {
    return {
      ok: false,
      error: plusOnesAllowed === 0 ? 'This invitation is for one person.' : `This invitation has room for ${plusOnesAllowed} more.`,
    };
  }
  if (draft.dietary !== null && !DIETARY_OPTIONS.some((o) => o.value === draft.dietary)) {
    return { ok: false, error: 'Please choose a meal preference from the list.' };
  }
  const notes = draft.notes.trim();
  if (notes.length > NOTES_MAX) return { ok: false, error: `Please keep the note under ${NOTES_MAX} characters.` };
  return { ok: true, value: { choice: 'going', plusOnes: draft.plusOnes, dietary: draft.dietary, notes: notes || null } };
}

export function toRsvpUpsert(
  ids: { projectId: string; eventId: string; guestId: string },
  payload: RsvpPayload,
): TablesInsert<'rsvps'> {
  return {
    project_id: ids.projectId,
    event_id: ids.eventId,
    guest_id: ids.guestId,
    status: statusFromChoice(payload.choice),
    plus_ones: payload.plusOnes,
    dietary: payload.dietary,
    dietary_notes: payload.notes,
  };
}
