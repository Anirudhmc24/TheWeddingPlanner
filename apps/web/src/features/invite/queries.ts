import { getSupabase } from '@/lib/supabase';
import type { Database, TablesInsert } from '@/types/database';
import { InvalidInviteError } from './lib/claim';
import type { GuestAnnouncement } from './lib/announcements';
import type { TravelUpsert } from './lib/travel';

export interface InviteClaim {
  guestId: string;
  householdId: string | null;
  projectId: string;
  projectSlug: string;
}

export type GuestProject = Pick<
  Database['public']['Tables']['projects']['Row'],
  'id' | 'name' | 'slug' | 'starts_on' | 'ends_on' | 'timezone' | 'brand_config'
>;

/**
 * Guests are anonymous Supabase users. Reuse the stored session when there is one;
 * otherwise create it. Uses the isolated `guest` client, never the HQ session.
 */
export async function ensureAnonymousSession(): Promise<void> {
  const supabase = getSupabase('guest');
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (data.session) return;
  const { error: signInError } = await supabase.auth.signInAnonymously();
  if (signInError) throw signInError;
}

/** Binds this device's anonymous user to the guest that owns the token. */
export async function claimInvite(token: string): Promise<InviteClaim> {
  const { data, error } = await getSupabase('guest').rpc('claim_invite', { p_token: token });
  if (error) throw error;
  const row = data[0];
  if (!row) throw new InvalidInviteError();
  return {
    guestId: row.guest_id,
    householdId: row.household_id,
    projectId: row.project_id,
    projectSlug: row.project_slug,
  };
}

/** Joins with the venue code. The personal invite token comes back once; keep it only in the URL and the device. */
export async function joinAsWalkIn(code: string, first: string, initial: string): Promise<string> {
  const { data, error } = await getSupabase('guest').rpc('join_as_walk_in', {
    p_code: code,
    p_first: first,
    p_initial: initial,
  });
  if (error) throw error;
  return data;
}

export interface GuestAccess {
  walkIn: boolean;
}

/** Whether this guest joined with the venue code (and so sees Games, Camera and Wishes only). */
export async function fetchGuestAccess(): Promise<GuestAccess> {
  const { data, error } = await getSupabase('guest').rpc('my_guest_access');
  if (error) throw error;
  const row = data[0];
  return { walkIn: row?.walk_in === true };
}

export async function fetchGuestProject(projectId: string): Promise<GuestProject> {
  const { data, error } = await getSupabase('guest')
    .from('projects')
    .select('id, name, slug, starts_on, ends_on, timezone, brand_config')
    .eq('id', projectId)
    .single();
  if (error) throw error;
  return data;
}

export interface ScheduledEvent {
  id: string;
  name: string;
  description: string | null;
  dress_code: string | null;
  starts_at: string;
  ends_at: string | null;
  sort: number;
  is_public: boolean;
  venue: { name: string; address: string | null; maps_url: string | null } | null;
}

export type HouseholdMember = Database['public']['Functions']['my_household']['Returns'][number];
export type GuestRsvp = Pick<
  Database['public']['Tables']['rsvps']['Row'],
  'event_id' | 'guest_id' | 'status' | 'plus_ones' | 'dietary' | 'dietary_notes'
>;
export type GuestTravel = Database['public']['Tables']['guest_travel']['Row'];
export type GuestWish = Pick<
  Database['public']['Tables']['guest_wishes']['Row'],
  'id' | 'body' | 'show_on_wall' | 'wall_status' | 'created_at'
>;

/** Names and allowances only: guests have no read access to the `guests` table itself. */
export async function fetchMyHousehold(): Promise<HouseholdMember[]> {
  const { data, error } = await getSupabase('guest').rpc('my_household');
  if (error) throw error;
  return data;
}

/** RLS returns public events plus the invitation-only events this household is invited to. */
export async function fetchSchedule(projectId: string): Promise<ScheduledEvent[]> {
  const { data, error } = await getSupabase('guest')
    .from('events')
    .select('id, name, description, dress_code, starts_at, ends_at, sort, is_public, venue:venues(name, address, maps_url)')
    .eq('project_id', projectId)
    .order('starts_at')
    .order('sort');
  if (error) throw error;
  return data;
}

export async function fetchMyInvitations(projectId: string): Promise<Array<{ event_id: string; guest_id: string }>> {
  const { data, error } = await getSupabase('guest')
    .from('event_invitations')
    .select('event_id, guest_id')
    .eq('project_id', projectId);
  if (error) throw error;
  return data;
}

export async function fetchMyRsvps(projectId: string): Promise<GuestRsvp[]> {
  const { data, error } = await getSupabase('guest')
    .from('rsvps')
    .select('event_id, guest_id, status, plus_ones, dietary, dietary_notes')
    .eq('project_id', projectId);
  if (error) throw error;
  return data;
}

export async function upsertRsvp(row: TablesInsert<'rsvps'>): Promise<void> {
  const { error } = await getSupabase('guest').from('rsvps').upsert(row, { onConflict: 'event_id,guest_id' });
  if (error) throw error;
}

export async function fetchMyTravel(projectId: string): Promise<GuestTravel[]> {
  const { data, error } = await getSupabase('guest').from('guest_travel').select('*').eq('project_id', projectId);
  if (error) throw error;
  return data;
}

export async function upsertTravel(row: TravelUpsert): Promise<GuestTravel> {
  const { data, error } = await getSupabase('guest')
    .from('guest_travel')
    .upsert(row, { onConflict: 'guest_id' })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export interface GuestMenu {
  id: string;
  title: string;
  notes: string | null;
  event_id: string;
  menu_items: Array<{ id: string; name: string; description: string | null; sort: number }>;
}

export async function fetchMenus(projectId: string): Promise<GuestMenu[]> {
  const { data, error } = await getSupabase('guest')
    .from('menus')
    .select('id, title, notes, event_id, menu_items(id, name, description, sort)')
    .eq('project_id', projectId);
  if (error) throw error;
  return data;
}

export interface UpiCard {
  upiId: string | null;
  payeeName: string | null;
}

export async function fetchUpiCard(projectId: string): Promise<UpiCard> {
  const { data, error } = await getSupabase('guest')
    .from('projects')
    .select('upi_id, upi_payee_name')
    .eq('id', projectId)
    .single();
  if (error) throw error;
  return { upiId: data.upi_id, payeeName: data.upi_payee_name };
}

/** Other guests' approved wishes are readable too, so "mine" is filtered explicitly. */
export async function fetchMyWishes(guestId: string): Promise<GuestWish[]> {
  const { data, error } = await getSupabase('guest')
    .from('guest_wishes')
    .select('id, body, show_on_wall, wall_status, created_at')
    .eq('guest_id', guestId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}

export async function insertWish(input: { projectId: string; guestId: string; body: string; showOnWall: boolean }): Promise<void> {
  const { error } = await getSupabase('guest')
    .from('guest_wishes')
    .insert({ project_id: input.projectId, guest_id: input.guestId, body: input.body, show_on_wall: input.showOnWall });
  if (error) throw error;
}

/** RLS returns published, unexpired announcements for everyone or for events this household can see. */
export async function fetchAnnouncements(projectId: string): Promise<GuestAnnouncement[]> {
  const { data, error } = await getSupabase('guest')
    .from('announcements')
    .select('id, kind, title, body, published_at, expires_at')
    .eq('project_id', projectId)
    .order('published_at', { ascending: false })
    .limit(20);
  if (error) throw error;
  return data;
}

/** Calls `onChange` when an announcement this guest may read is inserted or updated. Returns the unsubscribe function. */
export function subscribeToAnnouncements(projectId: string, onChange: () => void): () => void {
  const supabase = getSupabase('guest');
  const channel = supabase
    .channel(`guest-announcements-${projectId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'announcements', filter: `project_id=eq.${projectId}` }, onChange)
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}
