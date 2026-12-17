import { getSupabase } from '@/lib/supabase';
import { countsByStatus, type QueueCapture, type WallStatus } from './lib/queue';

const BUCKET = 'event-media';
const SIGNED_SECONDS = 900;

/** One name per wall shot: HQ already reads `guests`, so this is the full name. */
export async function fetchQueue(projectId: string): Promise<QueueCapture[]> {
  const { data, error } = await getSupabase('hq')
    .from('guest_captures')
    .select(
      'id, event_id, kind, caption, wall_status, pin_to_wall, created_at, storage_path, guests!guest_captures_guest_id_project_id_fkey(full_name), events!guest_captures_event_id_project_id_fkey(name, reveal_at), guest_capture_moderation(moderated_at)',
    )
    .eq('project_id', projectId)
    .eq('pin_to_wall', true)
    .order('created_at', { ascending: false })
    .limit(300);
  if (error) throw error;
  return data.map((row) => {
    const moderation = Array.isArray(row.guest_capture_moderation) ? row.guest_capture_moderation[0] : row.guest_capture_moderation;
    return {
      id: row.id,
      eventId: row.event_id,
      eventName: row.events?.name ?? 'Event',
      eventRevealAt: row.events?.reveal_at ?? null,
      guestName: row.guests?.full_name ?? 'Guest',
      caption: row.caption,
      kind: row.kind,
      status: row.wall_status,
      pinned: row.pin_to_wall,
      createdAt: row.created_at,
      storagePath: row.storage_path,
      moderatedAt: moderation?.moderated_at ?? null,
    };
  });
}

export async function fetchCounts(projectId: string): Promise<Array<{ event_id: string; wall_status: WallStatus; captures: number }>> {
  const { data, error } = await getSupabase('hq').from('v_wall_queue_counts').select('event_id, wall_status, captures').eq('project_id', projectId);
  if (error) throw error;
  return data.flatMap((row) =>
    row.event_id && row.wall_status && row.captures !== null ? [{ event_id: row.event_id, wall_status: row.wall_status, captures: row.captures }] : [],
  );
}

export { countsByStatus };

/** path → signed URL; `null` means the object isn't in storage (the guest's upload never finished). */
export async function signQueue(paths: readonly string[]): Promise<Map<string, string | null>> {
  const result = new Map<string, string | null>();
  if (paths.length === 0) return result;
  const { data, error } = await getSupabase('hq').storage.from(BUCKET).createSignedUrls([...paths], SIGNED_SECONDS);
  if (error) throw error;
  for (const item of data) {
    if (item.path) result.set(item.path, item.error ? null : item.signedUrl);
  }
  return result;
}

/** The database stamps who moderated and when, and refuses to approve a shot with no uploaded file. */
export async function setWallStatus(id: string, status: WallStatus): Promise<void> {
  const { error } = await getSupabase('hq').from('guest_captures').update({ wall_status: status }).eq('id', id);
  if (error) throw error;
}

export function subscribeToQueue(projectId: string, onChange: () => void): () => void {
  const supabase = getSupabase('hq');
  const channel = supabase
    .channel(`hq-wall-${projectId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'guest_captures', filter: `project_id=eq.${projectId}` }, onChange)
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}
