import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { bannerFor, currentFeed, type GuestAnnouncement } from './lib/announcements';
import { fetchAnnouncements, subscribeToAnnouncements } from './queries';
import { Card } from './ui/kit';

const FeedContext = createContext<readonly GuestAnnouncement[]>([]);

const POLL_MS = 60_000;

/**
 * Holds the guest's announcement feed for the whole invite shell. Realtime is only a
 * signal to refetch; focus and a slow poll cover what it can't deliver (an unpublished
 * row becomes unreadable, so no event arrives for it). A failed refetch keeps the last feed.
 */
export function LiveAnnouncementsProvider({ projectId, children }: { projectId: string; children: ReactNode }) {
  const [rows, setRows] = useState<readonly GuestAnnouncement[]>([]);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let active = true;
    let latest = 0;
    const refresh = () => {
      setNow(Date.now());
      const request = ++latest;
      fetchAnnouncements(projectId).then(
        (next) => {
          if (active && request === latest) setRows(next);
        },
        () => undefined,
      );
    };
    refresh();
    const unsubscribe = subscribeToAnnouncements(projectId, refresh);
    const timer = window.setInterval(refresh, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', refresh);
    return () => {
      active = false;
      unsubscribe();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', refresh);
    };
  }, [projectId]);

  return <FeedContext value={currentFeed(rows, now)}>{children}</FeedContext>;
}

/** Sticky banner under the header. The live region exists from first paint so later updates are announced. */
export function AnnouncementSlot() {
  const announcement = bannerFor(useContext(FeedContext));
  return (
    <div role="region" aria-live="polite" aria-label="Live announcements" className="sticky top-0 z-20">
      {announcement ? (
        <div role="status" className="bg-accent px-5 py-3 text-accent-fg">
          <p className="font-display text-lg leading-snug [overflow-wrap:anywhere]">{announcement.title}</p>
          {announcement.body ? <p className="mt-0.5 line-clamp-3 text-sm [overflow-wrap:anywhere]">{announcement.body}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

/** Everything currently live, for the Home page. */
export function AnnouncementFeed() {
  const feed = useContext(FeedContext);
  if (feed.length === 0) return null;
  return (
    <Card>
      <h3 className="font-display text-xl leading-snug">Latest from the family</h3>
      <ul className="mt-2 divide-y divide-line">
        {feed.map((a) => (
          <li key={a.id} className="py-3 last:pb-0">
            <p className="font-medium [overflow-wrap:anywhere]">{a.title}</p>
            {a.body ? <p className="mt-1 whitespace-pre-line text-muted [overflow-wrap:anywhere]">{a.body}</p> : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}
