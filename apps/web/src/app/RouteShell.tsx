interface RouteShellProps {
  title: string;
  phase: string;
  note?: string;
}

/** Placeholder for a route whose feature lands in a later PLAN.md phase. */
export function RouteShell({ title, phase, note }: RouteShellProps) {
  return (
    <section className="rounded-card border border-line bg-panel p-4">
      <h1 className="font-display text-lg font-semibold text-fg capitalize">{title}</h1>
      <p className="mt-1 text-muted">
        Shell only — implemented in {phase}.{note ? ` ${note}` : ''}
      </p>
    </section>
  );
}
