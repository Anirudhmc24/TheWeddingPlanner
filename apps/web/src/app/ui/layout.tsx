import type { ReactNode } from 'react';
import { Icon, type IconName } from './icons';

export function Section({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-card border border-line bg-panel">
      <div className="flex items-center justify-between border-b border-line px-3 py-1.5">
        <h2 className="font-semibold">{title}</h2>
        {actions}
      </div>
      <div className="p-3">{children}</div>
    </section>
  );
}

/** Title, one line of context and the page's single primary action. */
export function PageHeader({ title, description, action }: { title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-2">
      <div>
        <h1 className="text-lg leading-tight font-semibold">{title}</h1>
        {description ? <p className="text-muted">{description}</p> : null}
      </div>
      {action}
    </header>
  );
}

export interface Kpi {
  label: string;
  value: ReactNode;
  tone?: 'ok' | 'warn' | 'danger' | undefined;
}

const KPI_TONES = { ok: 'text-ok', warn: 'text-warn-text', danger: 'text-danger' };

export function KpiStrip({ items }: { items: readonly Kpi[] }) {
  return (
    <dl className="grid grid-cols-2 gap-2 tabular-nums sm:grid-cols-4">
      {items.map((item) => (
        <div key={item.label} className="rounded-card border border-line bg-panel px-3 py-2">
          <dt className="text-xs tracking-wide text-muted uppercase">{item.label}</dt>
          <dd className={`text-lg font-semibold [overflow-wrap:anywhere] ${item.tone ? KPI_TONES[item.tone] : ''}`}>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function EmptyState({ icon, note, action }: { icon: IconName; note: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-6 text-center">
      <span className="flex size-9 items-center justify-center rounded-full bg-well text-muted">
        <Icon name={icon} />
      </span>
      <p className="text-muted">{note}</p>
      {action}
    </div>
  );
}

/** Initials in a circle, for people and vendors. Decorative: the name is always beside it. */
export function Initials({ name }: { name: string }) {
  const words = name.trim().split(/\s+/);
  const initials = [words[0], words.length > 1 ? words.at(-1) : undefined].map((w) => w?.charAt(0).toUpperCase() ?? '').join('');
  return (
    <span aria-hidden="true" className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-well text-[10px] font-semibold text-fg">
      {initials}
    </span>
  );
}

export function Field({ label, error, children }: { label: string; error?: string | undefined; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-muted">{label}</span>
      {children}
      {error ? <span className="block text-danger">{error}</span> : null}
    </label>
  );
}

export function ErrorLine({ message }: { message: string | null }) {
  return message ? (
    <p role="alert" className="text-danger">
      {message}
    </p>
  ) : null;
}

export function Loading({ what }: { what: string }) {
  return (
    <div className="space-y-2">
      <span className="sr-only">Loading {what}…</span>
      <div aria-hidden="true" className="skeleton h-4 w-2/3" />
      <div aria-hidden="true" className="skeleton h-4 w-full" />
      <div aria-hidden="true" className="skeleton h-4 w-1/2" />
    </div>
  );
}

const BADGE_TONES = {
  muted: 'bg-well text-muted',
  ok: 'bg-ok/10 text-ok',
  warn: 'bg-warn/10 text-warn-text',
  danger: 'bg-danger-soft text-danger',
  accent: 'bg-accent/10 text-accent',
};

export function Badge({ children, tone = 'muted' }: { children: ReactNode; tone?: keyof typeof BADGE_TONES }) {
  return <span className={`inline-block rounded-full px-2 text-xs font-medium ${BADGE_TONES[tone]}`}>{children}</span>;
}
