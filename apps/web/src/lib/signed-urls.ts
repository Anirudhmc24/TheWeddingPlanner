import { getSupabase, type Surface } from '@/lib/supabase';

export const EVENT_MEDIA_BUCKET = 'event-media';
export const SIGNED_SECONDS = 900;

/**
 * path → signed URL for the `event-media` bucket. `null` means the object isn't in storage
 * (an upload that never finished). Storage's own policy decides what the caller may sign.
 */
export async function signEventMedia(paths: readonly string[], surface: Surface = 'hq'): Promise<Map<string, string | null>> {
  const result = new Map<string, string | null>();
  if (paths.length === 0) return result;
  const { data, error } = await getSupabase(surface).storage.from(EVENT_MEDIA_BUCKET).createSignedUrls([...paths], SIGNED_SECONDS);
  if (error) throw error;
  for (const item of data) {
    if (item.path) result.set(item.path, item.error ? null : item.signedUrl);
  }
  return result;
}
