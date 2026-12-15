import type { ReactNode } from 'react';

interface InviteNoticeProps {
  title: string;
  children?: ReactNode;
  onRetry?: () => void;
}

/** Full-screen warm fallback for the loading, invalid-link and offline states. */
export function InviteNotice({ title, children, onRetry }: InviteNoticeProps) {
  return (
    <div className="flex min-h-dvh items-center justify-center px-6">
      <section className="w-full max-w-sm text-center" role="status">
        <div
          aria-hidden="true"
          className="mx-auto mb-6 size-16 rounded-full border-2 border-sindoor/60"
        />
        <h1 className="font-display text-2xl leading-snug">{title}</h1>
        {children ? <p className="mt-3 text-muted">{children}</p> : null}
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="mt-6 rounded-card bg-accent px-6 py-3 font-medium text-accent-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Try again
          </button>
        ) : null}
      </section>
    </div>
  );
}
