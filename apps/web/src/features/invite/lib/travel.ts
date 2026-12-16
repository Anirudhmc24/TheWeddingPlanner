import { isoToZonedInput, zonedInputToIso } from '@/lib/zoned';
import type { Database, Tables, TablesInsert } from '@/types/database';

type TravelMode = Database['public']['Enums']['travel_mode'];
type TravelRow = Tables<'guest_travel'>;

/** What a guest may send. HQ-only columns are absent by construction. */
export type TravelUpsert = Omit<
  TablesInsert<'guest_travel'>,
  'id' | 'travel_status' | 'hq_hotel' | 'hq_room' | 'created_at' | 'updated_at'
>;

export const TRAVEL_MODES: ReadonlyArray<{ value: TravelMode; label: string }> = [
  { value: 'flight', label: 'Flight' },
  { value: 'train', label: 'Train' },
  { value: 'road', label: 'By road' },
  { value: 'other', label: 'Other' },
];

export interface TravelDraft {
  arrivalAt: string;
  arrivalMode: TravelMode | '';
  arrivalRef: string;
  pickupNeeded: boolean;
  departureAt: string;
  departureMode: TravelMode | '';
  departureRef: string;
  dropNeeded: boolean;
  needsStay: boolean;
  checkIn: string;
  checkOut: string;
  rooms: number;
  notes: string;
}

export function draftFromRow(row: TravelRow | null, timezone: string): TravelDraft {
  return {
    arrivalAt: isoToZonedInput(row?.arrival_at, timezone),
    arrivalMode: row?.arrival_mode ?? '',
    arrivalRef: row?.arrival_ref ?? '',
    pickupNeeded: row?.pickup_needed ?? false,
    departureAt: isoToZonedInput(row?.departure_at, timezone),
    departureMode: row?.departure_mode ?? '',
    departureRef: row?.departure_ref ?? '',
    dropNeeded: row?.drop_needed ?? false,
    needsStay: row?.needs_stay ?? false,
    checkIn: row?.stay_check_in ?? '',
    checkOut: row?.stay_check_out ?? '',
    rooms: row?.rooms ?? 1,
    notes: row?.guest_notes ?? '',
  };
}

export type TravelValidation = { ok: true; value: TravelUpsert } | { ok: false; error: string };

export function validateTravelPayload(
  draft: TravelDraft,
  ids: { projectId: string; guestId: string },
  timezone: string,
): TravelValidation {
  const arrival = zonedInputToIso(draft.arrivalAt, timezone);
  const departure = zonedInputToIso(draft.departureAt, timezone);
  if (arrival && departure && departure < arrival) return { ok: false, error: 'Departure can’t be before arrival.' };
  if (draft.needsStay) {
    if (draft.checkIn && draft.checkOut && draft.checkOut < draft.checkIn) {
      return { ok: false, error: 'Check-out can’t be before check-in.' };
    }
    if (!Number.isInteger(draft.rooms) || draft.rooms < 1 || draft.rooms > 5) {
      return { ok: false, error: 'Please choose between 1 and 5 rooms.' };
    }
  }
  const arrivalRef = draft.arrivalRef.trim();
  const departureRef = draft.departureRef.trim();
  if (arrivalRef.length > 80 || departureRef.length > 80) {
    return { ok: false, error: 'Please keep flight or train details under 80 characters.' };
  }
  const notes = draft.notes.trim();
  if (notes.length > 300) return { ok: false, error: 'Please keep the note under 300 characters.' };

  // Built field by field: nothing HQ-only can ride along from a loaded row.
  return {
    ok: true,
    value: {
      project_id: ids.projectId,
      guest_id: ids.guestId,
      arrival_at: arrival,
      arrival_mode: draft.arrivalMode || null,
      arrival_ref: arrivalRef || null,
      pickup_needed: draft.pickupNeeded,
      departure_at: departure,
      departure_mode: draft.departureMode || null,
      departure_ref: departureRef || null,
      drop_needed: draft.dropNeeded,
      needs_stay: draft.needsStay,
      stay_check_in: draft.needsStay ? draft.checkIn || null : null,
      stay_check_out: draft.needsStay ? draft.checkOut || null : null,
      rooms: draft.needsStay ? draft.rooms : null,
      guest_notes: notes || null,
    },
  };
}
