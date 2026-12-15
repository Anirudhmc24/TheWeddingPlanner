import { getSupabase } from '@/lib/supabase';
import type { Database } from '@/types/database';
import { InvalidInviteError } from './lib/claim';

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

export async function fetchGuestProject(projectId: string): Promise<GuestProject> {
  const { data, error } = await getSupabase('guest')
    .from('projects')
    .select('id, name, slug, starts_on, ends_on, timezone, brand_config')
    .eq('id', projectId)
    .single();
  if (error) throw error;
  return data;
}
