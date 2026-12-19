import { getSupabase } from '@/lib/supabase';
import { createSignCache } from '@/lib/sign-cache';
import { signEventMedia } from '@/lib/signed-urls';
import { escapeLike, MAX_DOWNLOAD, type KindFilter, type Memory, type ShareFilter } from './lib/memories';

export const PAGE_SIZE = 200;
const EXPORT_PAGE = 1000;
const RECHECK_MS = 1500;

const COLUMNS =
  'id, event_id, guest_id, kind, caption, pin_to_wall, wall_status, created_at, storage_path, guests!guest_captures_guest_id_project_id_fkey!inner(full_name), events!guest_captures_event_id_project_id_fkey(name)';

export interface MemoryFilters {
  eventId: string | null;
  /** Typed guest name; empty means everyone. */
  guestText: string;
  share: ShareFilter;
  kind: KindFilter;
}

export interface EventOption {
  id: string;
  name: string;
}

export async function fetchEvents(projectId: string): Promise<EventOption[]> {
  const { data, error } = await getSupabase('hq').from('events').select('id, name').eq('project_id', projectId).order('starts_at', { ascending: true });
  if (error) throw error;
  return data;
}

/**
 * Guest search runs in the database: the `!inner` join keeps only captures whose guest matches, so it covers every
 * photo (not just the page on screen) and has no cap on how many guests can match.
 */
function buildQuery(projectId: string, f: MemoryFilters, head: boolean) {
  let query = getSupabase('hq').from('guest_captures').select(COLUMNS, { count: 'exact', head }).eq('project_id', projectId);
  if (f.eventId) query = query.eq('event_id', f.eventId);
  const typed = f.guestText.trim();
  if (typed !== '') query = query.ilike('guests.full_name', `%${escapeLike(typed)}%`);
  if (f.kind !== 'all') query = query.eq('kind', f.kind);
  switch (f.share) {
    case 'on_wall':
      query = query.eq('pin_to_wall', true).eq('wall_status', 'approved');
      break;
    case 'waiting':
      query = query.eq('pin_to_wall', true).eq('wall_status', 'pending');
      break;
    case 'hidden':
      query = query.eq('pin_to_wall', true).eq('wall_status', 'hidden');
      break;
    case 'not_shared':
      query = query.eq('pin_to_wall', false);
      break;
    default:
      break;
  }
  return query;
}

type Row = NonNullable<Awaited<ReturnType<typeof buildQuery>>['data']>[number];

function toMemory(row: Row): Memory {
  return {
    id: row.id,
    eventId: row.event_id,
    eventName: row.events?.name ?? 'Event',
    guestId: row.guest_id,
    guestName: row.guests?.full_name ?? 'Guest',
    kind: row.kind,
    caption: row.caption,
    pinned: row.pin_to_wall,
    wallStatus: row.wall_status,
    createdAt: row.created_at,
    storagePath: row.storage_path,
  };
}

/** The first `limit` matching photos in the order taken, and how many match in all. */
export async function fetchMemories(projectId: string, f: MemoryFilters, limit: number): Promise<{ rows: Memory[]; total: number }> {
  const { data, error, count } = await buildQuery(projectId, f, false).order('created_at', { ascending: true }).order('id').limit(limit);
  if (error) throw error;
  return { rows: data.map(toMemory), total: count ?? data.length };
}

/** Matching photos per event, under every filter except the event itself (for the event list). */
export async function fetchEventCounts(projectId: string, f: MemoryFilters, events: readonly EventOption[]): Promise<Map<string, number>> {
  const entries = await Promise.all(
    events.map(async (e): Promise<[string, number]> => {
      const { error, count } = await buildQuery(projectId, { ...f, eventId: e.id }, true);
      if (error) throw error;
      return [e.id, count ?? 0];
    }),
  );
  return new Map(entries);
}

/** Every matching photo (not just the page on screen), for downloads. Stops one past the cap. */
export async function fetchAllMatching(projectId: string, f: MemoryFilters): Promise<Memory[]> {
  const all: Memory[] = [];
  while (all.length <= MAX_DOWNLOAD) {
    const { data, error } = await buildQuery(projectId, f, false)
      .order('created_at', { ascending: true })
      .order('id')
      .range(all.length, all.length + EXPORT_PAGE - 1);
    if (error) throw error;
    all.push(...data.map(toMemory));
    if (data.length < EXPORT_PAGE) break;
  }
  return all;
}

/** One cache per page, so refreshes only sign photos that are new or nearly expired. */
export function createImageSigner() {
  const cache = createSignCache((paths) => signEventMedia(paths));
  return (memories: readonly Memory[]) => cache.resolve(memories.map((m) => ({ path: m.storagePath, viewableAtMs: Date.parse(m.createdAt) })));
}

/**
 * Realtime is only a signal to refetch. A burst of uploads folds into one refetch.
 * The topic is unique to this page.
 */
export function subscribeToMemories(projectId: string, onChange: () => void): () => void {
  const supabase = getSupabase('hq');
  let timer: number | undefined;
  const signal = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(onChange, RECHECK_MS);
  };
  const channel = supabase
    .channel(`hq-memories-${projectId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'guest_captures', filter: `project_id=eq.${projectId}` }, signal)
    .subscribe();
  return () => {
    window.clearTimeout(timer);
    void supabase.removeChannel(channel);
  };
}
