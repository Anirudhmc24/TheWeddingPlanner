import { FunctionsHttpError } from '@supabase/supabase-js';
import { getSupabase } from '@/lib/supabase';
import type { Tables, TablesInsert } from '@/types/database';

export type AnnouncementRow = Tables<'announcements'>;

export async function listAnnouncements(projectId: string): Promise<AnnouncementRow[]> {
  const { data, error } = await getSupabase('hq')
    .from('announcements')
    .select('*')
    .eq('project_id', projectId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}

/** Inserts a draft when `id` is null, otherwise updates that row. Returns the row id. */
export async function saveAnnouncement(id: string | null, row: TablesInsert<'announcements'>): Promise<string> {
  const table = getSupabase('hq').from('announcements');
  const { data, error } = id
    ? await table.update(row).eq('id', id).select('id').single()
    : await table.insert(row).select('id').single();
  if (error) throw error;
  return data.id;
}

export async function setPublished(id: string, published: boolean): Promise<void> {
  // The value only says "published": a database trigger replaces it with the server time.
  const { error } = await getSupabase('hq')
    .from('announcements')
    .update({ published_at: published ? new Date().toISOString() : null })
    .eq('id', id)
    .select('id')
    .single();
  if (error) throw error;
}

export async function deleteAnnouncement(id: string): Promise<void> {
  const { error } = await getSupabase('hq').from('announcements').delete().eq('id', id);
  if (error) throw error;
}

const PUSH_ERRORS: Record<string, string> = {
  already_sent: 'A push notification was already sent for this announcement.',
  push_not_configured: 'Push isn’t set up on the server yet (VAPID secrets are missing).',
  not_live: 'Only a published, unexpired announcement can be pushed.',
  forbidden: 'Your role can’t send push notifications.',
};

/** Returns a line for the planner describing what happened. */
export async function sendPush(id: string): Promise<string> {
  const { data, error } = await getSupabase('hq').functions.invoke<{ sent: number; failed: number }>('push-send', {
    body: { announcement_id: id },
  });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const response: unknown = error.context;
      const body: unknown = response instanceof Response ? await response.json().catch(() => null) : null;
      const code = typeof body === 'object' && body !== null && 'error' in body ? String(body.error) : '';
      throw new Error(PUSH_ERRORS[code] ?? `The push notification couldn’t be sent (${code || 'server error'}).`);
    }
    throw error;
  }
  if (!data) throw new Error('The push notification couldn’t be confirmed.');
  const devices = `${data.sent} ${data.sent === 1 ? 'device' : 'devices'}`;
  return data.failed > 0 ? `Push sent to ${devices}; ${data.failed} couldn’t be reached.` : `Push sent to ${devices}.`;
}
