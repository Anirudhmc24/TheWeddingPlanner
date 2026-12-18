import { getSupabase } from '@/lib/supabase';
import type { Tables, TablesInsert, TablesUpdate } from '@/types/database';
import type { ImportRow } from './lib/csv';

export type GuestRow = Tables<'guests'>;
export type HouseholdRow = Tables<'households'>;
export type InvitationRow = Pick<Tables<'event_invitations'>, 'event_id' | 'guest_id'>;
export type TravelRow = Tables<'guest_travel'>;
export type RsvpRow = Tables<'rsvps'>;
export type HeadcountRow = Tables<'v_catering_headcount'>;

export interface GuestBook {
  guests: GuestRow[];
  households: HouseholdRow[];
  invitations: InvitationRow[];
}

export async function loadGuestBook(projectId: string): Promise<GuestBook> {
  const supabase = getSupabase('hq');
  const [guests, households, invitations] = await Promise.all([
    supabase.from('guests').select('*').eq('project_id', projectId).order('full_name'),
    supabase.from('households').select('*').eq('project_id', projectId).order('name'),
    supabase.from('event_invitations').select('event_id, guest_id').eq('project_id', projectId),
  ]);
  if (guests.error) throw guests.error;
  if (households.error) throw households.error;
  if (invitations.error) throw invitations.error;
  return { guests: guests.data, households: households.data, invitations: invitations.data };
}

export async function createHousehold(row: TablesInsert<'households'>): Promise<void> {
  const { error } = await getSupabase('hq').from('households').insert(row);
  if (error) throw error;
}

export async function updateHousehold(id: string, patch: TablesUpdate<'households'>): Promise<void> {
  const { error } = await getSupabase('hq').from('households').update(patch).eq('id', id);
  if (error) throw error;
}

export async function createGuest(row: TablesInsert<'guests'>): Promise<void> {
  const { error } = await getSupabase('hq').from('guests').insert(row);
  if (error) throw error;
}

export async function updateGuest(id: string, patch: TablesUpdate<'guests'>): Promise<void> {
  const { error } = await getSupabase('hq').from('guests').update(patch).eq('id', id);
  if (error) throw error;
}

export async function deleteGuest(id: string): Promise<void> {
  const { error } = await getSupabase('hq').from('guests').delete().eq('id', id);
  if (error) throw error;
}

export async function setInvited(projectId: string, eventId: string, guestId: string, invited: boolean): Promise<void> {
  const table = getSupabase('hq').from('event_invitations');
  const { error } = invited
    ? await table.upsert({ project_id: projectId, event_id: eventId, guest_id: guestId }, { onConflict: 'event_id,guest_id', ignoreDuplicates: true })
    : await table.delete().eq('event_id', eventId).eq('guest_id', guestId);
  if (error) throw error;
}

/** The plaintext token comes back exactly once. It is never persisted or logged client-side. */
export async function issueInviteToken(guestId: string): Promise<string> {
  const { data, error } = await getSupabase('hq').rpc('issue_invite_token', { p_guest_id: guestId });
  if (error) throw error;
  return data;
}

/** Mints another link for the guest. Their existing links and signed-in devices keep working. */
export async function addInviteToken(guestId: string): Promise<string> {
  const { data, error } = await getSupabase('hq').rpc('add_invite_token', { p_guest_id: guestId });
  if (error) throw error;
  return data;
}

/**
 * Three batched inserts: missing households, guests, then invitations. If a later
 * one fails, the rows this import already created are removed again.
 */
export async function importGuests(
  projectId: string,
  rows: readonly ImportRow[],
  existing: readonly HouseholdRow[],
  eventIdBySlug: ReadonlyMap<string, string>,
): Promise<number> {
  const supabase = getSupabase('hq');
  const householdId = new Map(existing.map((h) => [h.name.trim().toLowerCase(), h.id]));
  const newHouseholds: Array<TablesInsert<'households'> & { id: string }> = [];
  for (const row of rows) {
    const key = row.household?.toLowerCase();
    if (!row.household || !key || householdId.has(key)) continue;
    const id = crypto.randomUUID();
    householdId.set(key, id);
    newHouseholds.push({ id, project_id: projectId, name: row.household, side: row.side });
  }

  const guests = rows.map((row) => ({
    id: crypto.randomUUID(),
    project_id: projectId,
    household_id: row.household ? (householdId.get(row.household.toLowerCase()) ?? null) : null,
    full_name: row.name,
    phone: row.phone,
    email: row.email,
    age_group: row.ageGroup,
    plus_ones_allowed: row.plusOnes,
  }));
  const invitations = rows.flatMap((row, i) =>
    row.eventSlugs.flatMap((slug) => {
      const eventId = eventIdBySlug.get(slug);
      const guest = guests[i];
      return eventId && guest ? [{ project_id: projectId, event_id: eventId, guest_id: guest.id }] : [];
    }),
  );

  if (newHouseholds.length > 0) {
    const { error } = await supabase.from('households').insert(newHouseholds);
    if (error) throw error;
  }
  try {
    if (guests.length > 0) {
      const { error } = await supabase.from('guests').insert(guests);
      if (error) throw error;
    }
    if (invitations.length > 0) {
      const { error } = await supabase.from('event_invitations').insert(invitations);
      if (error) throw error;
    }
  } catch (failure) {
    const removedGuests = await supabase.from('guests').delete().in('id', guests.map((g) => g.id));
    const removedHouseholds = await supabase.from('households').delete().in('id', newHouseholds.map((h) => h.id));
    if (removedGuests.error || removedHouseholds.error) {
      throw new Error('The import failed part-way and could not be fully undone. Check the guest list before importing again.');
    }
    throw failure;
  }
  return guests.length;
}

export async function listTravel(projectId: string): Promise<TravelRow[]> {
  const { data, error } = await getSupabase('hq').from('guest_travel').select('*').eq('project_id', projectId).order('created_at');
  if (error) throw error;
  return data;
}

export async function updateTravel(
  id: string,
  patch: Pick<TablesUpdate<'guest_travel'>, 'travel_status' | 'hq_hotel' | 'hq_room'>,
): Promise<void> {
  const { error } = await getSupabase('hq').from('guest_travel').update(patch).eq('id', id);
  if (error) throw error;
}

export function subscribeToTravel(projectId: string, onChange: () => void): () => void {
  const supabase = getSupabase('hq');
  const channel = supabase
    .channel(`hq-travel-${projectId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'guest_travel', filter: `project_id=eq.${projectId}` }, onChange)
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}

export async function loadRsvpBoard(projectId: string): Promise<{ headcount: HeadcountRow[]; rsvps: RsvpRow[] }> {
  const supabase = getSupabase('hq');
  const [headcount, rsvps] = await Promise.all([
    supabase.from('v_catering_headcount').select('*').eq('project_id', projectId).order('starts_at'),
    supabase.from('rsvps').select('*').eq('project_id', projectId),
  ]);
  if (headcount.error) throw headcount.error;
  if (rsvps.error) throw rsvps.error;
  return { headcount: headcount.data, rsvps: rsvps.data };
}

export function subscribeToRsvps(projectId: string, onChange: () => void): () => void {
  const supabase = getSupabase('hq');
  const channel = supabase
    .channel(`hq-rsvps-${projectId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'rsvps', filter: `project_id=eq.${projectId}` }, onChange)
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}

export type JoinSettings = Pick<Tables<'project_join_links'>, 'enabled' | 'max_walk_ins' | 'rotated_at'>;

/** The hash column is never selected (and the database would refuse it). */
export async function fetchJoinSettings(projectId: string): Promise<JoinSettings | null> {
  const { data, error } = await getSupabase('hq')
    .from('project_join_links')
    .select('enabled, max_walk_ins, rotated_at')
    .eq('project_id', projectId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/**
 * Switches walk-in joining on or off, sets the cap, and (first use or `rotate`) mints a new code.
 * The code comes back exactly once, only when one was minted; it is never persisted client-side.
 */
export async function setWalkInJoin(
  projectId: string,
  settings: { enabled: boolean; cap: number; rotate: boolean },
): Promise<string | null> {
  const { data, error } = await getSupabase('hq').rpc('set_walk_in_join', {
    p_project: projectId,
    p_enabled: settings.enabled,
    p_cap: settings.cap,
    p_rotate: settings.rotate,
  });
  if (error) throw error;
  return data;
}

/** Turns a walk-in into a full guest (RSVP, gifts and the rest). Only HQ editors can write this. */
export async function promoteWalkIn(guestId: string): Promise<void> {
  const { error } = await getSupabase('hq').from('guests').update({ self_joined_at: null }).eq('id', guestId);
  if (error) throw error;
}
