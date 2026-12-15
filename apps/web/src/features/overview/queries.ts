import { getSupabase } from '@/lib/supabase';
import type { Database } from '@/types/database';

export type HeadcountRow = Database['public']['Views']['v_catering_headcount']['Row'];

/** RSVP headcount per event (empty until guests respond, Phase 5). */
export async function loadHeadcount(projectId: string): Promise<HeadcountRow[]> {
  const { data, error } = await getSupabase('hq')
    .from('v_catering_headcount')
    .select('*')
    .eq('project_id', projectId)
    .order('starts_at');
  if (error) throw error;
  return data;
}
