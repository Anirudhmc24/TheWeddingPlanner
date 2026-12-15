import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { isProjectSlug } from '../paths';

// The wall learns the project's timezone from claim_display in Phase 6; V1 is India.
const WALL_TIMEZONE = 'Asia/Kolkata';

function useClock(): string {
  const format = () =>
    new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: WALL_TIMEZONE }).format(new Date());
  const [time, setTime] = useState(format);
  useEffect(() => {
    const id = window.setInterval(() => setTime(format()), 15_000);
    return () => window.clearInterval(id);
  }, []);
  return time;
}

/**
 * Ambient projector wall: dark, oversized, no interactive controls.
 * claim_display, the leaderboard and the Instax feed arrive in PLAN Phase 6.
 */
export function TvLayout() {
  const { projectSlug = '' } = useParams();
  const [search] = useSearchParams();
  const clock = useClock();
  const ready = isProjectSlug(projectSlug) && Boolean(search.get('k'));

  return (
    <div data-theme="tv" className="flex h-dvh flex-col overflow-hidden bg-bg px-12 py-8 font-sans text-fg">
      {ready ? (
        <>
          <header className="flex items-baseline justify-between">
            <p className="font-display text-5xl">Live Wall</p>
            <p className="text-4xl text-muted tabular-nums">{clock}</p>
          </header>
          <div className="mt-8 grid min-h-0 flex-1 grid-cols-[2fr_3fr] gap-8">
            <section aria-label="Leaderboard" className="rounded-card border border-line bg-panel p-8">
              <h2 className="font-display text-4xl">Leaderboard</h2>
              <p className="mt-4 text-muted">Scores appear here when a game goes live.</p>
            </section>
            <section aria-label="Instax wall" className="rounded-card border border-line bg-panel p-8">
              <h2 className="font-display text-4xl">Instax wall</h2>
              <p className="mt-4 text-muted">Pinned moments from guests appear here.</p>
            </section>
          </div>
        </>
      ) : (
        <div className="flex flex-1 items-center justify-center text-center">
          <div>
            <p className="font-display text-5xl">Live Wall</p>
            <p className="mt-4 text-muted">This display link is missing or incomplete.</p>
          </div>
        </div>
      )}
    </div>
  );
}
