import { describe, expect, it } from 'vitest';
import { draftFromRow, validateTravelPayload, type TravelDraft } from './travel';

const tz = 'Asia/Kolkata';
const ids = { projectId: 'p', guestId: 'g' };
const draft: TravelDraft = {
  ...draftFromRow(null, tz),
  arrivalAt: '2027-04-28T10:00',
  departureAt: '2027-04-30T18:00',
  needsStay: true,
  checkIn: '2027-04-28',
  checkOut: '2027-04-30',
  rooms: 2,
};

describe('validateTravelPayload', () => {
  it('converts times from the project timezone', () => {
    expect(validateTravelPayload(draft, ids, tz)).toMatchObject({ ok: true, value: { arrival_at: '2027-04-28T04:30:00.000Z' } });
  });
  it('rejects departure before arrival', () => {
    expect(validateTravelPayload({ ...draft, departureAt: '2027-04-27T10:00' }, ids, tz).ok).toBe(false);
  });
  it('rejects check-out before check-in', () => {
    expect(validateTravelPayload({ ...draft, checkOut: '2027-04-27' }, ids, tz).ok).toBe(false);
  });
  it.each([0, 6, 1.5])('rejects rooms = %s', (rooms) => {
    expect(validateTravelPayload({ ...draft, rooms }, ids, tz).ok).toBe(false);
  });
  it('clears the stay fields when no stay is needed', () => {
    expect(validateTravelPayload({ ...draft, needsStay: false, rooms: 99 }, ids, tz)).toMatchObject({
      ok: true,
      value: { needs_stay: false, stay_check_in: null, stay_check_out: null, rooms: null },
    });
  });
  it('never sends HQ-only columns', () => {
    const smuggled = { ...draft, hq_hotel: 'Taj', travel_status: 'confirmed' };
    const result = validateTravelPayload(smuggled, ids, tz);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    for (const key of ['travel_status', 'hq_hotel', 'hq_room']) expect(result.value).not.toHaveProperty(key);
  });
  it('caps the note', () => {
    expect(validateTravelPayload({ ...draft, notes: 'x'.repeat(301) }, ids, tz).ok).toBe(false);
  });
});
