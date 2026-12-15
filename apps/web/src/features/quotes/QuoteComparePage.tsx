import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router';
import { paths } from '@/app/paths';
import { ErrorLine, Loading, Section } from '@/app/ui/layout';
import { hqButtonQuiet } from '@/app/ui/styles';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { useAsync } from '@/lib/useAsync';
import { loadMargins } from './cost-queries';
import { buildComparison, groupByCategory, type CompareQuote, type ComparisonRow } from './lib/compare';
import { canSeeCosts } from './lib/cost-visibility';
import { listQuotes, loadCompareData } from './queries';

/** Side-by-side quotes by category. Margin rows appear only when v_quote_margins returns rows. */
export function QuoteComparePage() {
  const { projectId, role } = useHqProject();
  const showCosts = canSeeCosts(role);
  const [params, setParams] = useSearchParams();
  const ids = useMemo(() => (params.get('q') ?? '').split(',').filter(Boolean).slice(0, 6), [params]);

  const all = useAsync(() => listQuotes(projectId), [projectId]);
  const data = useAsync(ids.length ? () => loadCompareData(projectId, ids) : null, [projectId, ids.join(',')]);
  const margins = useAsync(showCosts && ids.length ? () => loadMargins(true, projectId, ids) : null, [projectId, showCosts, ids.join(',')]);

  const quotes: CompareQuote[] = useMemo(
    () =>
      (data.data ?? []).map(({ quote, items, terms, schedule }) => {
        const m = margins.data?.find((row) => row.quotation_id === quote.id);
        return {
          id: quote.id,
          title: quote.title,
          version: quote.version,
          status: quote.status,
          vendorName: quote.vendors?.name ?? 'Vendor',
          categoryName: quote.vendors?.vendor_categories?.name ?? null,
          clientSubtotal: quote.client_subtotal,
          taxPct: quote.tax_pct,
          clientTax: quote.client_tax ?? 0,
          clientTotal: quote.client_total ?? 0,
          items: items.map((i) => ({ description: i.description, qty: i.qty, unit: i.unit, clientAmount: i.client_amount ?? 0 })),
          terms: terms.map((t) => ({ kind: t.kind, body: t.body })),
          schedule: schedule.map((s) => ({ label: s.label, dueOn: s.due_on, clientAmount: s.client_amount })),
          margin: m && m.vendor_cost_total !== null && m.margin !== null ? { vendorCostTotal: m.vendor_cost_total, margin: m.margin, marginPct: m.margin_pct } : null,
        };
      }),
    [data.data, margins.data],
  );

  const groups = groupByCategory(quotes);
  const toggle = (id: string) => {
    const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
    setParams(next.length ? { q: next.join(',') } : {}, { replace: true });
  };

  return (
    <div className="space-y-3">
      <header>
        <Link className="text-muted hover:underline" to={paths.hqProject(projectId, 'quotes')}>← Quotations</Link>
        <h1 className="font-display text-base font-semibold">Compare quotations</h1>
        <p className="text-muted">Pick up to 6. Quotes are compared within each category.</p>
      </header>

      <Section title="Choose quotes">
        <ErrorLine message={all.error} />
        {all.loading && !all.data ? <Loading what="quotations" /> : null}
        <div className="flex flex-wrap gap-2">
          {(all.data ?? []).map((q) => (
            <label key={q.id} className={`${hqButtonQuiet} flex items-center gap-1`}>
              <input type="checkbox" checked={ids.includes(q.id)} onChange={() => toggle(q.id)} disabled={!ids.includes(q.id) && ids.length >= 6} />
              {q.vendors?.name ?? 'Vendor'} · {q.title} v{q.version}
            </label>
          ))}
        </div>
      </Section>

      <ErrorLine message={data.error ?? margins.error} />
      {ids.length === 0 ? <p className="text-muted">Select two or more quotations to compare.</p> : null}
      {data.loading && !data.data ? <Loading what="comparison" /> : null}

      {groups.map((group) => {
        const c = buildComparison(group.quotes, { showMargin: showCosts });
        return (
          <Section key={group.categoryName} title={group.categoryName}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-max tabular-nums">
                <thead>
                  <tr className="text-left">
                    <th className="py-1 pr-3 font-normal text-muted" />
                    {c.columns.map((col) => (
                      <th key={col.id} className="py-1 pr-3 align-bottom">
                        <Link className="text-accent hover:underline" to={paths.hqQuote(projectId, col.id)}>{col.title}</Link>
                        <div className="font-normal text-muted">{col.subtitle}</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <Rows rows={c.summary} />
                  <Block title="Line items" rows={c.items} span={c.columns.length + 1} />
                  <Block title="Inclusions" rows={c.inclusions} span={c.columns.length + 1} />
                  <Block title="Exclusions" rows={c.exclusions} span={c.columns.length + 1} />
                  <Block title="Terms" rows={c.terms} span={c.columns.length + 1} />
                  <Block title="Payment schedule" rows={c.schedule} span={c.columns.length + 1} />
                </tbody>
              </table>
            </div>
          </Section>
        );
      })}
    </div>
  );
}

function Rows({ rows }: { rows: ComparisonRow[] }) {
  return (
    <>
      {rows.map((row) => (
        <tr key={row.key} className="h-7 border-t border-line">
          <th className="pr-3 text-left font-normal text-muted">{row.label}</th>
          {row.cells.map((cell, i) => (
            <td key={i} className={`pr-3 ${row.lowest === i ? 'font-semibold text-ok' : ''}`}>{cell}</td>
          ))}
        </tr>
      ))}
    </>
  );
}

function Block({ title, rows, span }: { title: string; rows: ComparisonRow[]; span: number }) {
  if (rows.length === 0) return null;
  return (
    <>
      <tr className="border-t border-line">
        <th colSpan={span} className="pt-2 text-left">{title}</th>
      </tr>
      <Rows rows={rows} />
    </>
  );
}

export default QuoteComparePage;
