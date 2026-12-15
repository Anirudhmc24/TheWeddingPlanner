import { useParams, useSearchParams } from 'react-router';
import { isProjectSlug } from '../paths';

/** Ambient projector wall. claim_display + Realtime feeds arrive in Phase 6. */
export function TvLayout() {
  const { projectSlug = '' } = useParams();
  const [search] = useSearchParams();
  const hasKey = Boolean(search.get('k'));
  return (
    <div data-theme="tv" className="flex min-h-full items-center justify-center bg-bg font-sans text-fg">
      <div className="text-center">
        <p className="font-display text-5xl">Live Wall</p>
        <p className="mt-4 text-muted">
          {isProjectSlug(projectSlug) && hasKey
            ? 'Shell only — Phase 6 wires games, leaderboard and pinned photos.'
            : 'Missing or invalid display key.'}
        </p>
      </div>
    </div>
  );
}
