import type { WallGame } from '@/features/games/lib/wall';
import { fetchGameBundle } from '@/features/games/rpc';
import { getSupabase } from '@/lib/supabase';
import type { Database } from '@/types/database';

export type WallProject = Database['public']['Functions']['display_project']['Returns'][number];

export interface WallEventRow {
  id: string;
  name: string;
  dress_code: string | null;
  starts_at: string;
  ends_at: string | null;
  venue: { name: string } | null;
}

export interface WallData {
  events: WallEventRow[];
  /** event id → guests saying yes, including their plus ones. */
  totals: Map<string, number>;
  wishes: Array<{ id: string; body: string }>;
}

/** The display session is missing, was never claimed, or its key was revoked. */
export class DisplayInactiveError extends Error {
  constructor() {
    super('display link is not active');
    this.name = 'DisplayInactiveError';
  }
}

function toError(error: { code?: string; message: string }): Error {
  // 42501: no display session (or revoked key). 22023: claim_display refused the key.
  return error.code === '42501' || error.code === '22023' ? new DisplayInactiveError() : new Error(error.message);
}

async function fetchProject(): Promise<WallProject> {
  const { data, error } = await getSupabase('tv').rpc('display_project');
  if (error) throw toError(error);
  const row = data[0];
  if (!row) throw new DisplayInactiveError();
  return row;
}

/**
 * With a key: anonymous sign-in if needed, then claim_display. Without one (a reload,
 * after the key was stripped from the URL): reuse the stored `wh-auth-tv` session.
 */
export async function openDisplay(slug: string, key: string | null): Promise<WallProject> {
  const supabase = getSupabase('tv');
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (key) {
    if (!data.session) {
      const { error: signInError } = await supabase.auth.signInAnonymously();
      if (signInError) throw signInError;
    }
    const { error: claimError } = await supabase.rpc('claim_display', { p_project_slug: slug, p_key: key });
    if (claimError) throw toError(claimError);
  } else if (!data.session) {
    throw new DisplayInactiveError();
  }
  const project = await fetchProject();
  if (project.slug !== slug) throw new DisplayInactiveError();
  return project;
}

export async function fetchWallData(projectId: string): Promise<WallData> {
  const supabase = getSupabase('tv');
  const [events, stats, wishes] = await Promise.all([
    supabase
      .from('events')
      .select('id, name, dress_code, starts_at, ends_at, venue:venues(name)')
      .eq('project_id', projectId)
      // Invitation-only events never go on a projector.
      .eq('is_public', true)
      .order('starts_at'),
    supabase.rpc('display_wall_stats'),
    supabase
      .from('guest_wishes')
      .select('id, body')
      .eq('project_id', projectId)
      .eq('show_on_wall', true)
      .eq('wall_status', 'approved')
      .order('created_at', { ascending: false })
      .limit(6),
  ]);
  if (events.error) throw toError(events.error);
  if (stats.error) throw toError(stats.error);
  if (wishes.error) throw toError(wishes.error);
  return {
    events: events.data,
    totals: new Map(stats.data.map((s) => [s.event_id, s.attending_guests + s.attending_plus_ones])),
    wishes: wishes.data,
  };
}

/** Calls `onChange` when a wish this display may read is inserted or updated. Returns the unsubscribe function. */
export function subscribeToWishes(projectId: string, onChange: () => void): () => void {
  const supabase = getSupabase('tv');
  const channel = supabase
    .channel(`wall-wishes-${projectId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'guest_wishes', filter: `project_id=eq.${projectId}` }, onChange)
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}

/**
 * Games the wall may show, with results and standings. The display can't read responses:
 * it gets counts and wall-safe names ("Priya S.") from definer RPCs only.
 */
export async function fetchWallGames(projectId: string): Promise<WallGame[]> {
  try {
    return await fetchGameBundle('tv', projectId);
  } catch (error) {
    throw typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string'
      ? toError({ message: error.message, ...('code' in error && typeof error.code === 'string' ? { code: error.code } : {}) })
      : error;
  }
}

export interface WallPhoto {
  id: string;
  url: string;
  caption: string | null;
  /** Wall-safe label from the database, e.g. "Priya S.". */
  name: string;
  takenAt: string;
}

/** Short-lived links: an unpinned photo stops being reachable within minutes. */
const PHOTO_SIGNED_SECONDS = 300;
/** A link is reused until this close to its end, so the wall doesn't reload every picture on each poll. */
const REUSE_MARGIN_MS = 90_000;
const signedCache = new Map<string, { url: string; expiresAt: number }>();

/**
 * Approved, pinned photos of public events (the database picks them and labels them), each
 * with a short-lived signed link minted by the wall's own session. A photo whose file isn't
 * in storage is skipped. Never returns guest ids.
 */
export async function fetchWallPhotos(): Promise<WallPhoto[]> {
  const supabase = getSupabase('tv');
  const { data, error } = await supabase.rpc('display_wall_captures', { p_limit: 30 });
  if (error) throw toError(error);
  const now = Date.now();
  const stale = data.filter((row) => {
    const cached = signedCache.get(row.storage_path);
    return !cached || cached.expiresAt - REUSE_MARGIN_MS <= now;
  });
  if (stale.length > 0) {
    const signed = await supabase.storage.from('event-media').createSignedUrls(
      stale.map((row) => row.storage_path),
      PHOTO_SIGNED_SECONDS,
    );
    if (signed.error) throw signed.error;
    for (const item of signed.data) {
      if (item.path && item.signedUrl && !item.error) {
        signedCache.set(item.path, { url: item.signedUrl, expiresAt: now + PHOTO_SIGNED_SECONDS * 1000 });
      } else if (item.path) {
        signedCache.delete(item.path);
      }
    }
  }
  const live = new Set(data.map((row) => row.storage_path));
  for (const path of signedCache.keys()) if (!live.has(path)) signedCache.delete(path);
  return data.flatMap((row) => {
    const cached = signedCache.get(row.storage_path);
    return cached ? [{ id: row.capture_id, url: cached.url, caption: row.caption, name: row.display_name, takenAt: row.taken_at }] : [];
  });
}

/** Realtime only tells the wall to look again; RLS hides unapprovals, so the 30 s poll covers those. */
export function subscribeToWallPhotos(projectId: string, onChange: () => void): () => void {
  const supabase = getSupabase('tv');
  const channel = supabase
    .channel(`tv-photos-${projectId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'guest_captures', filter: `project_id=eq.${projectId}` }, onChange)
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}
