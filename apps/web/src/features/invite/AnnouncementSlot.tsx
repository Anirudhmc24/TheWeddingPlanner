export interface LiveAnnouncement {
  title: string;
  body?: string | null;
}

/**
 * Reserved spot for live announcements (delays, meals, transport). The live
 * region exists from first paint so screen readers pick up later updates; the
 * Realtime feed that fills it arrives with the guest portal (PLAN Phase 5).
 */
export function AnnouncementSlot({ announcement = null }: { announcement?: LiveAnnouncement | null }) {
  return (
    <div aria-live="polite" aria-label="Live announcements" className="sticky top-0 z-20">
      {announcement ? (
        <div role="status" className="bg-accent px-5 py-3 text-accent-fg">
          <p className="font-display text-lg leading-snug">{announcement.title}</p>
          {announcement.body ? <p className="mt-0.5 text-sm">{announcement.body}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
