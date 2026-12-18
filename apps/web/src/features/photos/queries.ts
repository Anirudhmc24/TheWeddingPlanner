import { getSupabase } from '@/lib/supabase';
import {
  BLINK_THRESHOLD, cullStatuses, type CountRow, type CullFilter, type FaceFilter, type ReviewPhoto, type ReviewStatus, type ReviewTab,
} from './lib/review';
import { createSignCache, type SignRequest } from './lib/sign-cache';

const BUCKET = 'event-media';
const SIGNED_SECONDS = 900;
export const PAGE_SIZE = 300;
const RECHECK_MS = 1500;

const COLUMNS =
  'id, event_id, shooter_name, review_status, cull_status, sharpness, blink_score, face_count, width, height, taken_at, received_at, storage_path_graded, storage_path_thumb';

export interface PhotoFilters {
  eventId: string | null;
  tab: ReviewTab;
  cull: CullFilter;
  faces: FaceFilter;
  blinkOnly: boolean;
  limit: number;
}

export interface EventOption {
  id: string;
  name: string;
}

/** Events in running order (the grid and the rail follow it). */
export async function fetchEvents(projectId: string): Promise<EventOption[]> {
  const { data, error } = await getSupabase('hq').from('events').select('id, name').eq('project_id', projectId).order('starts_at', { ascending: true });
  if (error) throw error;
  return data;
}

/** Grouped order (event, then shooter) so each group is contiguous. One extra row tells us if there is more. */
export async function fetchPhotos(projectId: string, f: PhotoFilters): Promise<{ rows: ReviewPhoto[]; hasMore: boolean }> {
  let query = getSupabase('hq')
    .from('photos')
    .select(COLUMNS)
    .eq('project_id', projectId)
    .eq('review_status', f.tab)
    .in('cull_status', cullStatuses(f.cull));
  if (f.eventId) query = query.eq('event_id', f.eventId);
  if (f.faces === 'none') query = query.eq('face_count', 0);
  else if (f.faces === 'one') query = query.eq('face_count', 1);
  else if (f.faces === 'group') query = query.gte('face_count', 2);
  if (f.blinkOnly) query = query.gte('blink_score', BLINK_THRESHOLD);
  const { data, error } = await query
    .order('event_id')
    .order('shooter_name', { ascending: true, nullsFirst: false })
    .order('taken_at', { ascending: true, nullsFirst: false })
    .order('id')
    .limit(f.limit + 1);
  if (error) throw error;
  const rows = data.slice(0, f.limit).map(
    (r): ReviewPhoto => ({
      id: r.id,
      eventId: r.event_id,
      shooter: r.shooter_name,
      status: r.review_status,
      cull: r.cull_status,
      sharpness: r.sharpness,
      blink: r.blink_score,
      faces: r.face_count,
      width: r.width,
      height: r.height,
      takenAt: r.taken_at,
      receivedAt: r.received_at,
      gradedPath: r.storage_path_graded,
      thumbPath: r.storage_path_thumb,
    }),
  );
  return { rows, hasMore: data.length > f.limit };
}

export async function fetchCounts(projectId: string): Promise<CountRow[]> {
  const { data, error } = await getSupabase('hq')
    .from('v_photo_review_counts')
    .select('event_id, review_status, cull_status, photos')
    .eq('project_id', projectId);
  if (error) throw error;
  return data.flatMap((r) =>
    r.event_id !== null && r.review_status !== null && r.cull_status !== null && r.photos !== null
      ? [{ event_id: r.event_id, review_status: r.review_status, cull_status: r.cull_status, photos: r.photos }]
      : [],
  );
}

/** path → signed URL; `null` means the object isn't in storage (the worker has not finished uploading it). */
async function signPaths(paths: readonly string[]): Promise<Map<string, string | null>> {
  const result = new Map<string, string | null>();
  if (paths.length === 0) return result;
  const { data, error } = await getSupabase('hq').storage.from(BUCKET).createSignedUrls([...paths], SIGNED_SECONDS);
  if (error) throw error;
  for (const item of data) {
    if (item.path) result.set(item.path, item.error ? null : item.signedUrl);
  }
  return result;
}

/** One cache per page, so refreshes only sign thumbnails that are new or nearly expired. */
export function createThumbSigner() {
  const cache = createSignCache(signPaths);
  return (photos: readonly ReviewPhoto[]) =>
    cache.resolve(photos.map((p): SignRequest => ({ path: p.thumbPath, viewableAtMs: Date.parse(p.receivedAt) })));
}

export async function signGraded(path: string): Promise<string | null> {
  return (await signPaths([path])).get(path) ?? null;
}

/**
 * All or nothing: the database refuses the whole call if any photo can't make the move
 * (still uploading, wrong state, not in this project), so nothing is half-applied.
 */
export async function setPhotoReview(projectId: string, ids: readonly string[], status: ReviewStatus): Promise<number> {
  const { data, error } = await getSupabase('hq').rpc('set_photo_review', { p_project: projectId, p_ids: [...ids], p_status: status });
  if (error) {
    if (error.code === '42501') throw new Error('Only the planning team can review photos.');
    throw error;
  }
  return data;
}

/**
 * Realtime is only a signal to refetch (RLS decides what each reader may be told). A burst of
 * uploads from the worker is folded into one refetch. Topic is unique to this page.
 */
export function subscribeToPhotos(projectId: string, onChange: () => void): () => void {
  const supabase = getSupabase('hq');
  let timer: number | undefined;
  const signal = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(onChange, RECHECK_MS);
  };
  const channel = supabase
    .channel(`hq-photos-${projectId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'photos', filter: `project_id=eq.${projectId}` }, signal)
    .subscribe();
  return () => {
    window.clearTimeout(timer);
    void supabase.removeChannel(channel);
  };
}
