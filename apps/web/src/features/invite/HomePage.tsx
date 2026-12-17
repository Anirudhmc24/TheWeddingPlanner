import { Link } from 'react-router';
import { paths, type InviteSection } from '@/app/paths';
import { useAsync } from '@/lib/useAsync';
import { useInvite } from './InviteContext';
import { AnnouncementFeed } from './LiveAnnouncements';
import { PushCard } from './PushCard';
import { choiceFromStatus } from './lib/rsvp';
import { formatTimeRange, groupByDay } from './lib/schedule';
import { hasLiveGame } from './games-queries';
import { fetchMyRsvps, fetchSchedule } from './queries';
import { Card, Status } from './ui/kit';
import { guestButton } from './ui/styles';

const LINKS: ReadonlyArray<{ section: InviteSection; label: string; detail: string }> = [
  { section: 'schedule', label: 'The celebrations', detail: 'When, where and what to wear' },
  { section: 'travel', label: 'Travel and stay', detail: 'Tell us how you’re coming' },
  { section: 'menu', label: 'The menu', detail: 'What we’ll eat together' },
  { section: 'wishes', label: 'Leave a wish', detail: 'A few words for the couple' },
];

export function HomePage() {
  const { token, project, brand } = useInvite();
  const { data, error, loading, reload } = useAsync(
    () =>
      Promise.all([
        fetchSchedule(project.id),
        fetchMyRsvps(project.id),
        // A nudge only: if it fails the page loads without it.
        hasLiveGame(project.id).catch(() => false),
      ]),
    [project.id],
  );

  if (!data) return <Status error={error} loading={loading} onRetry={reload} />;
  const [events, rsvps, gameLive] = data;
  const now = Date.now();
  const upcoming = events.filter((e) => Date.parse(e.ends_at ?? e.starts_at) > now);
  const next = groupByDay(upcoming, project.timezone)[0];
  const nextEvent = next?.events[0];
  const answered = events.filter((e) => rsvps.some((r) => r.event_id === e.id && choiceFromStatus(r.status))).length;

  return (
    <div className="space-y-6">
      <div className="text-center">
        <p className="font-display text-xl leading-relaxed text-pretty">
          We can’t imagine these days without you. Everything you’ll need is here.
        </p>
        {brand.hashtag ? <p className="mt-3 text-sindoor [overflow-wrap:anywhere]">{brand.hashtag}</p> : null}
      </div>

      <AnnouncementFeed />

      {gameLive ? (
        <Card>
          <p className="text-muted">Happening now</p>
          <h3 className="mt-1 font-display text-2xl leading-snug">A game is live</h3>
          <p className="mt-1 text-muted">Join in from your phone.</p>
          <Link to={paths.invite(token, 'games')} className={`${guestButton} mt-3`}>
            Play along
          </Link>
        </Card>
      ) : null}

      {next && nextEvent ? (
        <Card>
          <p className="text-muted">Next, on {next.label}</p>
          <h3 className="mt-1 font-display text-2xl leading-snug">{nextEvent.name}</h3>
          <p className="mt-1">{formatTimeRange(nextEvent.starts_at, nextEvent.ends_at, project.timezone)}</p>
          {nextEvent.venue ? <p className="text-muted">{nextEvent.venue.name}</p> : null}
        </Card>
      ) : null}

      {events.length > 0 ? (
        <div className="text-center">
          <p className="text-muted">
            {answered === events.length
              ? 'Thank you, we have your replies.'
              : `${answered} of ${events.length} ${events.length === 1 ? 'celebration' : 'celebrations'} answered`}
          </p>
          <Link to={paths.invite(token, 'rsvp')} className={`${guestButton} mt-3`}>
            {answered === events.length ? 'Change a reply' : 'Tell us if you’re coming'}
          </Link>
        </div>
      ) : null}

      <PushCard />

      <ul className="divide-y divide-line border-y border-line">
        {LINKS.map((link) => (
          <li key={link.section}>
            <Link
              to={paths.invite(token, link.section)}
              className="flex min-h-16 flex-col justify-center py-3 focus-visible:outline-2 focus-visible:outline-accent"
            >
              <span className="font-display text-lg leading-snug">{link.label}</span>
              <span className="text-sm text-muted">{link.detail}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default HomePage;
