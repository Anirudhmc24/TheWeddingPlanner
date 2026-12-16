import { getSupabase } from '@/lib/supabase';
import type { Tables } from '@/types/database';

export type DisplayKeyRow = Pick<Tables<'display_keys'>, 'id' | 'label' | 'created_at' | 'revoked_at'>;
export type WishRow = Pick<Tables<'guest_wishes'>, 'id' | 'body' | 'wall_status' | 'created_at'>;

export async function listDisplayKeys(projectId: string): Promise<DisplayKeyRow[]> {
  const { data, error } = await getSupabase('hq')
    .from('display_keys')
    .select('id, label, created_at, revoked_at')
    .eq('project_id', projectId)
    .order('created_at');
  if (error) throw error;
  return data;
}

/** The plaintext key comes back exactly once. */
export async function issueDisplayKey(projectId: string, label: string): Promise<string> {
  const { data, error } = await getSupabase('hq').rpc('issue_display_key', { p_project_id: projectId, p_label: label });
  if (error) throw error;
  return data;
}

export async function revokeDisplayKey(id: string): Promise<void> {
  const { error } = await getSupabase('hq').from('display_keys').update({ revoked_at: new Date().toISOString() }).eq('id', id);
  if (error) throw error;
}

/** Only wishes whose author asked for them to be on the wall can be moderated onto it. */
export async function listWallWishes(projectId: string): Promise<WishRow[]> {
  const { data, error } = await getSupabase('hq')
    .from('guest_wishes')
    .select('id, body, wall_status, created_at')
    .eq('project_id', projectId)
    .eq('show_on_wall', true)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}

export async function setWishStatus(id: string, status: 'approved' | 'hidden'): Promise<void> {
  const { error } = await getSupabase('hq').from('guest_wishes').update({ wall_status: status }).eq('id', id);
  if (error) throw error;
}
