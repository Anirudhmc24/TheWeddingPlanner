import { describe, expect, it } from 'vitest';
import { choiceFromStatus, statusFromChoice, toRsvpUpsert, validateRsvpPayload, type RsvpDraft } from './rsvp';

const going: RsvpDraft = { choice: 'going', plusOnes: 0, dietary: 'veg', notes: '' };

describe('rsvp choice mapping', () => {
  it('maps the two guest choices to the enum', () => {
    expect(statusFromChoice('going')).toBe('attending');
    expect(statusFromChoice('not_going')).toBe('declined');
  });
  it('treats pending, maybe and no row as unanswered', () => {
    expect(choiceFromStatus('pending')).toBeNull();
    expect(choiceFromStatus('maybe')).toBeNull();
    expect(choiceFromStatus(undefined)).toBeNull();
    expect(choiceFromStatus('attending')).toBe('going');
  });
});

describe('validateRsvpPayload', () => {
  it('requires a choice', () => {
    expect(validateRsvpPayload({ ...going, choice: null }, 0).ok).toBe(false);
  });
  it('clears plus ones, dietary and notes when not going', () => {
    expect(validateRsvpPayload({ choice: 'not_going', plusOnes: 2, dietary: 'jain', notes: 'x' }, 2)).toEqual({
      ok: true,
      value: { choice: 'not_going', plusOnes: 0, dietary: null, notes: null },
    });
  });
  it('allows plus ones up to the allowance', () => {
    expect(validateRsvpPayload({ ...going, plusOnes: 2 }, 2).ok).toBe(true);
    expect(validateRsvpPayload({ ...going, plusOnes: 3 }, 2).ok).toBe(false);
    expect(validateRsvpPayload({ ...going, plusOnes: 1 }, 0).ok).toBe(false);
  });
  it.each([-1, 1.5, Number.NaN])('rejects plus ones = %s', (plusOnes) => {
    expect(validateRsvpPayload({ ...going, plusOnes }, 5).ok).toBe(false);
  });
  it('rejects a dietary value outside the enum', () => {
    const draft = { ...going, dietary: 'keto' } as unknown as RsvpDraft;
    expect(validateRsvpPayload(draft, 0).ok).toBe(false);
  });
  it('trims notes and enforces the 200 character cap', () => {
    expect(validateRsvpPayload({ ...going, notes: '  no nuts  ' }, 0)).toMatchObject({ value: { notes: 'no nuts' } });
    expect(validateRsvpPayload({ ...going, notes: 'x'.repeat(201) }, 0).ok).toBe(false);
  });
});

describe('toRsvpUpsert', () => {
  it('never includes server-stamped columns', () => {
    const row = toRsvpUpsert({ projectId: 'p', eventId: 'e', guestId: 'g' }, { choice: 'going', plusOnes: 1, dietary: null, notes: null });
    expect(row).toEqual({ project_id: 'p', event_id: 'e', guest_id: 'g', status: 'attending', plus_ones: 1, dietary: null, dietary_notes: null });
  });
});
