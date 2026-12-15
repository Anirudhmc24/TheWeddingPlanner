import { formatInr, parsePaise, type Paise } from '@/lib/money';

export interface CompareItem {
  description: string;
  qty: string | number;
  unit: string | null;
  clientAmount: string | number;
}
export interface CompareTerm {
  kind: 'inclusion' | 'exclusion' | 'term';
  body: string;
}
export interface CompareScheduleRow {
  label: string;
  dueOn: string | null;
  clientAmount: string | number;
}
/** Present only when `v_quote_margins` returned a row (internal roles). */
export interface CompareMargin {
  vendorCostTotal: string | number;
  margin: string | number;
  marginPct: string | number | null;
}
export interface CompareQuote {
  id: string;
  title: string;
  version: number;
  status: string;
  vendorName: string;
  categoryName: string | null;
  clientSubtotal: string | number;
  taxPct: string | number;
  clientTax: string | number;
  clientTotal: string | number;
  items: CompareItem[];
  terms: CompareTerm[];
  schedule: CompareScheduleRow[];
  margin?: CompareMargin | null;
}

export interface CategoryGroup {
  categoryName: string;
  quotes: CompareQuote[];
}

export const UNCATEGORISED = 'Uncategorised';

/** Groups by vendor category (alphabetical, Uncategorised last); quotes by vendor then version. */
export function groupByCategory(quotes: readonly CompareQuote[]): CategoryGroup[] {
  const groups = new Map<string, CompareQuote[]>();
  for (const q of quotes) {
    const key = q.categoryName?.trim() || UNCATEGORISED;
    groups.set(key, [...(groups.get(key) ?? []), q]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === UNCATEGORISED ? 1 : b === UNCATEGORISED ? -1 : a.localeCompare(b)))
    .map(([categoryName, list]) => ({
      categoryName,
      quotes: [...list].sort((a, b) => a.vendorName.localeCompare(b.vendorName) || a.version - b.version),
    }));
}

export interface ComparisonRow {
  key: string;
  label: string;
  cells: string[];
  /** Index of the cheapest cell, for the total row only. */
  lowest?: number;
}

export interface Comparison {
  columns: { id: string; title: string; subtitle: string }[];
  summary: ComparisonRow[];
  items: ComparisonRow[];
  inclusions: ComparisonRow[];
  exclusions: ComparisonRow[];
  terms: ComparisonRow[];
  schedule: ComparisonRow[];
  hasMargin: boolean;
}

const DASH = '—';
const norm = (text: string): string => text.trim().replace(/\s+/g, ' ').toLowerCase();
const money = (value: string | number): string => formatInr(parsePaise(value));

function lowestIndex(values: readonly Paise[]): number | undefined {
  if (values.length < 2) return undefined;
  let best = 0;
  values.forEach((v, i) => {
    const current = values[best];
    if (current !== undefined && v < current) best = i;
  });
  return best;
}

/** Rows keyed by normalised text; first-seen casing is the label. */
function alignBy<T>(
  quotes: readonly CompareQuote[],
  pick: (q: CompareQuote) => T[],
  keyOf: (t: T) => string,
  labelOf: (t: T) => string,
  cellOf: (t: T) => string,
): ComparisonRow[] {
  const rows = new Map<string, ComparisonRow>();
  quotes.forEach((q, col) => {
    for (const entry of pick(q)) {
      const key = norm(keyOf(entry));
      if (!key) continue;
      let row = rows.get(key);
      if (!row) {
        row = { key, label: labelOf(entry).trim(), cells: quotes.map(() => DASH) };
        rows.set(key, row);
      }
      row.cells[col] = cellOf(entry);
    }
  });
  return [...rows.values()];
}

export function buildComparison(quotes: readonly CompareQuote[], options: { showMargin: boolean }): Comparison {
  const totals = quotes.map((q) => parsePaise(q.clientTotal));
  const hasMargin = options.showMargin && quotes.some((q) => q.margin != null);

  const summary: ComparisonRow[] = [
    { key: 'subtotal', label: 'Subtotal', cells: quotes.map((q) => money(q.clientSubtotal)) },
    { key: 'tax', label: 'GST', cells: quotes.map((q) => `${money(q.clientTax)} (${String(q.taxPct)}%)`) },
    { key: 'total', label: 'Total', cells: totals.map((t) => formatInr(t)), ...lowestProp(lowestIndex(totals)) },
  ];
  if (hasMargin) {
    summary.push(
      { key: 'cost', label: 'Vendor cost', cells: quotes.map((q) => (q.margin ? money(q.margin.vendorCostTotal) : DASH)) },
      {
        key: 'margin',
        label: 'Margin',
        cells: quotes.map((q) =>
          q.margin
            ? `${money(q.margin.margin)}${q.margin.marginPct == null ? '' : ` (${String(q.margin.marginPct)}%)`}`
            : DASH,
        ),
      },
    );
  }

  return {
    columns: quotes.map((q) => ({
      id: q.id,
      title: q.vendorName,
      subtitle: `${q.title} · v${q.version} · ${q.status}`,
    })),
    summary,
    items: alignBy(
      quotes,
      (q) => q.items,
      (i) => i.description,
      (i) => i.description,
      (i) => `${money(i.clientAmount)} · ${String(Number(i.qty))}${i.unit ? ` ${i.unit}` : ''}`,
    ),
    inclusions: termRows(quotes, 'inclusion'),
    exclusions: termRows(quotes, 'exclusion'),
    terms: termRows(quotes, 'term'),
    schedule: alignBy(
      quotes,
      (q) => q.schedule,
      (s) => s.label,
      (s) => s.label,
      (s) => `${money(s.clientAmount)}${s.dueOn ? ` · ${s.dueOn}` : ''}`,
    ),
    hasMargin,
  };
}

function lowestProp(index: number | undefined): { lowest?: number } {
  return index === undefined ? {} : { lowest: index };
}

function termRows(quotes: readonly CompareQuote[], kind: CompareTerm['kind']): ComparisonRow[] {
  return alignBy(
    quotes,
    (q) => q.terms.filter((t) => t.kind === kind),
    (t) => t.body,
    (t) => t.body,
    () => '✓',
  );
}
