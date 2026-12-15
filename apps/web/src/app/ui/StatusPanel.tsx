import type { ReactNode } from 'react';

interface StatusPanelProps {
  title: string;
  tone?: 'neutral' | 'danger';
  children?: ReactNode;
  actions?: ReactNode;
}

/** Centered full-height message for loading / blocked / empty / error states. */
export function StatusPanel({ title, tone = 'neutral', children, actions }: StatusPanelProps) {
  return (
    <div className="flex min-h-dvh items-center justify-center p-6" role={tone === 'danger' ? 'alert' : 'status'}>
      <section className="w-full max-w-sm rounded-card border border-line bg-panel p-4">
        <h1 className={`font-display text-base font-semibold ${tone === 'danger' ? 'text-danger' : 'text-fg'}`}>
          {title}
        </h1>
        {children ? <div className="mt-1 text-muted">{children}</div> : null}
        {actions ? <div className="mt-3 flex flex-wrap gap-2">{actions}</div> : null}
      </section>
    </div>
  );
}
