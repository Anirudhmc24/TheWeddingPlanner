import { getSupabase } from '@/lib/supabase';
import type { Database, TablesInsert } from '@/types/database';

/**
 * Append-only decisions log. This module deliberately exports NO update or delete:
 * the table has no UPDATE/DELETE policy and the privileges are revoked
 * (ARCHITECTURE §4.2), and the UI never offers either.
 */
export type DecisionRow = Database['public']['Tables']['decisions']['Row'];

export async function listDecisions(projectId: string): Promise<DecisionRow[]> {
  const { data, error } = await getSupabase('hq')
    .from('decisions')
    .select('*')
    .eq('project_id', projectId)
    .order('decided_on', { ascending: false })
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}

export async function addDecision(input: TablesInsert<'decisions'>): Promise<void> {
  const { error } = await getSupabase('hq').from('decisions').insert(input);
  if (error) throw error;
}
