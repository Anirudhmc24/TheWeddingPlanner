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
