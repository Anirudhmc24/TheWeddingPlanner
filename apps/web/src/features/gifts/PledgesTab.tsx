import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Badge, ErrorLine, Field, Section } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import type { EffectiveRole } from '@/features/projects/lib/role';
import { formatShortDate } from '@/lib/dates';
import { formatInr, isMoneyInput, parsePaise } from '@/lib/money';
import { useAction } from '@/lib/useAsync';
import type { PledgeStatus } from './lib/pledge';
import {
  canDeletePledges, formatTotals, formatWhen, giverLabel, matchesPledgeFilter, PLEDGE_FILTERS, pledgeTotals, STATUS_KEYS, STATUS_LABEL, statusTone,
  type PledgeFilter, type PledgeRow,
} from './lib/reconcile';
import { deletePledge, recordGift, setBankReference, setPledgeStatus, type Experience, type GiftRetention, type PaymentMethod } from './queries';

const METHOD_LABEL: Record<PaymentMethod, string> = { upi: 'UPI', bank_transfer: 'Bank transfer', cash: 'Cash', card: 'Card', cheque: 'Cheque', other: 'Other' };
const HQ_METHODS: readonly PaymentMethod[] = ['upi', 'bank_transfer', 'cash', 'card', 'cheque', 'other'];

interface Props {
  projectId: string;
  rows: readonly PledgeRow[];
  experiences: readonly Experience[];
  retention: GiftRetention | null;
  timeZone: string;
  role: EffectiveRole;
  onChanged: () => void;
}

export function PledgesTab({ projectId, rows, experiences, retention, timeZone, role, onChanged }: Props) {
  const [filter, setFilter] = useState<PledgeFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { run, pending, error } = useAction();
  const shown = useMemo(() => rows.filter((r) => matchesPledgeFilter(r, filter)), [rows, filter]);
  const totals = useMemo(() => pledgeTotals(rows), [rows]);
  const selected = rows.find((r) => r.id === selectedId) ?? null;
  const canDelete = canDeletePledges(role);

  async function apply(id: string, status: PledgeStatus) {
    await run(async () => {
      await setPledgeStatus(id, status);
      onChanged();
    });
  }

  // R / U / C / P act on the selected row, unless a field has focus.
  const applyRef = useRef(apply);
  useEffect(() => {
    applyRef.current = apply;
  });
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const el = event.target;
      if (el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const status = STATUS_KEYS[event.key.toLowerCase()];
      if (status && selectedId) {
        event.preventDefault();
        void applyRef.current(selectedId, status);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedId]);

  return (
    <div className="space-y-3">
      <Section
        title={`Gifts (${shown.length})`}
        actions={
          <div role="group" aria-label="Filter" className="flex gap-1">
            {PLEDGE_FILTERS.map((f) => (
              <button key={f.id} type="button" aria-pressed={filter === f.id} className={filter === f.id ? hqButtonPrimary : hqButtonQuiet} onClick={() => setFilter(f.id)}>
                {f.label}
              </button>
            ))}
          </div>
        }
      >
        <p className="mb-2 tabular-nums text-muted">{formatTotals(totals)}</p>
        {shown.length === 0 ? (
          <p className="text-muted">{rows.length === 0 ? 'No gifts yet. Blessings guests send appear here, and you can record one yourself below.' : 'No gifts match.'}</p>
        ) : (
          <table className="w-full tabular-nums">
            <thead>
              <tr className="text-left text-muted">
                <th className="px-2 py-1 font-normal">From</th>
                <th className="px-2 py-1 font-normal">For</th>
                <th className="px-2 py-1 text-right font-normal">Amount</th>
                <th className="px-2 py-1 font-normal">How</th>
                <th className="px-2 py-1 font-normal">When</th>
                <th className="px-2 py-1 font-normal">Status</th>
                <th className="px-2 py-1 font-normal">Thanked</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr
                  key={r.id}
                  aria-selected={r.id === selectedId}
                  className={`cursor-pointer border-t border-line ${r.id === selectedId ? 'bg-bg' : ''}`}
                  onClick={() => {
                    setSelectedId(r.id);
                    setConfirmDelete(false);
                  }}
                >
                  <td className="px-2 py-1">{giverLabel(r)}</td>
                  <td className="px-2 py-1">{r.experienceTitle ?? 'The couple'}</td>
                  <td className="px-2 py-1 text-right">{formatInr(parsePaise(r.amount))}</td>
                  <td className="px-2 py-1">{METHOD_LABEL[r.method]}</td>
                  <td className="px-2 py-1">{formatWhen(r.pledged_at, timeZone)}</td>
                  <td className="px-2 py-1">
                    <Badge tone={statusTone(r.status)}>{STATUS_LABEL[r.status]}</Badge>
                  </td>
                  <td className="px-2 py-1">{r.thank_you_sent_at ? 'Yes' : r.status === 'received' ? 'Not yet' : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <ErrorLine message={error} />
      </Section>

      {selected ? (
        <Section title={`${giverLabel(selected)} · ${formatInr(parsePaise(selected.amount))}`}>
          <div className="flex flex-wrap items-center gap-2">
            {(Object.entries(STATUS_KEYS) as Array<[string, PledgeStatus]>).map(([key, status]) => (
              <button key={status} type="button" className={selected.status === status ? hqButtonPrimary : hqButtonQuiet} disabled={pending || selected.status === status} onClick={() => void apply(selected.id, status)}>
                {STATUS_LABEL[status]} <kbd className="text-xs text-muted">{key.toUpperCase()}</kbd>
              </button>
            ))}
            {canDelete ? (
              confirmDelete ? (
                <>
                  <button
                    type="button"
                    className={hqButtonQuiet}
                    disabled={pending}
                    onClick={() =>
                      void run(async () => {
                        await deletePledge(selected.id);
                        setSelectedId(null);
                        setConfirmDelete(false);
                        onChanged();
                      })
                    }
                  >
                    Delete for good
                  </button>
                  <button type="button" className={hqButtonQuiet} onClick={() => setConfirmDelete(false)}>
                    Keep it
                  </button>
                </>
              ) : (
                <button type="button" className={hqButtonQuiet} onClick={() => setConfirmDelete(true)}>
                  Delete…
                </button>
              )
            ) : (
              <span className="text-muted">To remove a gift, mark it Cancelled.</span>
            )}
          </div>
          <ReferenceField key={selected.id} row={selected} disabled={selected.anonymised_at !== null} onSaved={onChanged} />
        </Section>
      ) : null}

      <RecordGift projectId={projectId} experiences={experiences} onSaved={onChanged} />

      {retention ? (
        <p className="text-muted">
          Guest names on gifts are removed from {retention.anonymiseAt ? formatShortDate(retention.anonymiseAt.slice(0, 10)) : 'a year after the wedding'}; the amounts stay.{' '}
          {retention.pledgesWithNames} gift{retention.pledgesWithNames === 1 ? '' : 's'} still carr{retention.pledgesWithNames === 1 ? 'ies' : 'y'} a name.{' '}
          {retention.purgeEnabled ? '' : 'Automatic removal is switched off for now.'}
        </p>
      ) : null}
    </div>
  );
}

function ReferenceField({ row, disabled, onSaved }: { row: PledgeRow; disabled: boolean; onSaved: () => void }) {
  const [value, setValue] = useState(row.bank_reference ?? '');
  const { run, pending, error } = useAction();
  return (
    <form
      className="mt-3 flex items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          await setBankReference(row.id, value);
          onSaved();
        });
      }}
    >
      <div className="w-72">
        <Field label="Bank or UPI reference (HQ only)">
          <input className={hqInput} value={value} maxLength={80} disabled={disabled} onChange={(e) => setValue(e.target.value)} />
        </Field>
      </div>
      <button type="submit" className={hqButtonQuiet} disabled={pending || disabled || value.trim() === (row.bank_reference ?? '')}>
        Save reference
      </button>
      <ErrorLine message={error} />
    </form>
  );
}

function RecordGift({ projectId, experiences, onSaved }: { projectId: string; experiences: readonly Experience[]; onSaved: () => void }) {
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [experienceId, setExperienceId] = useState('');
  const [received, setReceived] = useState(true);
  const { run, pending, error } = useAction();
  const valid = isMoneyInput(amount) && parsePaise(amount) >= 100n;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid) return;
    const saved = await run(async () => {
      await recordGift(projectId, { name, amount, method, experienceId: experienceId || null, received });
      return true;
    });
    if (saved) {
      setName('');
      setAmount('');
      onSaved();
    }
  }

  return (
    <Section title="Record a gift">
      <form onSubmit={(e) => void submit(e)} className="grid grid-cols-5 items-end gap-3">
        <Field label="From">
          <input className={hqInput} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Amount (₹)">
          <input className={hqInput} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="How">
          <select className={hqInput} value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
            {HQ_METHODS.map((m) => (
              <option key={m} value={m}>
                {METHOD_LABEL[m]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="For">
          <select className={hqInput} value={experienceId} onChange={(e) => setExperienceId(e.target.value)}>
            <option value="">The couple</option>
            {experiences.map((x) => (
              <option key={x.id} value={x.id}>
                {x.title}
              </option>
            ))}
          </select>
        </Field>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={received} onChange={(e) => setReceived(e.target.checked)} />
            Already received
          </label>
          <button type="submit" className={hqButtonPrimary} disabled={pending || !valid}>
            {pending ? 'Saving…' : 'Record'}
          </button>
        </div>
      </form>
      <ErrorLine message={error} />
    </Section>
  );
}
