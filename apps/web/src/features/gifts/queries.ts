import { toDbNumber } from '@/lib/money';
import { getSupabase } from '@/lib/supabase';
import type { Database } from '@/types/database';
import type { PledgeStatus } from './lib/pledge';
import type { GiftProgressRow } from './lib/progress';
import type { PledgeRow } from './lib/reconcile';

type Tables = Database['public']['Tables'];
export type Experience = Tables['gift_experiences']['Row'];
export type PaymentMethod = Database['public']['Enums']['payment_method'];
export type WishRow = Pick<Tables['guest_wishes']['Row'], 'id' | 'body' | 'show_on_wall' | 'wall_status' | 'created_at'> & { guestName: string | null };

export interface GiftRetention {
  anonymiseAt: string | null;
  purgeEnabled: boolean;
  pledgesWithNames: number;
}

/** Percentages and counts only: every HQ member, viewers included, may read this. */
export async function fetchProgress(projectId: string): Promise<GiftProgressRow[]> {
  const { data, error } = await getSupabase('hq').rpc('gift_progress', { p_project: projectId });
  if (error) throw error;
  return data;
}

/** Rupee targets and totals: editors only. RLS returns nothing to a viewer, and `enabled` keeps us from asking. */
export async function fetchExperiences(projectId: string, enabled: boolean): Promise<Experience[]> {
  if (!enabled) return [];
  const { data, error } = await getSupabase('hq').from('gift_experiences').select('*').eq('project_id', projectId).order('sort').order('created_at');
  if (error) throw error;
  return data;
}

export interface ExperienceInput {
  title: string;
  description: string;
  /** Rupees as typed; empty means no target. */
  target: string;
  sort: number;
  active: boolean;
}

function experienceRow(input: ExperienceInput) {
  const target = input.target.trim();
  return {
    title: input.title.trim(),
    description: input.description.trim() || null,
    target_amount: target ? toDbNumber(target) : null,
    sort: input.sort,
    is_active: input.active,
  };
}

export async function createExperience(projectId: string, input: ExperienceInput): Promise<void> {
  const { error } = await getSupabase('hq').from('gift_experiences').insert({ project_id: projectId, ...experienceRow(input) });
  if (error) throw error;
}

export async function updateExperience(id: string, input: ExperienceInput): Promise<void> {
  const { error } = await getSupabase('hq').from('gift_experiences').update(experienceRow(input)).eq('id', id);
  if (error) throw error;
}

const PLEDGE_COLUMNS =
  'id, amount, display_name, method, status, pledged_at, bank_reference, thank_you_sent_at, reconciled_at, anonymised_at, guest_id, experience_id, guests(full_name, phone), gift_experiences(title)';

/** Names and rupee amounts: editors only (the database refuses anyone else; a viewer's call returns before any request). */
export async function fetchPledges(projectId: string, enabled: boolean): Promise<PledgeRow[]> {
  if (!enabled) return [];
  const { data, error } = await getSupabase('hq').from('gift_pledges').select(PLEDGE_COLUMNS).eq('project_id', projectId).order('pledged_at', { ascending: false });
  if (error) throw error;
  return data.map(({ guests, gift_experiences, ...row }) => ({
    ...row,
    guestName: guests?.full_name ?? null,
    guestPhone: guests?.phone ?? null,
    experienceTitle: gift_experiences?.title ?? null,
  }));
}

export async function setPledgeStatus(id: string, status: PledgeStatus): Promise<void> {
  const { error } = await getSupabase('hq').from('gift_pledges').update({ status }).eq('id', id);
  if (error) throw error;
}

export async function setBankReference(id: string, reference: string): Promise<void> {
  const { error } = await getSupabase('hq').from('gift_pledges').update({ bank_reference: reference.trim() || null }).eq('id', id);
  if (error) throw error;
}

/** The server stamps the time when a thank-you is marked and keeps the first time. */
export async function markThanked(ids: readonly string[], thanked: boolean): Promise<void> {
  if (ids.length === 0) return;
  const { error } = await getSupabase('hq')
    .from('gift_pledges')
    .update({ thank_you_sent_at: thanked ? new Date().toISOString() : null })
    .in('id', [...ids]);
  if (error) throw error;
}

/** Agency staff only; the database refuses everyone else. Others mark a pledge cancelled. */
export async function deletePledge(id: string): Promise<void> {
  const { error } = await getSupabase('hq').from('gift_pledges').delete().eq('id', id);
  if (error) throw error;
}

export interface RecordedGift {
  name: string;
  amount: string;
  method: PaymentMethod;
  experienceId: string | null;
  received: boolean;
}

/** A gift handed over in person or paid outside the app. */
export async function recordGift(projectId: string, gift: RecordedGift): Promise<void> {
  const { error } = await getSupabase('hq').from('gift_pledges').insert({
    project_id: projectId,
    display_name: gift.name.trim() || null,
    amount: toDbNumber(gift.amount),
    method: gift.method,
    experience_id: gift.experienceId,
    status: gift.received ? 'received' : 'pledged',
  });
  if (error) throw error;
}

/** Editors read every wish; the database shows anyone else only the ones on the wall. */
export async function fetchWishes(projectId: string): Promise<WishRow[]> {
  const { data, error } = await getSupabase('hq')
    .from('guest_wishes')
    .select('id, body, show_on_wall, wall_status, created_at, guests(full_name)')
    .eq('project_id', projectId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data.map(({ guests, ...row }) => ({ ...row, guestName: guests?.full_name ?? null }));
}

export async function fetchGiftRetention(projectId: string): Promise<GiftRetention | null> {
  const { data, error } = await getSupabase('hq').rpc('gift_retention', { p_project: projectId });
  if (error) throw error;
  const row = data[0];
  return row ? { anonymiseAt: row.anonymise_at ?? null, purgeEnabled: row.purge_enabled, pledgesWithNames: row.pledges_with_names } : null;
}

/**
 * Realtime is only a signal to refetch (RLS decides what each reader may be told). Unique topic,
 * so it can't collide with another hook's channel; a burst of changes folds into one refetch.
 */
export function subscribeToGifts(projectId: string, onChange: () => void): () => void {
  const supabase = getSupabase('hq');
  let timer: number | undefined;
  const signal = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(onChange, 1500);
  };
  const channel = supabase
    .channel(`hq-gifts-${projectId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'gift_pledges', filter: `project_id=eq.${projectId}` }, signal)
    .subscribe();
  return () => {
    window.clearTimeout(timer);
    void supabase.removeChannel(channel);
  };
}
