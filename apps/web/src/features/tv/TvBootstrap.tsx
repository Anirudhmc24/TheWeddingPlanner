import { useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { isProjectSlug } from '@/app/paths';
import { DisplayInactiveError, openDisplay, type WallProject } from './queries';
import { TvWall } from './TvWall';

type State =
  | { status: 'loading' }
  | { status: 'inactive' }
  | { status: 'offline' }
  | { status: 'ready'; project: WallProject };

const RETRY_MS = 15_000;

/**
 * Claims the wall from `?k=`, then takes the key out of the address bar. A wall has
 * nobody at a keyboard, so connection failures retry on their own.
 */
export function TvBootstrap() {
  const { projectSlug = '' } = useParams();
  const [search] = useSearchParams();
  const key = search.get('k');
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<State>({ status: 'loading' });
  const onInactive = useCallback(() => setState({ status: 'inactive' }), []);

  useEffect(() => {
    if (!isProjectSlug(projectSlug)) {
      setState({ status: 'inactive' });
      return;
    }
    let active = true;
    let retry: number | undefined;
    openDisplay(projectSlug, key)
      .then((project) => {
        if (!active) return;
        if (key) window.history.replaceState(window.history.state, '', window.location.pathname);
        setState({ status: 'ready', project });
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (error instanceof DisplayInactiveError) {
          setState({ status: 'inactive' });
        } else {
          setState({ status: 'offline' });
          retry = window.setTimeout(() => setAttempt((n) => n + 1), RETRY_MS);
        }
      });
    return () => {
      active = false;
      window.clearTimeout(retry);
    };
  }, [projectSlug, key, attempt]);

  if (state.status === 'ready') return <TvWall project={state.project} onInactive={onInactive} />;
  const message = {
    loading: 'Opening the wall…',
    inactive: 'This display link isn’t active.',
    offline: 'Waiting for a connection…',
  }[state.status];
  return (
    <div className="flex flex-1 items-center justify-center text-center">
      <div>
        <p className="font-display text-5xl">Live Wall</p>
        <p role="status" className="mt-4 text-muted">{message}</p>
      </div>
    </div>
  );
}
