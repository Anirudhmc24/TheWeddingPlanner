import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Badge, ErrorLine, Field, Loading, Section } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { listQuotes } from '@/features/quotes/queries';
import { formatShortDate, todayIn } from '@/lib/dates';
import { useAction, useAsync } from '@/lib/useAsync';
import { annotateDecisions } from './lib/chain';
import { addDecision, listDecisions } from './queries';

/**
 * Append-only: decisions are never edited or deleted. To change your mind,
 * "Supersede" logs a new decision that points back at the old one.
 */
export function DecisionsPage() {
  const { projectId, project, role } = useHqProject();
  const decisions = useAsync(() => listDecisions(projectId), [projectId]);
  const quotes = useAsync(() => listQuotes(projectId), [projectId]);
  const [supersedesId, setSupersedesId] = useState<string | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  const entries = useMemo(() => annotateDecisions(decisions.data ?? []), [decisions.data]);
  const titleOf = (id: string | null) => (id ? (entries.find((d) => d.id === id)?.title ?? 'an earlier decision') : null);

  return (
    <div className="max-w-3xl space-y-3">
      <header>
        <h1 className="font-display text-base font-semibold">Decisions</h1>
        <p className="text-muted">A permanent record of what was decided, by whom and when. Entries can't be edited or deleted; supersede them instead.</p>
      </header>

      {role.canEdit ? (
        <NewDecision
          key={supersedesId ?? 'new'}
          projectId={projectId}
          today={todayIn(project.timezone)}
          supersedesId={supersedesId}
          supersedesTitle={titleOf(supersedesId)}
          quotes={quotes.data ?? []}
          titleRef={titleRef}
          onCancelSupersede={() => setSupersedesId(null)}
          onAdded={() => {
            setSupersedesId(null);
            decisions.reload();
          }}
        />
      ) : null}

      <ErrorLine message={decisions.error} />
      {decisions.loading && !decisions.data ? <Loading what="decisions" /> : null}
      {decisions.data && entries.length === 0 ? <p className="text-muted">No decisions logged yet.</p> : null}

      <ol className="space-y-2">
        {entries.map((d) => (
          <li key={d.id} className="rounded-card border border-line bg-panel p-3">
            <div className="flex items-start justify-between gap-3">
              <h2 className={`font-semibold ${d.current ? '' : 'text-muted line-through'}`}>{d.title}</h2>
              <div className="flex shrink-0 items-center gap-2">
                {d.current ? <Badge tone="ok">current</Badge> : <Badge>superseded</Badge>}
                {role.canEdit && d.current ? (
                  <button
                    type="button"
                    className={hqButtonQuiet}
                    onClick={() => {
                      setSupersedesId(d.id);
                      requestAnimationFrame(() => titleRef.current?.focus());
                    }}
                  >
                    Supersede
                  </button>
                ) : null}
              </div>
            </div>
            <p className="text-muted">
              {formatShortDate(d.decided_on)}
              {d.decided_by_names.length > 0 ? ` · ${d.decided_by_names.join(', ')}` : ''}
            </p>
            {d.body ? <p className="mt-1 whitespace-pre-wrap">{d.body}</p> : null}
            {d.supersedes_id ? <p className="mt-1 text-muted">Replaces: {titleOf(d.supersedes_id)}</p> : null}
            {d.supersededBy ? <p className="mt-1 text-muted">Replaced by: {titleOf(d.supersededBy)}</p> : null}
          </li>
        ))}
      </ol>
    </div>
  );
}

function NewDecision({
  projectId,
  today,
  supersedesId,
  supersedesTitle,
  quotes,
  titleRef,
  onCancelSupersede,
  onAdded,
}: {
  projectId: string;
  today: string;
  supersedesId: string | null;
  supersedesTitle: string | null;
  quotes: Array<{ id: string; title: string; version: number; vendors: { name: string } | null }>;
  titleRef: React.RefObject<HTMLInputElement | null>;
  onCancelSupersede: () => void;
  onAdded: () => void;
}) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [decidedOn, setDecidedOn] = useState(today);
  const [by, setBy] = useState('');
  const [quoteId, setQuoteId] = useState('');
  const { run, pending, error } = useAction();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim()) return;
    const done = await run(() =>
      addDecision({
        project_id: projectId,
        title: title.trim(),
        body: body.trim() || null,
        decided_on: decidedOn,
        decided_by_names: by.split(',').map((n) => n.trim()).filter(Boolean),
        supersedes_id: supersedesId,
        related_quotation_id: quoteId || null,
      }).then(() => true),
    );
    if (done) {
      setTitle('');
      setBody('');
      setBy('');
      setQuoteId('');
      onAdded();
    }
  }

  return (
    <Section title={supersedesId ? 'Supersede a decision' : 'Log a decision'}>
      {supersedesId ? (
        <p className="mb-2 text-muted">
          This replaces <span className="text-fg">{supersedesTitle}</span>.{' '}
          <button type="button" className="text-accent hover:underline" onClick={onCancelSupersede}>Cancel</button>
        </p>
      ) : null}
      <form onSubmit={(e) => void onSubmit(e)} className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field label="Decision"><input ref={titleRef} className={hqInput} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Go with Lotus Decor for the mandap" /></Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="Why / details"><textarea className={hqInput} rows={2} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
        </div>
        <Field label="Decided on"><input type="date" className={hqInput} value={decidedOn} onChange={(e) => setDecidedOn(e.target.value)} /></Field>
        <Field label="Decided by (comma separated)"><input className={hqInput} value={by} onChange={(e) => setBy(e.target.value)} placeholder="Chandana, Aniruddh" /></Field>
        <Field label="Related quotation">
          <select className={hqInput} value={quoteId} onChange={(e) => setQuoteId(e.target.value)}>
            <option value="">—</option>
            {quotes.map((q) => <option key={q.id} value={q.id}>{q.vendors?.name ?? 'Vendor'} · {q.title} v{q.version}</option>)}
          </select>
        </Field>
        <div className="flex items-end gap-3">
          <button type="submit" className={hqButtonPrimary} disabled={pending || !title.trim()}>{pending ? 'Saving…' : supersedesId ? 'Log replacement' : 'Log decision'}</button>
        </div>
        <div className="sm:col-span-2"><ErrorLine message={error} /></div>
      </form>
    </Section>
  );
}

export default DecisionsPage;
