// Pure helpers for vault-photos. No Deno APIs, so Vitest covers them from apps/web.

export const SIGN_SECONDS = 900;
export const MAX_PHOTOS = 200;

/** What a guest's phone is told. */
export type PhotosError = 'not_a_guest' | 'bad_request' | 'failed';

export function parseSoloOnly(body: unknown): boolean | null {
  if (body === null || body === undefined) return false;
  if (typeof body !== 'object') return null;
  const value = (body as Record<string, unknown>).solo_only;
  if (value === undefined) return false;
  return typeof value === 'boolean' ? value : null;
}

export interface MatchRow {
  photo_id: string;
  event_id: string;
  storage_path_graded: string;
  storage_path_thumb: string;
  taken_at: string | null;
}

export function parseMatches(data: unknown): MatchRow[] {
  if (!Array.isArray(data)) return [];
  const rows: MatchRow[] = [];
  for (const raw of data) {
    if (typeof raw !== 'object' || raw === null) continue;
    const r = raw as Record<string, unknown>;
    if (
      typeof r.photo_id === 'string' && typeof r.event_id === 'string' &&
      typeof r.storage_path_graded === 'string' && typeof r.storage_path_thumb === 'string'
    ) {
      rows.push({
        photo_id: r.photo_id,
        event_id: r.event_id,
        storage_path_graded: r.storage_path_graded,
        storage_path_thumb: r.storage_path_thumb,
        taken_at: typeof r.taken_at === 'string' ? r.taken_at : null,
      });
    }
  }
  return rows;
}

export interface Signed {
  path: string | null;
  signedUrl: string | null;
  error: string | null;
}

export interface PhotoLink {
  photo_id: string;
  event_id: string;
  thumb_url: string;
  full_url: string;
  taken_at: string | null;
}

/** Only photos for which BOTH links were signed. Similarity scores are deliberately not passed on. */
export function buildLinks(rows: readonly MatchRow[], signed: readonly Signed[]): PhotoLink[] {
  const byPath = new Map<string, string>();
  for (const s of signed) if (s.path && s.signedUrl && !s.error) byPath.set(s.path, s.signedUrl);
  const links: PhotoLink[] = [];
  for (const r of rows) {
    const thumb = byPath.get(r.storage_path_thumb);
    const full = byPath.get(r.storage_path_graded);
    if (thumb && full) {
      links.push({ photo_id: r.photo_id, event_id: r.event_id, thumb_url: thumb, full_url: full, taken_at: r.taken_at });
    }
  }
  return links;
}
