import type { Tables } from '@/types/database';

export type GuestAnnouncement = Pick<
  Tables<'announcements'>,
  'id' | 'kind' | 'title' | 'body' | 'published_at' | 'expires_at'
>;

/** Newest first, without anything that has expired since it was fetched. */
export function currentFeed(rows: readonly GuestAnnouncement[], now: number): GuestAnnouncement[] {
  return rows
    .filter((a) => a.published_at !== null && (a.expires_at === null || Date.parse(a.expires_at) > now))
    .sort((a, b) => Date.parse(b.published_at ?? '') - Date.parse(a.published_at ?? ''));
}

/** The one shown in the banner: the newest urgent announcement, otherwise the newest of any kind. */
export function bannerFor(feed: readonly GuestAnnouncement[]): GuestAnnouncement | null {
  return feed.find((a) => a.kind === 'urgent') ?? feed[0] ?? null;
}
