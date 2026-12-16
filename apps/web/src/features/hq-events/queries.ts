import { getSupabase } from '@/lib/supabase';
import type { Tables, TablesInsert } from '@/types/database';

export type EventRow = Tables<'events'>;
export type VenueRow = Tables<'venues'>;

export async function listEvents(projectId: string): Promise<EventRow[]> {
  const { data, error } = await getSupabase('hq')
    .from('events')
    .select('*')
    .eq('project_id', projectId)
    .order('starts_at')
    .order('sort');
  if (error) throw error;
  return data;
}

export async function listVenues(projectId: string): Promise<VenueRow[]> {
  const { data, error } = await getSupabase('hq').from('venues').select('*').eq('project_id', projectId).order('name');
  if (error) throw error;
  return data;
}

/** Inserts when `id` is null, otherwise updates that row. */
export async function saveEvent(id: string | null, row: TablesInsert<'events'>): Promise<void> {
  const table = getSupabase('hq').from('events');
  const { error } = id ? await table.update(row).eq('id', id) : await table.insert(row);
  if (error) throw error;
}

export async function deleteEvent(id: string): Promise<void> {
  const { error } = await getSupabase('hq').from('events').delete().eq('id', id);
  if (error) throw error;
}

export async function saveVenue(id: string | null, row: TablesInsert<'venues'>): Promise<void> {
  const table = getSupabase('hq').from('venues');
  const { error } = id ? await table.update(row).eq('id', id) : await table.insert(row);
  if (error) throw error;
}

export async function deleteVenue(id: string): Promise<void> {
  const { error } = await getSupabase('hq').from('venues').delete().eq('id', id);
  if (error) throw error;
}
