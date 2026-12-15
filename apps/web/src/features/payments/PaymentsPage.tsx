import { useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { paths } from '@/app/paths';
import { Badge, ErrorLine, Field, Loading, Section } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { canSeeCosts } from '@/features/quotes/lib/cost-visibility';
import { listQuotes } from '@/features/quotes/queries';
import { listVendors } from '@/features/vendors/queries';
import { formatShortDate, todayIn } from '@/lib/dates';
import { formatInr, isMoneyInput, parsePaise, toDbNumber } from '@/lib/money';
import { useAction, useAsync } from '@/lib/useAsync';
import { dueState, percentPaid, totals, type DueState } from './lib/progress';
import { listPayouts, recordPayout } from './payout-queries';
import {
  deletePayment,
  listPayments,
  listScheduleProgress,
  PAYMENT_METHODS,
  recordPayment,
  signReceipt,
  type PaymentListItem,
  type PaymentMethod,
} from './queries';

const money = (v: string | number | null): string => formatInr(parsePaise(v ?? 0));
const STATE_TONE: Record<DueState, 'ok' | 'danger' | 'warn' | 'muted'> = {
  paid: 'ok',
  overdue: 'danger',
  'due-soon': 'warn',
  upcoming: 'muted',
  undated: 'muted',
};

export function PaymentsPage() {
  const { projectId, orgId, project, role } = useHqProject();
  const today = todayIn(project.timezone);
  const payments = useAsync(() => listPayments(projectId), [projectId]);
  const progress = useAsync(() => listScheduleProgress(projectId), [projectId]);
  const quotes = useAsync(() => listQuotes(projectId), [projectId]);
  const vendors = useAsync(() => listVendors(orgId, false), [orgId]);
  const reload = () => {
    payments.reload();
    progress.reload();
  };

  const quoteName = useMemo(() => {
    const names = new Map<string, string>();
    for (const q of quotes.data ?? []) names.set(q.id, `${q.vendors?.name ?? 'Vendor'} · ${q.title} v${q.version}`);
    return names;
  }, [quotes.data]);

  const rows = progress.data ?? [];
  const sum = totals(rows);
  const byQuote = new Map<string, typeof rows>();
  for (const r of rows) byQuote.set(r.quotationId, [...(byQuote.get(r.quotationId) ?? []), r]);

  return (
    <div className="max-w-5xl space-y-3">
      <header>
        <h1 className="font-display text-base font-semibold">Payments</h1>
        <p className="text-muted">What has been paid against each quotation's schedule.</p>
      </header>

      <Section title="Schedule progress">
        <ErrorLine message={progress.error} />
        {progress.loading && !progress.data ? <Loading what="schedules" /> : null}
        {progress.data && rows.length === 0 ? <p className="text-muted">No payment schedules yet. Add them on a quotation.</p> : null}
        {rows.length > 0 ? (
          <p className="mb-2 tabular-nums text-muted">
            Due {formatInr(sum.due)} · paid <span className="text-ok">{formatInr(sum.paid)}</span> · outstanding{' '}
            <span className="text-fg">{formatInr(sum.outstanding)}</span>
          </p>
        ) : null}
        <div className="space-y-3">
          {[...byQuote.entries()].map(([quoteId, list]) => (
            <div key={quoteId}>
              <Link className="text-accent hover:underline" to={paths.hqQuote(projectId, quoteId)}>
                {quoteName.get(quoteId) ?? 'Quotation'}
              </Link>
              <table className="w-full tabular-nums">
                <tbody>
                  {list.map((r) => {
                    const state = dueState(r, today);
                    const pct = percentPaid(parsePaise(r.paidAmount), parsePaise(r.clientAmount));
                    return (
                      <tr key={r.scheduleId} className="h-7 border-t border-line">
                        <td className="w-40 pr-3">{r.label}</td>
                        <td className="w-28 pr-3 text-muted">{r.dueOn ? formatShortDate(r.dueOn) : 'No date'}</td>
                        <td className="pr-3">
                          <div className="h-1.5 w-full rounded-card bg-bg" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${r.label} paid`}>
                            <div className="h-1.5 rounded-card bg-ok" style={{ width: `${pct}%` }} />
                          </div>
                        </td>
                        <td className="w-44 pr-3 text-right">
                          {money(r.paidAmount)} / {money(r.clientAmount)}
                        </td>
                        <td className="w-20 text-right">
                          <Badge tone={STATE_TONE[state]}>{state}</Badge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      </Section>

      {role.canEdit ? (
        <RecordPayment
          orgId={orgId}
          projectId={projectId}
          today={today}
          vendors={vendors.data ?? []}
          quotes={quotes.data ?? []}
          schedule={rows}
          onSaved={reload}
        />
      ) : null}

      <Section title="Ledger">
        <ErrorLine message={payments.error} />
        {payments.loading && !payments.data ? <Loading what="payments" /> : null}
        {payments.data ? <Ledger payments={payments.data} quoteName={quoteName} editable={role.canEdit} onChange={reload} /> : null}
      </Section>

      {canSeeCosts(role) ? <Payouts orgId={orgId} projectId={projectId} today={today} vendors={vendors.data ?? []} quotes={quotes.data ?? []} /> : null}
    </div>
  );
}

type VendorOption = { id: string; name: string };
type QuoteOption = { id: string; vendor_id: string; title: string; version: number };

function RecordPayment({
  orgId,
  projectId,
  today,
  vendors,
  quotes,
  schedule,
  onSaved,
}: {
  orgId: string;
  projectId: string;
  today: string;
  vendors: VendorOption[];
  quotes: QuoteOption[];
  schedule: Array<{ scheduleId: string; quotationId: string; label: string }>;
  onSaved: () => void;
}) {
  const [amount, setAmount] = useState('');
  const [paidOn, setPaidOn] = useState(today);
  const [method, setMethod] = useState<PaymentMethod>('upi');
  const [vendorId, setVendorId] = useState('');
  const [quotationId, setQuotationId] = useState('');
  const [scheduleId, setScheduleId] = useState('');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [receipt, setReceipt] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const { run, pending, error } = useAction();
  const valid = isMoneyInput(amount) && parsePaise(amount) > 0n && paidOn !== '';
  const vendorQuotes = quotes.filter((q) => !vendorId || q.vendor_id === vendorId);
  const quoteSchedule = schedule.filter((s) => s.quotationId === quotationId);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!valid) return;
    const done = await run(() =>
      recordPayment({
        orgId,
        projectId,
        amount: toDbNumber(amount),
        paidOn,
        method,
        direction: 'client_to_vendor',
        vendorId: vendorId || null,
        quotationId: quotationId || null,
        scheduleId: scheduleId || null,
        reference: reference.trim() || null,
        notes: notes.trim() || null,
        receipt,
      }).then(() => true),
    );
    if (done) {
      setAmount('');
      setReference('');
      setNotes('');
      setScheduleId('');
      setReceipt(null);
      setFileKey((k) => k + 1);
      onSaved();
    }
  }

  return (
    <Section title="Record a payment">
      <form onSubmit={(e) => void onSubmit(e)} className="grid gap-3 sm:grid-cols-4">
        <Field label="Amount (₹)" error={amount && !valid ? 'Enter an amount above 0' : undefined}>
          <input className={hqInput} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Paid on"><input type="date" className={hqInput} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} /></Field>
        <Field label="Method">
          <select className={hqInput} value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
            {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{m.replace('_', ' ')}</option>)}
          </select>
        </Field>
        <Field label="Reference / UTR"><input className={hqInput} value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
        <Field label="Vendor">
          <select className={hqInput} value={vendorId} onChange={(e) => { setVendorId(e.target.value); setQuotationId(''); setScheduleId(''); }}>
            <option value="">—</option>
            {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </Field>
        <Field label="Quotation">
          <select className={hqInput} value={quotationId} onChange={(e) => { setQuotationId(e.target.value); setScheduleId(''); }}>
            <option value="">—</option>
            {vendorQuotes.map((q) => <option key={q.id} value={q.id}>{q.title} v{q.version}</option>)}
          </select>
        </Field>
        <Field label="Schedule milestone">
          <select className={hqInput} value={scheduleId} onChange={(e) => setScheduleId(e.target.value)} disabled={!quotationId}>
            <option value="">—</option>
            {quoteSchedule.map((s) => <option key={s.scheduleId} value={s.scheduleId}>{s.label}</option>)}
          </select>
        </Field>
        <Field label="Receipt (image or PDF)">
          <input key={fileKey} type="file" accept="image/*,application/pdf" onChange={(e) => setReceipt(e.target.files?.[0] ?? null)} />
        </Field>
        <div className="sm:col-span-4"><Field label="Notes"><input className={hqInput} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field></div>
        <div className="flex items-center gap-3 sm:col-span-4">
          <button type="submit" className={hqButtonPrimary} disabled={pending || !valid}>{pending ? 'Saving…' : 'Record payment'}</button>
          <ErrorLine message={error} />
        </div>
      </form>
    </Section>
  );
}

function Ledger({
  payments,
  quoteName,
  editable,
  onChange,
}: {
  payments: PaymentListItem[];
  quoteName: Map<string, string>;
  editable: boolean;
  onChange: () => void;
}) {
  const { run, error } = useAction();
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const total = payments.reduce((acc, p) => acc + parsePaise(p.amount), 0n);

  async function openReceipt(path: string) {
    setReceiptError(null);
    try {
      window.open(await signReceipt(path), '_blank', 'noopener');
    } catch (e) {
      setReceiptError(e instanceof Error ? e.message : 'Could not open receipt');
    }
  }

  return (
    <>
      <table className="w-full tabular-nums">
        <thead>
          <tr className="text-left text-muted">
            <th className="py-1 pr-3 font-normal">Date</th>
            <th className="py-1 pr-3 font-normal">Vendor</th>
            <th className="py-1 pr-3 font-normal">For</th>
            <th className="py-1 pr-3 font-normal">Method</th>
            <th className="py-1 pr-3 text-right font-normal">Amount</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {payments.map((p) => (
            <tr key={p.id} className="h-7 border-t border-line">
              <td className="pr-3">{formatShortDate(p.paid_on)}</td>
              <td className="pr-3">{p.vendors?.name ?? '—'}</td>
              <td className="pr-3 text-muted">{p.quotation_id ? (quoteName.get(p.quotation_id) ?? 'Quotation') : (p.notes ?? '')}</td>
              <td className="pr-3">{p.method.replace('_', ' ')}{p.reference ? ` · ${p.reference}` : ''}</td>
              <td className="pr-3 text-right">{money(p.amount)}</td>
              <td className="w-32 text-right">
                {p.receipt_path ? (
                  <button type="button" className="text-accent hover:underline" onClick={() => void openReceipt(p.receipt_path ?? '')}>Receipt</button>
                ) : null}{' '}
                {editable ? (
                  <button
                    type="button"
                    className="text-danger hover:underline"
                    onClick={() =>
                      void run(async () => {
                        if (!window.confirm(`Delete the ${money(p.amount)} payment from ${formatShortDate(p.paid_on)}?`)) return;
                        await deletePayment(p);
                        onChange();
                      })
                    }
                  >
                    Delete
                  </button>
                ) : null}
              </td>
            </tr>
          ))}
          {payments.length === 0 ? <tr><td colSpan={6} className="py-2 text-muted">No payments recorded yet.</td></tr> : null}
        </tbody>
        {payments.length > 0 ? (
          <tfoot>
            <tr className="border-t border-line font-semibold">
              <td colSpan={4} className="py-1">Total paid</td>
              <td className="pr-3 text-right">{formatInr(total)}</td>
              <td />
            </tr>
          </tfoot>
        ) : null}
      </table>
      <ErrorLine message={error ?? receiptError} />
    </>
  );
}

/** 🔒 Mounted only when canSeeCosts(role): clients never render this or request vendor_payouts. */
function Payouts({ orgId, projectId, today, vendors, quotes }: { orgId: string; projectId: string; today: string; vendors: VendorOption[]; quotes: QuoteOption[] }) {
  const payouts = useAsync(() => listPayouts(true, projectId), [projectId]);
  const [vendorId, setVendorId] = useState('');
  const [quotationId, setQuotationId] = useState('');
  const [amount, setAmount] = useState('');
  const [paidOn, setPaidOn] = useState(today);
  const [method, setMethod] = useState<PaymentMethod>('bank_transfer');
  const [reference, setReference] = useState('');
  const [receipt, setReceipt] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const { run, pending, error } = useAction();
  const valid = vendorId !== '' && isMoneyInput(amount) && parsePaise(amount) > 0n;
  const total = (payouts.data ?? []).reduce((acc, p) => acc + parsePaise(p.amount), 0n);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!valid) return;
    const done = await run(() =>
      recordPayout(true, { orgId, projectId, vendorId, quotationId: quotationId || null, amount, paidOn, method, reference: reference.trim() || null, notes: null, receipt }).then(() => true),
    );
    if (done) {
      setAmount('');
      setReference('');
      setReceipt(null);
      setFileKey((k) => k + 1);
      payouts.reload();
    }
  }

  return (
    <Section title="Vendor payouts (internal only 🔒)">
      <p className="mb-2 text-muted">What the agency actually paid vendors. Never shown to the couple or family.</p>
      <ErrorLine message={payouts.error} />
      <table className="mb-3 w-full tabular-nums">
        <tbody>
          {(payouts.data ?? []).map((p) => (
            <tr key={p.id} className="h-7 border-t border-line first:border-t-0">
              <td className="pr-3">{formatShortDate(p.paid_on)}</td>
              <td className="pr-3">{p.vendors?.name ?? '—'}</td>
              <td className="pr-3">{p.method.replace('_', ' ')}{p.reference ? ` · ${p.reference}` : ''}</td>
              <td className="text-right">{money(p.amount)}</td>
            </tr>
          ))}
          {payouts.data && payouts.data.length === 0 ? <tr><td className="text-muted">No payouts recorded.</td></tr> : null}
        </tbody>
        {(payouts.data?.length ?? 0) > 0 ? (
          <tfoot><tr className="border-t border-line font-semibold"><td colSpan={3} className="py-1">Total paid out</td><td className="text-right">{formatInr(total)}</td></tr></tfoot>
        ) : null}
      </table>
      <form onSubmit={(e) => void onSubmit(e)} className="grid gap-3 sm:grid-cols-4">
        <Field label="Vendor">
          <select className={hqInput} value={vendorId} onChange={(e) => { setVendorId(e.target.value); setQuotationId(''); }}>
            <option value="">Choose…</option>
            {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </Field>
        <Field label="Quotation">
          <select className={hqInput} value={quotationId} onChange={(e) => setQuotationId(e.target.value)}>
            <option value="">—</option>
            {quotes.filter((q) => q.vendor_id === vendorId).map((q) => <option key={q.id} value={q.id}>{q.title} v{q.version}</option>)}
          </select>
        </Field>
        <Field label="Amount (₹)"><input className={hqInput} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label="Paid on"><input type="date" className={hqInput} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} /></Field>
        <Field label="Method">
          <select className={hqInput} value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
            {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{m.replace('_', ' ')}</option>)}
          </select>
        </Field>
        <Field label="Reference"><input className={hqInput} value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
        <Field label="Receipt"><input key={fileKey} type="file" accept="image/*,application/pdf" onChange={(e) => setReceipt(e.target.files?.[0] ?? null)} /></Field>
        <div className="flex items-end gap-3">
          <button type="submit" className={hqButtonQuiet} disabled={pending || !valid}>{pending ? 'Saving…' : 'Record payout'}</button>
        </div>
        <div className="sm:col-span-4"><ErrorLine message={error} /></div>
      </form>
    </Section>
  );
}

export default PaymentsPage;
