import type { ReactNode } from 'react';
import { guestButtonQuiet } from './styles';

/** Shared pieces for the guest pages. Semantic tokens only. */

export function PageTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="mb-6 text-center">
      <h2 className="font-display text-2xl leading-snug text-balance">{title}</h2>
      {children ? <p className="mt-2 text-muted text-pretty">{children}</p> : null}
    </header>
  );
}

export function Card({ children }: { children: ReactNode }) {
  return <section className="rounded-card border border-line bg-panel p-5">{children}</section>;
}

export function Status({ error, loading, onRetry }: { error: string | null; loading: boolean; onRetry: () => void }) {
  if (error) {
    return (
      <div role="alert" className="text-center">
        <p className="text-muted">This page didn’t load. Check your connection and try again.</p>
        <button type="button" className={`${guestButtonQuiet} mt-4`} onClick={onRetry}>
          Try again
        </button>
      </div>
    );
  }
  return loading ? (
    <p role="status" className="text-center text-muted">
      One moment…
    </p>
  ) : null;
}
