import { useState, type FormEvent } from 'react';
import { ErrorLine, Field, Loading, Section } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { listQuotes } from '@/features/quotes/queries';
import { formatInr, isMoneyInput, parsePaise, toDbNumber, toDecimalString } from '@/lib/money';
import { useAction, useAsync } from '@/lib/useAsync';
import { rollupBudget, type BudgetLineInput, type CategoryRollup } from './lib/rollup';
import { addCategory, addLine, deleteCategory, deleteLine, loadBudget, updateCategory, updateLine } from './queries';

type QuoteOption = { id: string; title: string; version: number; vendors: { name: string } | null };

export function BudgetPage() {
  const { projectId, role } = useHqProject();
  const editable = role.canEdit;
  const budget = useAsync(() => loadBudget(projectId), [projectId]);
  const quotes = useAsync(() => listQuotes(projectId), [projectId]);

  if (budget.loading && !budget.data) return <Loading what="budget" />;
  if (budget.error) return <ErrorLine message={budget.error} />;
  const data = budget.data;
  if (!data) return null;
  const rollup = rollupBudget(data.categories, data.lines);

  return (
    <div className="max-w-5xl space-y-3">
      <header>
        <h1 className="font-display text-base font-semibold">Budget</h1>
        <p className="text-muted">Planned vs committed (accepted quotes) vs paid. Lines linked to a quotation follow it automatically.</p>
      </header>

      <dl className="grid grid-cols-2 gap-3 tabular-nums sm:grid-cols-4">
        <Stat label="Planned" value={formatInr(rollup.planned)} />
        <Stat label="Committed" value={formatInr(rollup.committed)} />
        <Stat label="Paid" value={formatInr(rollup.paid)} tone="text-ok" />
        <Stat label="Remaining" value={formatInr(rollup.remaining)} tone={rollup.remaining < 0n ? 'text-danger' : 'text-fg'} />
      </dl>

      {rollup.categories.map((category) => (
        <CategoryCard
          key={category.id}
          category={category}
          quoteByLine={data.quoteByLine}
          quotes={quotes.data ?? []}
          projectId={projectId}
          editable={editable}
          onChange={budget.reload}
        />
      ))}
      {rollup.categories.length === 0 ? <p className="text-muted">No budget categories yet.</p> : null}

      {editable ? <AddCategory projectId={projectId} nextSort={data.categories.length} onAdded={budget.reload} /> : null}
    </div>
  );
}

function Stat({ label, value, tone = 'text-fg' }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-card border border-line bg-panel px-3 py-2">
      <dt className="text-muted">{label}</dt>
      <dd className={`text-base font-semibold ${tone}`}>{value}</dd>
    </div>
  );
}

function AddCategory({ projectId, nextSort, onAdded }: { projectId: string; nextSort: number; onAdded: () => void }) {
  const [name, setName] = useState('');
  const [planned, setPlanned] = useState('');
  const { run, pending, error } = useAction();
  const valid = name.trim() !== '' && (planned === '' || isMoneyInput(planned));

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!valid) return;
    const done = await run(() =>
      addCategory({ project_id: projectId, name: name.trim(), planned_amount: planned ? toDbNumber(planned) : 0, sort: nextSort }).then(() => true),
    );
    if (done) {
      setName('');
      setPlanned('');
      onAdded();
    }
  }

  return (
    <Section title="Add category">
      <form onSubmit={(e) => void onSubmit(e)} className="flex flex-wrap items-end gap-2">
        <Field label="Name"><input className={hqInput} value={name} onChange={(e) => setName(e.target.value)} placeholder="Catering" /></Field>
        <Field label="Target (₹, optional)"><input className={`${hqInput} w-36`} inputMode="decimal" value={planned} onChange={(e) => setPlanned(e.target.value)} /></Field>
        <button type="submit" className={hqButtonPrimary} disabled={pending || !valid}>Add category</button>
        <ErrorLine message={error} />
      </form>
    </Section>
  );
}

function CategoryCard({
  category,
  quoteByLine,
  quotes,
  projectId,
  editable,
  onChange,
}: {
  category: CategoryRollup;
  quoteByLine: Record<string, string | null>;
  quotes: QuoteOption[];
  projectId: string;
  editable: boolean;
  onChange: () => void;
}) {
  const [target, setTarget] = useState(toDecimalString(category.target));
  const [label, setLabel] = useState('');
  const [planned, setPlanned] = useState('');
  const [quoteId, setQuoteId] = useState('');
  const { run, error } = useAction();
  const canAdd = label.trim() !== '' && (planned === '' || isMoneyInput(planned));

  async function saveTarget() {
    if (!isMoneyInput(target)) return;
    await run(async () => {
      await updateCategory(category.id, { planned_amount: toDbNumber(target) });
      onChange();
    });
  }

  async function onAdd(event: FormEvent) {
    event.preventDefault();
    if (!canAdd) return;
    const done = await run(() =>
      addLine({
        project_id: projectId,
        category_id: category.id,
        label: label.trim(),
        planned_amount: planned ? toDbNumber(planned) : 0,
        quotation_id: quoteId || null,
      }).then(() => true),
    );
    if (done) {
      setLabel('');
      setPlanned('');
      setQuoteId('');
      onChange();
    }
  }

  return (
    <Section
      title={category.name}
      actions={
        editable ? (
          <button
            type="button"
            className="text-danger hover:underline"
            onClick={() =>
              void run(async () => {
                if (!window.confirm(`Delete "${category.name}" and its ${category.lineItems.length} line(s)?`)) return;
                await deleteCategory(category.id);
                onChange();
              })
            }
          >
            Delete category
          </button>
        ) : null
      }
    >
      <dl className="mb-2 flex flex-wrap items-end gap-6 tabular-nums">
        <div>
          <dt className="text-muted">Planned</dt>
          <dd className="font-semibold">{formatInr(category.planned)}</dd>
        </div>
        <div><dt className="text-muted">Committed</dt><dd>{formatInr(category.committed)}</dd></div>
        <div><dt className="text-muted">Paid</dt><dd className="text-ok">{formatInr(category.paid)}</dd></div>
        <div>
          <dt className="text-muted">Remaining</dt>
          <dd className={category.overBudget ? 'text-danger' : ''}>{formatInr(category.remaining)}{category.overBudget ? ' · over budget' : ''}</dd>
        </div>
        {editable ? (
          <label className="ml-auto block">
            <span className="text-muted">Category target (₹, 0 = sum of lines)</span>
            <input
              className={`${hqInput} w-36`}
              inputMode="decimal"
              value={target === '0.00' ? '' : target}
              placeholder="0"
              onChange={(e) => setTarget(e.target.value)}
              onBlur={() => void saveTarget()}
            />
          </label>
        ) : null}
      </dl>

      <table className="w-full tabular-nums">
        <thead>
          <tr className="text-left text-muted">
            <th className="py-1 pr-3 font-normal">Line</th>
            <th className="py-1 pr-3 font-normal">Quotation</th>
            <th className="py-1 pr-3 text-right font-normal">Planned</th>
            <th className="py-1 pr-3 text-right font-normal">Committed</th>
            <th className="py-1 pr-3 text-right font-normal">Paid</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {category.lineItems.map((line) => (
            <LineRow key={`${line.lineId}:${line.plannedAmount}`} line={line} quote={quotes.find((q) => q.id === quoteByLine[line.lineId])} editable={editable} onChange={onChange} />
          ))}
          {category.lineItems.length === 0 ? <tr><td colSpan={6} className="py-2 text-muted">No lines yet.</td></tr> : null}
        </tbody>
      </table>

      {editable ? (
        <form onSubmit={(e) => void onAdd(e)} className="mt-2 flex flex-wrap items-end gap-2">
          <Field label="Line"><input className={hqInput} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Wedding lunch" /></Field>
          <Field label="Planned (₹)"><input className={`${hqInput} w-32`} inputMode="decimal" value={planned} onChange={(e) => setPlanned(e.target.value)} /></Field>
          <Field label="Follow quotation">
            <select className={hqInput} value={quoteId} onChange={(e) => setQuoteId(e.target.value)}>
              <option value="">—</option>
              {quotes.map((q) => <option key={q.id} value={q.id}>{q.vendors?.name ?? 'Vendor'} · {q.title} v{q.version}</option>)}
            </select>
          </Field>
          <button type="submit" className={hqButtonQuiet} disabled={!canAdd}>Add line</button>
        </form>
      ) : null}
      <ErrorLine message={error} />
    </Section>
  );
}

function LineRow({ line, quote, editable, onChange }: { line: BudgetLineInput; quote: QuoteOption | undefined; editable: boolean; onChange: () => void }) {
  const [planned, setPlanned] = useState(toDecimalString(parsePaise(line.plannedAmount)));
  const { run, error } = useAction();

  async function save() {
    if (!isMoneyInput(planned) || planned === toDecimalString(parsePaise(line.plannedAmount))) return;
    await run(async () => {
      await updateLine(line.lineId, { planned_amount: toDbNumber(planned) });
      onChange();
    });
  }

  return (
    <tr className="h-7 border-t border-line">
      <td className="pr-3">{line.label}</td>
      <td className="pr-3 text-muted">{quote ? `${quote.vendors?.name ?? 'Vendor'} · ${quote.title} v${quote.version}` : '—'}</td>
      <td className="w-32 pr-3 text-right">
        {editable ? (
          <input className={`${hqInput} !py-0.5 text-right`} inputMode="decimal" value={planned} onChange={(e) => setPlanned(e.target.value)} onBlur={() => void save()} aria-label={`Planned for ${line.label}`} />
        ) : (
          formatInr(parsePaise(line.plannedAmount))
        )}
      </td>
      <td className="pr-3 text-right">{formatInr(parsePaise(line.committedAmount))}</td>
      <td className="pr-3 text-right text-ok">{formatInr(parsePaise(line.paidAmount))}</td>
      <td className="w-16 text-right">
        {editable ? (
          <button type="button" className="text-danger hover:underline" onClick={() => void run(async () => { await deleteLine(line.lineId); onChange(); })}>Remove</button>
        ) : null}
        {error ? <span role="alert" className="block text-danger">{error}</span> : null}
      </td>
    </tr>
  );
}

export default BudgetPage;
