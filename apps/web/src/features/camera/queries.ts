import { getSupabase } from '@/lib/supabase';
import type { Tables } from '@/types/database';
import { classifyInsertError, insertFailureMessage, isAlreadyUploaded, type InsertFailure } from './lib/capture';
import type { CameraEvent } from './lib/film';
import type { PendingShot } from './pending-store';

const BUCKET = 'event-media';
/** Guests get signed URLs for 15 minutes, like every other private image (ARCHITECTURE 4.5). */
const SIGNED_SECONDS = 900;

export class ShotError extends Error {
  readonly failure: InsertFailure;
  constructor(failure: InsertFailure) {
    super(insertFailureMessage(failure));
    this.name = 'ShotError';
    this.failure = failure;
  }
}

export async function fetchCameraEvents(): Promise<CameraEvent[]> {
  const { data, error } = await getSupabase('guest').rpc('camera_status');
  if (error) throw error;
  return data.flatMap((row) =>
    row.kind
      ? [{
          eventId: row.event_id,
          eventName: row.event_name,
          kind: row.kind,
          filmQuota: row.film_quota,
          shotsUsed: row.shots_used,
          revealAt: row.reveal_at,
          revealed: row.revealed,
          serverNow: row.server_now,
        }]
      : [],
  );
}

export type MyCapture = Pick<
  Tables<'guest_captures'>,
  'id' | 'event_id' | 'kind' | 'storage_path' | 'caption' | 'pin_to_wall' | 'wall_status' | 'created_at'
>;

/** The guest's own shots. RLS also lets them read approved wall shots of others, so filter by owner. */
export async function fetchMyCaptures(guestId: string): Promise<MyCapture[]> {
  const { data, error } = await getSupabase('guest')
    .from('guest_captures')
    .select('id, event_id, kind, storage_path, caption, pin_to_wall, wall_status, created_at')
    .eq('guest_id', guestId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}

export function subscribeToMyCaptures(guestId: string, onChange: () => void): () => void {
  const supabase = getSupabase('guest');
  const channel = supabase
    .channel(`guest-captures-${guestId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'guest_captures', filter: `guest_id=eq.${guestId}` }, onChange)
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}

/**
 * Sends one shot: the capture row first (the database counts the frame and checks the path),
 * then the file. Safe to repeat. A row that already exists is NOT inserted again, because the
 * quota check would count it against itself on the last frame; an object that already arrived
 * counts as sent.
 */
export async function sendShot(shot: PendingShot): Promise<void> {
  const supabase = getSupabase('guest');
  const existing = await supabase.from('guest_captures').select('id').eq('id', shot.id).maybeSingle();
  if (existing.error) throw existing.error;
  if (!existing.data) {
    const { error } = await supabase.from('guest_captures').insert({
      id: shot.id,
      project_id: shot.projectId,
      event_id: shot.eventId,
      guest_id: shot.guestId,
      storage_path: shot.path,
      bytes: shot.bytes,
      width: shot.width,
      height: shot.height,
      caption: shot.caption,
      pin_to_wall: shot.pin,
    });
    if (error) {
      const failure = classifyInsertError(error);
      if (failure !== 'already_saved') throw new ShotError(failure);
    }
  }
  const { error: uploadError } = await supabase.storage
    .from(BUCKET)
    .upload(shot.path, shot.blob, { contentType: shot.mime, upsert: false });
  if (uploadError && !isAlreadyUploaded(uploadError)) throw uploadError;
}

export async function setPinned(id: string, pin: boolean): Promise<void> {
  const { error } = await getSupabase('guest').from('guest_captures').update({ pin_to_wall: pin }).eq('id', id);
  if (error) throw error;
}

/** path → signed URL, or null when the object isn't there (or isn't readable yet). */
export async function signCaptures(paths: readonly string[]): Promise<Map<string, string | null>> {
  const result = new Map<string, string | null>();
  if (paths.length === 0) return result;
  const { data, error } = await getSupabase('guest').storage.from(BUCKET).createSignedUrls([...paths], SIGNED_SECONDS);
  if (error) throw error;
  for (const item of data) {
    if (item.path) result.set(item.path, item.error ? null : item.signedUrl);
  }
  return result;
}
