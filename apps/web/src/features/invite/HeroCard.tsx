import { useEffect, useState } from 'react';
import { monogramFor } from '@/lib/brand';
import { formatDateRange } from '@/lib/dates';
import { useInvite } from './InviteContext';
import { countdownTo, splitCouple } from './lib/countdown';
import type { ScheduledEvent } from './queries';
import { Lamp, Thoranam } from './ui/Decor';

/**
 * The opening of the invitation: crest, names, date, venue and countdown. It draws from the project
 * at once; the venue and countdown join when the schedule arrives, into space already held for them.
 */
export function HeroCard({ next }: { next: ScheduledEvent | null | undefined }) {
  const { project, brand } = useInvite();
  const [first, second] = splitCouple(brand.coupleNames ?? project.name);
  const dates = formatDateRange(project.starts_on, project.ends_on);

  return (
    <header className="hero-wash -mx-5 -mt-4 px-5">
      <div className="-mx-5 mb-1">
        <Thoranam />
      </div>
      <div className="hero-card border border-line bg-panel px-5 pt-8 pb-8 text-center shadow-card">
        <div aria-hidden="true" className="flex items-center justify-center gap-6">
          <Lamp />
          <div className="flex size-20 items-center justify-center rounded-full border-2 border-gold p-1">
            <span className="flex size-full items-center justify-center rounded-full border border-gold font-display text-xl">
              {monogramFor(brand, project.name)}
            </span>
          </div>
          <Lamp />
        </div>
        {dates ? <p className="mt-5 text-xs font-semibold tracking-[0.2em] text-muted uppercase">{dates}</p> : null}
        <h1 className="mt-2 font-display text-4xl leading-tight text-balance [overflow-wrap:anywhere]">
          {first}
          {second ? (
            <>
              <span className="block text-2xl text-sindoor italic"> &amp; </span>
              {second}
            </>
          ) : null}
        </h1>
        {brand.tagline ? <p className="mt-2 font-display text-muted italic">{brand.tagline}</p> : null}
        {/* Room is held while the schedule loads, and given back if there is no venue to show. */}
        {next === undefined || next?.venue ? (
          <div className="mt-4 min-h-8">
            {next?.venue ? (
              <p className="inline-block max-w-full rounded-full border border-line bg-bg px-3 py-0.5 text-sm [overflow-wrap:anywhere]">{next.venue.name}</p>
            ) : null}
          </div>
        ) : null}
        <div className="mt-3 min-h-16">{next ? <CountdownStrip target={Date.parse(next.starts_at)} /> : null}</div>
        {brand.hashtag ? <p className="mt-2 text-sm text-sindoor [overflow-wrap:anywhere]">{brand.hashtag}</p> : null}
      </div>
    </header>
  );
}

function CountdownStrip({ target }: { target: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const left = countdownTo(target, now);
  if (!left) return <p className="font-display text-lg">The celebrations have begun.</p>;
  return (
    <div role="timer" aria-label="Time until the next celebration">
      <dl className="grid grid-cols-4 divide-x divide-line border-y border-line py-2">
        {(['days', 'hours', 'minutes', 'seconds'] as const).map((unit) => (
          <div key={unit} className="flex flex-col-reverse">
            <dt className="text-[10px] tracking-widest text-muted uppercase">{unit}</dt>
            <dd className="font-sans text-2xl font-semibold tabular-nums">{left[unit]}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
