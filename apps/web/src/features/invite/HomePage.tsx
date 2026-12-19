import { Link } from 'react-router';
import { paths } from '@/app/paths';
import { useAsync } from '@/lib/useAsync';
import { HeroCard } from './HeroCard';
import { InstallBanner } from './InstallBanner';
import { useInvite } from './InviteContext';
import { AnnouncementFeed } from './LiveAnnouncements';
import { PushCard } from './PushCard';
import { Timeline } from './Timeline';
import { choiceFromStatus } from './lib/rsvp';
import { hasLiveGame } from './games-queries';
import { fetchMyRsvps, fetchSchedule } from './queries';
import { ShortcutIcon, type Shortcut } from './ui/Decor';
import { Divider } from './ui/Divider';
import { Status } from './ui/kit';
import { guestButton, guestButtonQuiet } from './ui/styles';

const TILES: ReadonlyArray<{ section: Shortcut; label: string; detail: string; silk: string }> = [
  { section: 'games', label: 'Games', detail: 'Bingo, photo hunts and trivia', silk: 'silk-peacock' },
  { section: 'travel', label: 'Travel and stay', detail: 'Tell us how you’re coming', silk: 'silk-leaf' },
  { section: 'menu', label: 'The menu', detail: 'What we’ll eat together', silk: 'silk-turmeric' },
  { section: 'wishes', label: 'Leave a wish', detail: 'A few words for the couple', silk: 'silk-rani' },
];

export function HomePage() {
  const { token, project } = useInvite();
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

  if (!data) {
    return (
      <div className="space-y-6">
        <HeroCard next={undefined} />
        <Status error={error} loading={loading} onRetry={reload} />
        {error ? <InstallBanner /> : null}
      </div>
    );
  }
  const [events, rsvps, gameLive] = data;
  const now = Date.now();
  const upcoming = events
    .filter((e) => Date.parse(e.ends_at ?? e.starts_at) > now)
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at) || a.sort - b.sort);
  const answered = events.filter((e) => rsvps.some((r) => r.event_id === e.id && choiceFromStatus(r.status))).length;
  const waiting = events.length > 0 && answered < events.length;

  return (
    <div className="stagger space-y-6">
      <HeroCard next={upcoming[0] ?? null} />

      {/* One primary action, whichever matters most right now. */}
      <div className="text-center">
        {gameLive ? (
          <>
            <p className="mb-2 text-muted">A game is live. Join in from your phone.</p>
            <Link to={paths.invite(token, 'games')} className={`${guestButton} w-full`}>
              Play along
            </Link>
          </>
        ) : waiting ? (
          <Link to={paths.invite(token, 'rsvp')} className={`${guestButton} w-full`}>
            Tell us if you’re coming
          </Link>
        ) : events.length > 0 ? (
          <Link to={paths.invite(token, 'rsvp')} className={`${guestButtonQuiet} w-full`}>
            Change a reply
          </Link>
        ) : null}
        {events.length > 0 ? (
          <p className="mt-2 text-sm text-muted">
            {waiting
              ? `${answered} of ${events.length} ${events.length === 1 ? 'celebration' : 'celebrations'} answered`
              : 'Thank you, we have your replies.'}
          </p>
        ) : null}
      </div>

      {/* The banner brings its own side padding, so it cancels the page's. */}
      <div className="-mx-5 empty:hidden">
        <InstallBanner />
      </div>

      {/* Shortcuts come before the reading, so a guest finds them without scrolling to the end. */}
      <ul className="grid grid-cols-2 gap-3">
        {TILES.map((tile) => (
          <li key={tile.section}>
            <Link
              to={paths.invite(token, tile.section)}
              className={`silk ${tile.silk} flex h-full min-h-28 flex-col items-center justify-center gap-1 rounded-card border bg-panel p-3 text-center`}
            >
              <ShortcutIcon id={tile.section} />
              <span className="font-display text-lg leading-snug">{tile.label}</span>
              <span className="text-sm leading-snug text-muted">{tile.section === 'games' && gameLive ? 'Live now' : tile.detail}</span>
            </Link>
          </li>
        ))}
      </ul>

      {upcoming.length > 0 ? (
        <section className="space-y-4">
          <Divider />
          <h2 className="text-center font-display text-2xl">What’s coming</h2>
          <Timeline events={upcoming.slice(0, 3)} timezone={project.timezone} />
          <p className="text-center">
            <Link to={paths.invite(token, 'schedule')} className="inline-flex min-h-11 items-center underline underline-offset-4">
              All the celebrations
            </Link>
          </p>
        </section>
      ) : null}

      <AnnouncementFeed />
      <PushCard />

    </div>
  );
}

export default HomePage;
