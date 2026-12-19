import type { GiftProgressRow } from '@/features/gifts/lib/progress';
import type { GuestMethod } from '@/features/gifts/lib/pledge';
import { toDbNumber } from '@/lib/money';
import { getSupabase } from '@/lib/supabase';
import type { Database } from '@/types/database';

export type MyPledge = Pick<
  Database['public']['Tables']['gift_pledges']['Row'],
  'id' | 'amount' | 'display_name' | 'experience_id' | 'method' | 'status' | 'pledged_at'
>;

/** Percentages and blessing counts only. Guests have no read of experiences or other guests' pledges. */
export async function fetchGiftProgress(projectId: string): Promise<GiftProgressRow[]> {
  const { data, error } = await getSupabase('guest').rpc('gift_progress', { p_project: projectId });
  if (error) throw error;
  return data;
}

export async function fetchMyPledges(guestId: string): Promise<MyPledge[]> {
  const { data, error } = await getSupabase('guest')
    .from('gift_pledges')
    .select('id, amount, display_name, experience_id, method, status, pledged_at')
    .eq('guest_id', guestId)
    .order('pledged_at', { ascending: false });
  if (error) throw error;
  return data;
}

/** The status is not sent: the database always records `pledged`, whatever a client says. */
export async function insertPledge(input: {
  projectId: string;
  guestId: string;
  experienceId: string | null;
  amount: string;
  name: string;
  method: GuestMethod;
}): Promise<void> {
  const { error } = await getSupabase('guest').from('gift_pledges').insert({
    project_id: input.projectId,
    guest_id: input.guestId,
    experience_id: input.experienceId,
    amount: toDbNumber(input.amount),
    display_name: input.name,
    method: input.method,
  });
  if (error) throw error;
}
