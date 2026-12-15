import { useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { paths } from '@/app/paths';
import { Badge, ErrorLine, Field, Loading, Section } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { listVendors } from '@/features/vendors/queries';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { formatInr, parsePaise } from '@/lib/money';
import { useAction, useAsync } from '@/lib/useAsync';
import { createQuote, listQuotes, type QuoteListItem, type QuotationStatus } from './queries';

const STATUS_TONE: Record<QuotationStatus, 'muted' | 'ok' | 'warn' | 'danger' | 'accent'> = {
  draft: 'muted',
  received: 'accent',
  shortlisted: 'warn',
  accepted: 'ok',
  rejected: 'danger',
  expired: 'muted',
};

export function QuotesPage() {
  const { projectId, orgId, role } = useHqProject();
  const internal = role.kind === 'internal';
  const quotes = useAsync(() => listQuotes(projectId), [projectId]);
  const navigate = useNavigate();
  const [selected, setSelected] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);

  // Newest version per vendor+title leads; older versions sit under it.
  const groups = useMemo(() => {
    const byCategory = new Map<string, Map<string, QuoteListItem[]>>();
    for (const q of quotes.data ?? []) {
      const category = q.vendors?.vendor_categories?.name ?? 'Uncategorised';
      const key = `${q.vendor_id}|${q.title}`;
      const bucket = byCategory.get(category) ?? new Map<string, QuoteListItem[]>();
      bucket.set(key, [...(bucket.get(key) ?? []), q].sort((a, b) => b.version - a.version));
      byCategory.set(category, bucket);
    }
    return [...byCategory.entries()].sort(([a], [b]) => (a === 'Uncategorised' ? 1 : b === 'Uncategorised' ? -1 : a.localeCompare(b)));
  }, [quotes.data]);

  const toggle = (id: string) => setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  return (
    <div className="space-y-3">
      <header className="flex items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-base font-semibold">Quotations</h1>
          <p className="text-muted">Client prices by vendor category. Tick two or more to compare.</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className={hqButtonQuiet}
            disabled={selected.length < 2}
            onClick={() => void navigate(paths.hqQuoteCompare(projectId, selected))}
          >
            Compare ({selected.length})
          </button>
          {internal ? (
            <button type="button" className={hqButtonPrimary} onClick={() => setAdding((v) => !v)}>
              {adding ? 'Close' : 'New quote'}
            </button>
          ) : null}
        </div>
      </header>

      {adding && internal ? <NewQuote orgId={orgId} projectId={projectId} onCreated={(id) => void navigate(paths.hqQuote(projectId, id))} /> : null}

      <ErrorLine message={quotes.error} />
      {quotes.loading && !quotes.data ? <Loading what="quotations" /> : null}
      {quotes.data && quotes.data.length === 0 ? <p className="text-muted">No quotations yet.</p> : null}

      {groups.map(([category, bucket]) => (
        <Section key={category} title={category}>
          <table className="w-full tabular-nums">
            <tbody>
              {[...bucket.values()].flatMap((versions) =>
                versions.map((q, index) => (
                  <tr key={q.id} className={`h-7 border-t border-line first:border-t-0 ${index > 0 ? 'text-muted' : ''}`}>
                    <td className="w-6">
                      <input type="checkbox" aria-label={`Compare ${q.title} v${q.version}`} checked={selected.includes(q.id)} onChange={() => toggle(q.id)} />
                    </td>
                    <td className="pr-3">{index === 0 ? q.vendors?.name ?? '—' : ''}</td>
                    <td className="pr-3">
                      <Link className="text-accent hover:underline" to={paths.hqQuote(projectId, q.id)}>
                        {q.title}
                      </Link>{' '}
                      <span className="text-muted">v{q.version}</span>
                    </td>
                    <td className="pr-3"><Badge tone={STATUS_TONE[q.status]}>{q.status}</Badge></td>
                    <td className="text-right">{formatInr(parsePaise(q.client_total ?? 0))}</td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </Section>
      ))}
    </div>
  );
}

function NewQuote({ orgId, projectId, onCreated }: { orgId: string; projectId: string; onCreated: (id: string) => void }) {
  const vendors = useAsync(() => listVendors(orgId, false), [orgId]);
  const [vendorId, setVendorId] = useState('');
  const [title, setTitle] = useState('');
  const { run, pending, error } = useAction();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!vendorId || !title.trim()) return;
    const created = await run(() => createQuote({ project_id: projectId, vendor_id: vendorId, title: title.trim() }));
    if (created) onCreated(created.id);
  }

  return (
    <Section title="New quotation">
      <form onSubmit={(e) => void onSubmit(e)} className="flex flex-wrap items-end gap-3">
        <Field label="Vendor">
          <select className={hqInput} value={vendorId} onChange={(e) => setVendorId(e.target.value)} required>
            <option value="">Choose…</option>
            {(vendors.data ?? []).map((v) => (
              <option key={v.id} value={v.id}>{v.name}</option>
            ))}
          </select>
        </Field>
        <Field label="Title">
          <input className={hqInput} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Wedding-day decor" required />
        </Field>
        <button type="submit" className={hqButtonPrimary} disabled={pending || !vendorId || !title.trim()}>
          {pending ? 'Creating…' : 'Create'}
        </button>
        <ErrorLine message={error ?? vendors.error} />
      </form>
    </Section>
  );
}

export default QuotesPage;
