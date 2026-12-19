import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { paths } from '@/app/paths';
import { ErrorLine, Field, Loading, Section } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { formatInr, isMoneyInput, margin, marginPct, parsePaise, sumPaise, toDbNumber, toDecimalString } from '@/lib/money';
import { useAction, useAsync } from '@/lib/useAsync';
import {
  duplicateQuoteVersion,
  loadMargins,
  loadQuoteCosts,
  saveQuoteCosts,
  setItemCost,
  type QuoteCosts,
} from './cost-queries';
import { canSeeCosts } from './lib/cost-visibility';
import {
  addItem,
  addScheduleRow,
  addTerm,
  deleteItem,
  deleteQuote,
  deleteScheduleRow,
  deleteTerm,
  getQuoteDetail,
  QUOTATION_STATUSES,
  TERM_KINDS,
  updateItem,
  updateQuote,
  type QuotationItemRow,
  type QuoteDetail,
  type QuotationStatus,
  type TermKind,
} from './queries';

const money = (value: string | number | null): string => formatInr(parsePaise(value ?? 0));

export function QuoteEditorPage() {
  const { quoteId = '' } = useParams();
  const { projectId, role } = useHqProject();
  const navigate = useNavigate();
  const editable = role.kind === 'internal';
  const showCosts = canSeeCosts(role);

  const detail = useAsync(() => getQuoteDetail(quoteId), [quoteId]);
  const itemIds = detail.data?.items.map((i) => i.id) ?? [];
  // Idle (null loader) for client roles: no request for cost tables is ever created.
  const costs = useAsync(
    showCosts && detail.data ? () => loadQuoteCosts(true, quoteId, itemIds) : null,
    [quoteId, showCosts, detail.data],
  );
  const margins = useAsync(
    showCosts && detail.data ? () => loadMargins(true, projectId, [quoteId]) : null,
    [quoteId, projectId, showCosts, detail.data],
  );
  const action = useAction();
  const costsChanged = () => {
    costs.reload();
    margins.reload();
  };

  if (detail.loading && !detail.data) return <Loading what="quotation" />;
  if (detail.error) return <ErrorLine message={detail.error} />;
  if (!detail.data) {
    return (
      <p className="text-muted">
        Quotation not found. <Link className="text-accent" to={paths.hqProject(projectId, 'quotes')}>Back to quotations</Link>
      </p>
    );
  }
  const { quote, items, terms, schedule } = detail.data;
  const scheduled = sumPaise(schedule.map((s) => parsePaise(s.client_amount)));
  const total = parsePaise(quote.client_total ?? 0);

  return (
    <div className="max-w-4xl space-y-3">
      <header className="flex items-end justify-between gap-3">
        <div>
          <Link className="text-muted hover:underline" to={paths.hqProject(projectId, 'quotes')}>← Quotations</Link>
          <h1 className="font-display text-base font-semibold">
            {quote.title} <span className="text-muted">v{quote.version}</span>
          </h1>
          <p className="text-muted">
            {quote.vendors?.name ?? 'Vendor'} · <span className="tabular-nums">{money(quote.client_total)}</span> incl. GST
          </p>
        </div>
        {editable ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              className={hqButtonQuiet}
              disabled={action.pending}
              onClick={() =>
                void action.run(async () => {
                  const id = await duplicateQuoteVersion(showCosts, quote.id);
                  void navigate(paths.hqQuote(projectId, id));
                })
              }
            >
              New version
            </button>
            <button
              type="button"
              className="text-danger hover:underline"
              onClick={() =>
                void action.run(async () => {
                  if (!window.confirm(`Delete "${quote.title}" v${quote.version}? This cannot be undone.`)) return;
                  await deleteQuote(quote.id);
                  void navigate(paths.hqProject(projectId, 'quotes'));
                })
              }
            >
              Delete
            </button>
          </div>
        ) : null}
      </header>
      <ErrorLine message={action.error} />

      <HeaderForm detail={detail.data} editable={editable} onSaved={detail.reload} />

      <ItemsSection
        projectId={projectId}
        quoteId={quote.id}
        items={items}
        editable={editable}
        costs={showCosts ? (costs.data ?? { costs: null, itemCosts: [] }) : null}
        onChange={detail.reload}
        onCostChange={costsChanged}
      />

      <TermsSection projectId={projectId} quoteId={quote.id} terms={terms} editable={editable} onChange={detail.reload} />

      <ScheduleSection
        projectId={projectId}
        quoteId={quote.id}
        rows={schedule}
        editable={editable}
        onChange={detail.reload}
        mismatch={schedule.length > 0 && scheduled !== total ? `Schedule adds up to ${formatInr(scheduled)}, quote total is ${formatInr(total)}.` : null}
      />

      {showCosts ? (
        <CostPanel
          projectId={projectId}
          quote={quote}
          data={costs.data}
          loadError={costs.error ?? margins.error}
          marginRow={margins.data?.[0] ?? null}
          onChange={costsChanged}
        />
      ) : null}
    </div>
  );
}

function HeaderForm({ detail, editable, onSaved }: { detail: QuoteDetail; editable: boolean; onSaved: () => void }) {
  const { quote, items } = detail;
  const [title, setTitle] = useState(quote.title);
  const [status, setStatus] = useState<QuotationStatus>(quote.status);
  const [quotedOn, setQuotedOn] = useState(quote.quoted_on ?? '');
  const [validUntil, setValidUntil] = useState(quote.valid_until ?? '');
  const [taxPct, setTaxPct] = useState(String(quote.tax_pct));
  const [subtotal, setSubtotal] = useState(String(quote.client_subtotal));
  const [notes, setNotes] = useState(quote.notes ?? '');
  const [saved, setSaved] = useState(false);
  const { run, pending, error } = useAction();
  const hasItems = items.length > 0;
  const taxOk = isMoneyInput(taxPct) && Number(taxPct) <= 100;
  const subtotalOk = hasItems || isMoneyInput(subtotal);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim() || !taxOk || !subtotalOk) return;
    const done = await run(() =>
      updateQuote(quote.id, {
        title: title.trim(),
        status,
        quoted_on: quotedOn || null,
        valid_until: validUntil || null,
        tax_pct: toDbNumber(taxPct),
        notes: notes.trim() || null,
        // With line items the DB rolls the subtotal up; a lump-sum quote keeps it manual.
        ...(hasItems ? {} : { client_subtotal: toDbNumber(subtotal) }),
      }).then(() => true),
    );
    if (done) {
      setSaved(true);
      onSaved();
    }
  }
  const touch = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setSaved(false);
  };

  return (
    <Section title="Quotation">
      <form onSubmit={(e) => void onSubmit(e)} className="grid gap-3 sm:grid-cols-3">
        <Field label="Title"><input className={hqInput} value={title} disabled={!editable} onChange={(e) => touch(setTitle)(e.target.value)} /></Field>
        <Field label="Status">
          <select className={hqInput} value={status} disabled={!editable} onChange={(e) => touch(setStatus)(e.target.value as QuotationStatus)}>
            {QUOTATION_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </Field>
        <Field label="GST %" error={taxOk ? undefined : 'Enter 0–100'}>
          <input className={hqInput} inputMode="decimal" value={taxPct} disabled={!editable} onChange={(e) => touch(setTaxPct)(e.target.value)} />
        </Field>
        <Field label="Quoted on"><input type="date" className={hqInput} value={quotedOn} disabled={!editable} onChange={(e) => touch(setQuotedOn)(e.target.value)} /></Field>
        <Field label="Valid until"><input type="date" className={hqInput} value={validUntil} disabled={!editable} onChange={(e) => touch(setValidUntil)(e.target.value)} /></Field>
        <Field label={hasItems ? 'Subtotal (from line items)' : 'Subtotal (lump sum)'} error={subtotalOk ? undefined : 'Enter an amount'}>
          <input
            className={hqInput}
            inputMode="decimal"
            value={hasItems ? toDecimalString(parsePaise(quote.client_subtotal)) : subtotal}
            disabled={!editable || hasItems}
            onChange={(e) => touch(setSubtotal)(e.target.value)}
          />
        </Field>
        <div className="sm:col-span-3">
          <Field label="Notes"><textarea className={hqInput} rows={2} value={notes} disabled={!editable} onChange={(e) => touch(setNotes)(e.target.value)} /></Field>
        </div>
        <dl className="flex gap-6 tabular-nums sm:col-span-3">
          <div><dt className="text-muted">Subtotal</dt><dd>{money(quote.client_subtotal)}</dd></div>
          <div><dt className="text-muted">GST</dt><dd>{money(quote.client_tax)}</dd></div>
          <div><dt className="text-muted">Total</dt><dd className="font-semibold">{money(quote.client_total)}</dd></div>
        </dl>
        {editable ? (
          <div className="flex items-center gap-3 sm:col-span-3">
            <button type="submit" className={hqButtonPrimary} disabled={pending || !title.trim() || !taxOk || !subtotalOk}>
              {pending ? 'Saving…' : 'Save quotation'}
            </button>
            {saved ? <span className="text-ok">Saved.</span> : null}
            <ErrorLine message={error} />
          </div>
        ) : null}
      </form>
    </Section>
  );
}

function ItemsSection({
  projectId,
  quoteId,
  items,
  editable,
  costs,
  onChange,
  onCostChange,
}: {
  projectId: string;
  quoteId: string;
  items: QuotationItemRow[];
  editable: boolean;
  /** null for client roles: the cost column does not exist for them. */
  costs: QuoteCosts | null;
  onChange: () => void;
  onCostChange: () => void;
}) {
  const { run, error } = useAction();
  const [description, setDescription] = useState('');
  const [qty, setQty] = useState('1');
  const [unit, setUnit] = useState('');
  const [price, setPrice] = useState('');
  const canAdd = description.trim() && isMoneyInput(qty) && isMoneyInput(price);
  const costFor = (itemId: string) => costs?.itemCosts.find((c) => c.item_id === itemId)?.vendor_unit_cost;

  async function onAdd(event: FormEvent) {
    event.preventDefault();
    if (!canAdd) return;
    const created = await run(() =>
      addItem({
        project_id: projectId,
        quotation_id: quoteId,
        description: description.trim(),
        qty: toDbNumber(qty),
        unit: unit.trim() || null,
        client_unit_price: toDbNumber(price),
        sort: items.length,
      }),
    );
    if (created) {
      setDescription('');
      setQty('1');
      setUnit('');
      setPrice('');
      onChange();
    }
  }

  return (
    <Section title="Line items">
      <table className="w-full tabular-nums">
        <thead>
          <tr className="text-left text-muted">
            <th className="py-1 pr-2 font-normal">Item</th>
            <th className="py-1 pr-2 font-normal">Qty</th>
            <th className="py-1 pr-2 font-normal">Unit</th>
            <th className="py-1 pr-2 text-right font-normal">Price</th>
            <th className="py-1 pr-2 text-right font-normal">Amount</th>
            {costs ? <th className="py-1 pr-2 text-right font-normal">Vendor cost 🔒</th> : null}
            <th />
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <ItemRow
              key={`${item.id}:${item.description}:${item.qty}:${item.unit}:${item.client_unit_price}:${costFor(item.id) ?? ''}`}
              item={item}
              editable={editable}
              projectId={projectId}
              costValue={costs ? (costFor(item.id) ?? null) : undefined}
              onChange={onChange}
              onCostChange={onCostChange}
            />
          ))}
          {items.length === 0 ? (
            <tr><td colSpan={7} className="py-2 text-muted">No line items. Use the lump-sum subtotal above, or add items.</td></tr>
          ) : null}
        </tbody>
      </table>
      {editable ? (
        <form onSubmit={(e) => void onAdd(e)} className="mt-2 flex flex-wrap items-end gap-2">
          <Field label="Item"><input className={hqInput} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
          <Field label="Qty"><input className={`${hqInput} w-20`} inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
          <Field label="Unit"><input className={`${hqInput} w-24`} value={unit} onChange={(e) => setUnit(e.target.value)} /></Field>
          <Field label="Price (₹)"><input className={`${hqInput} w-28`} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
          <button type="submit" className={hqButtonQuiet} disabled={!canAdd}>Add item</button>
        </form>
      ) : null}
      <ErrorLine message={error} />
    </Section>
  );
}

function ItemRow({
  item,
  editable,
  projectId,
  costValue,
  onChange,
  onCostChange,
}: {
  item: QuotationItemRow;
  editable: boolean;
  projectId: string;
  costValue: number | null | undefined;
  onChange: () => void;
  onCostChange: () => void;
}) {
  const [description, setDescription] = useState(item.description);
  const [qty, setQty] = useState(String(item.qty));
  const [unit, setUnit] = useState(item.unit ?? '');
  const [price, setPrice] = useState(toDecimalString(parsePaise(item.client_unit_price)));
  const [cost, setCost] = useState(costValue == null ? '' : toDecimalString(parsePaise(costValue)));
  const { run, error } = useAction();

  const dirty =
    description.trim() !== item.description ||
    qty !== String(item.qty) ||
    unit.trim() !== (item.unit ?? '') ||
    price !== toDecimalString(parsePaise(item.client_unit_price));
  const valid = description.trim() !== '' && isMoneyInput(qty) && isMoneyInput(price);

  async function save() {
    if (!dirty || !valid) return;
    const done = await run(() =>
      updateItem(item.id, {
        description: description.trim(),
        qty: toDbNumber(qty),
        unit: unit.trim() || null,
        client_unit_price: toDbNumber(price),
      }).then(() => true),
    );
    if (done) onChange();
  }

  async function saveCost() {
    const current = costValue == null ? '' : toDecimalString(parsePaise(costValue));
    if (cost.trim() === current) return;
    if (cost.trim() !== '' && !isMoneyInput(cost)) return;
    const done = await run(() => setItemCost(true, item.id, projectId, cost.trim() === '' ? null : cost.trim()).then(() => true));
    if (done) onCostChange();
  }

  const input = `${hqInput} !py-0.5`;
  return (
    <tr className="border-t border-line">
      <td className="pr-2"><input className={input} value={description} disabled={!editable} onChange={(e) => setDescription(e.target.value)} onBlur={() => void save()} aria-label="Item description" /></td>
      <td className="w-20 pr-2"><input className={input} inputMode="decimal" value={qty} disabled={!editable} onChange={(e) => setQty(e.target.value)} onBlur={() => void save()} aria-label="Quantity" /></td>
      <td className="w-24 pr-2"><input className={input} value={unit} disabled={!editable} onChange={(e) => setUnit(e.target.value)} onBlur={() => void save()} aria-label="Unit" /></td>
      <td className="w-28 pr-2"><input className={`${input} text-right`} inputMode="decimal" value={price} disabled={!editable} onChange={(e) => setPrice(e.target.value)} onBlur={() => void save()} aria-label="Unit price" /></td>
      <td className="w-28 pr-2 text-right">{money(item.client_amount)}</td>
      {costValue !== undefined ? (
        <td className="w-28 pr-2">
          <input className={`${input} text-right`} inputMode="decimal" value={cost} placeholder="—" onChange={(e) => setCost(e.target.value)} onBlur={() => void saveCost()} aria-label="Vendor unit cost" />
        </td>
      ) : null}
      <td className="w-16 text-right">
        {editable ? (
          <button type="button" className="text-danger hover:underline" onClick={() => void run(async () => { await deleteItem(item.id); onChange(); })}>
            Remove
          </button>
        ) : null}
        {error ? <span role="alert" className="block text-danger">{error}</span> : null}
      </td>
    </tr>
  );
}

const TERM_TITLES: Record<TermKind, string> = { inclusion: 'Inclusions', exclusion: 'Exclusions', term: 'Terms' };

function TermsSection({
  projectId,
  quoteId,
  terms,
  editable,
  onChange,
}: {
  projectId: string;
  quoteId: string;
  terms: QuoteDetail['terms'];
  editable: boolean;
  onChange: () => void;
}) {
  const [drafts, setDrafts] = useState<Record<TermKind, string>>({ inclusion: '', exclusion: '', term: '' });
  const { run, error } = useAction();

  async function onAdd(kind: TermKind, event: FormEvent) {
    event.preventDefault();
    const body = drafts[kind].trim();
    if (!body) return;
    const done = await run(() =>
      addTerm({ project_id: projectId, quotation_id: quoteId, kind, body, sort: terms.filter((t) => t.kind === kind).length }).then(() => true),
    );
    if (done) {
      setDrafts((d) => ({ ...d, [kind]: '' }));
      onChange();
    }
  }

  return (
    <Section title="Inclusions, exclusions and terms">
      <div className="grid gap-3 md:grid-cols-3">
        {TERM_KINDS.map((kind) => (
          <div key={kind}>
            <h3 className="font-semibold">{TERM_TITLES[kind]}</h3>
            <ul className="space-y-1">
              {terms.filter((t) => t.kind === kind).map((t) => (
                <li key={t.id} className="flex justify-between gap-2">
                  <span>{t.body}</span>
                  {editable ? (
                    <button type="button" className="text-danger hover:underline" aria-label={`Remove ${t.body}`} onClick={() => void run(async () => { await deleteTerm(t.id); onChange(); })}>×</button>
                  ) : null}
                </li>
              ))}
              {terms.every((t) => t.kind !== kind) ? <li className="text-muted">None</li> : null}
            </ul>
            {editable ? (
              <form onSubmit={(e) => void onAdd(kind, e)} className="mt-1 flex gap-1">
                <input className={hqInput} value={drafts[kind]} onChange={(e) => setDrafts((d) => ({ ...d, [kind]: e.target.value }))} aria-label={`Add ${kind}`} />
                <button type="submit" className={hqButtonQuiet} disabled={!drafts[kind].trim()}>Add</button>
              </form>
            ) : null}
          </div>
        ))}
      </div>
      <ErrorLine message={error} />
    </Section>
  );
}

function ScheduleSection({
  projectId,
  quoteId,
  rows,
  editable,
  mismatch,
  onChange,
}: {
  projectId: string;
  quoteId: string;
  rows: QuoteDetail['schedule'];
  editable: boolean;
  mismatch: string | null;
  onChange: () => void;
}) {
  const [label, setLabel] = useState('');
  const [dueOn, setDueOn] = useState('');
  const [amount, setAmount] = useState('');
  const { run, error } = useAction();
  const canAdd = label.trim() && isMoneyInput(amount);

  async function onAdd(event: FormEvent) {
    event.preventDefault();
    if (!canAdd) return;
    const done = await run(() =>
      addScheduleRow({ project_id: projectId, quotation_id: quoteId, label: label.trim(), due_on: dueOn || null, client_amount: toDbNumber(amount), sort: rows.length }).then(() => true),
    );
    if (done) {
      setLabel('');
      setDueOn('');
      setAmount('');
      onChange();
    }
  }

  return (
    <Section title="Payment schedule">
      <table className="w-full tabular-nums">
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="h-7 border-t border-line first:border-t-0">
              <td className="pr-3">{r.label}</td>
              <td className="pr-3 text-muted">{r.due_on ?? 'No date'}</td>
              <td className="pr-3 text-right">{money(r.client_amount)}</td>
              <td className="w-16 text-right">
                {editable ? <button type="button" className="text-danger hover:underline" onClick={() => void run(async () => { await deleteScheduleRow(r.id); onChange(); })}>Remove</button> : null}
              </td>
            </tr>
          ))}
          {rows.length === 0 ? <tr><td className="text-muted">No schedule yet.</td></tr> : null}
        </tbody>
      </table>
      {mismatch ? <p className="mt-1 text-warn-text">{mismatch}</p> : null}
      {editable ? (
        <form onSubmit={(e) => void onAdd(e)} className="mt-2 flex flex-wrap items-end gap-2">
          <Field label="Milestone"><input className={hqInput} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Advance" /></Field>
          <Field label="Due"><input type="date" className={hqInput} value={dueOn} onChange={(e) => setDueOn(e.target.value)} /></Field>
          <Field label="Amount (₹)"><input className={`${hqInput} w-28`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
          <button type="submit" className={hqButtonQuiet} disabled={!canAdd}>Add</button>
        </form>
      ) : null}
      <ErrorLine message={error} />
    </Section>
  );
}

/** 🔒 Mounted only when canSeeCosts(role): clients never render or load this. */
function CostPanel({
  projectId,
  quote,
  data,
  loadError,
  marginRow,
  onChange,
}: {
  projectId: string;
  quote: QuoteDetail['quote'];
  data: QuoteCosts | null;
  loadError: string | null;
  marginRow: { margin: number | null; margin_pct: number | null; vendor_cost_total: number | null } | null;
  onChange: () => void;
}) {
  const [taxPct, setTaxPct] = useState<string | null>(null);
  const [subtotal, setSubtotal] = useState<string | null>(null);
  const [notes, setNotes] = useState<string | null>(null);
  const { run, pending, error } = useAction();
  const costs = data?.costs ?? null;
  const hasItemCosts = (data?.itemCosts.length ?? 0) > 0;
  const taxValue = taxPct ?? String(costs?.vendor_tax_pct ?? 0);
  const subtotalValue = subtotal ?? toDecimalString(parsePaise(costs?.vendor_subtotal ?? 0));
  const valid = isMoneyInput(taxValue) && Number(taxValue) <= 100 && (hasItemCosts || isMoneyInput(subtotalValue));

  const clientTotal = parsePaise(quote.client_total ?? 0);
  const costTotal = parsePaise(marginRow?.vendor_cost_total ?? costs?.vendor_cost_total ?? 0);
  const marginValue = margin(clientTotal, costTotal);

  async function onSave(event: FormEvent) {
    event.preventDefault();
    if (!valid) return;
    const done = await run(() =>
      saveQuoteCosts(true, quote.id, projectId, {
        vendor_tax_pct: taxValue,
        notes: (notes ?? costs?.notes ?? '').trim() || null,
        ...(hasItemCosts ? {} : { vendor_subtotal: subtotalValue }),
      }).then(() => true),
    );
    if (done) {
      setTaxPct(null);
      setSubtotal(null);
      setNotes(null);
      onChange();
    }
  }

  return (
    <Section title="Vendor cost and margin (internal only 🔒)">
      <ErrorLine message={loadError} />
      <form onSubmit={(e) => void onSave(e)} className="grid gap-3 sm:grid-cols-3">
        <Field label={hasItemCosts ? 'Vendor subtotal (from item costs)' : 'Vendor subtotal (lump sum)'}>
          <input className={hqInput} inputMode="decimal" value={subtotalValue} disabled={hasItemCosts} onChange={(e) => setSubtotal(e.target.value)} />
        </Field>
        <Field label="Vendor GST %">
          <input className={hqInput} inputMode="decimal" value={taxValue} onChange={(e) => setTaxPct(e.target.value)} />
        </Field>
        <Field label="Cost notes">
          <input className={hqInput} value={notes ?? costs?.notes ?? ''} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <dl className="flex gap-6 tabular-nums sm:col-span-3">
          <div><dt className="text-muted">Client total</dt><dd>{formatInr(clientTotal)}</dd></div>
          <div><dt className="text-muted">Vendor cost</dt><dd>{formatInr(costTotal)}</dd></div>
          <div>
            <dt className="text-muted">Margin</dt>
            <dd className={marginValue < 0n ? 'text-danger' : 'text-ok'}>
              {formatInr(marginValue)} {marginPct(clientTotal, costTotal) ? `(${marginPct(clientTotal, costTotal)}%)` : ''}
            </dd>
          </div>
        </dl>
        <div className="flex items-center gap-3 sm:col-span-3">
          <button type="submit" className={hqButtonPrimary} disabled={pending || !valid}>{pending ? 'Saving…' : 'Save costs'}</button>
          <ErrorLine message={error} />
        </div>
      </form>
    </Section>
  );
}

export default QuoteEditorPage;
