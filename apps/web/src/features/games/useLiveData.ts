import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '@/lib/useAsync';

export interface LiveData<T> {
  data: T | null;
  error: string | null;
  refresh: () => void;
}

/**
 * Data that must stay fresh while it is on screen: loads on mount and when `deps` change,
 * then again on a Realtime signal, a poll, focus and coming back online. Realtime is only a
 * signal to refetch, because RLS stops it announcing a row that just became unreadable.
 * The newest request wins, and a failed refresh keeps the last good data on screen.
 */
export function useLiveData<T>(
  load: () => Promise<T>,
  subscribe: ((onChange: () => void) => () => void) | null,
  pollMs: number,
  deps: readonly unknown[],
  onError?: (error: unknown) => void,
): LiveData<T> {
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  const loadRef = useRef(load);
  const subscribeRef = useRef(subscribe);
  const onErrorRef = useRef(onError);
  const refreshRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    loadRef.current = load;
    subscribeRef.current = subscribe;
    onErrorRef.current = onError;
  });

  useEffect(() => {
    let active = true;
    let latest = 0;
    const refresh = () => {
      const mine = ++latest;
      loadRef.current().then(
        (data) => {
          if (active && mine === latest) setState({ data, error: null });
        },
        (error: unknown) => {
          if (!active || mine !== latest) return;
          setState((s) => ({ data: s.data, error: errorMessage(error) }));
          onErrorRef.current?.(error);
        },
      );
    };
    refreshRef.current = refresh;
    refresh();
    const unsubscribe = subscribeRef.current?.(refresh);
    const timer = pollMs > 0 ? window.setInterval(refresh, pollMs) : undefined;
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', refresh);
    return () => {
      active = false;
      unsubscribe?.();
      if (timer !== undefined) window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', refresh);
    };
    // The caller's deps decide when to restart; load/subscribe are read through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pollMs, ...deps]);

  const refresh = useCallback(() => refreshRef.current(), []);
  return { ...state, refresh };
}
