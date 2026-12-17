import { useEffect, useRef, useState } from 'react';
import { nextSignDelay, type SignItem } from './lib/signing';
import { signCaptures } from './queries';

/**
 * path → signed URL (null = the file isn't there). Re-signed on a timer: every 10 minutes, but
 * every 15 seconds while a shot that only just became viewable is still missing, so a reveal that
 * lands a moment before the page's clock agrees doesn't leave "didn't finish sending" on screen.
 */
export function useSignedUrls(items: readonly SignItem[]): ReadonlyMap<string, string | null> {
  const [urls, setUrls] = useState<ReadonlyMap<string, string | null>>(new Map());
  const itemsRef = useRef(items);
  useEffect(() => {
    itemsRef.current = items;
  });
  const key = items.map((i) => `${i.path}@${i.viewableAtMs}`).join('|');
  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    const list = itemsRef.current;
    const run = () => {
      signCaptures(list.map((i) => i.path)).then(
        (next) => {
          if (!active) return;
          setUrls(next);
          timer = window.setTimeout(run, nextSignDelay(list, next, Date.now()));
        },
        () => {
          // Keep the previous links and try again soon.
          if (active) timer = window.setTimeout(run, 15_000);
        },
      );
    };
    run();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [key]);
  return urls;
}
