import type { ReactNode } from 'react';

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
  return <p className="text-muted">Loading {what}…</p>;
}

export function Badge({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'ok' | 'warn' | 'danger' | 'accent' }) {
  const color = { muted: 'text-muted', ok: 'text-ok', warn: 'text-warn-text', danger: 'text-danger', accent: 'text-accent' }[tone];
  return <span className={`rounded-card border border-line px-1.5 text-xs ${color}`}>{children}</span>;
}
