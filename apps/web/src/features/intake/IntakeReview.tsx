import { useMemo, useState, type ChangeEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { paths } from '@/app/paths';
import { Badge, ErrorLine, Field, Loading, Section } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { listCategories, listVendors, type VendorCategoryRow, type VendorListItem } from '@/features/vendors/queries';
import { formatInr } from '@/lib/money';
import { useAction, useAsync } from '@/lib/useAsync';
import {
  formFromExtracted,
  newKey,
  normaliseAmount,
  parseExtracted,
  payloadFromForm,
  previewTotals,
  validateForm,
  type ExtractedQuote,
  type ReviewForm,
  type TermKind,
} from './lib/extracted';
import { approveIntake, rejectIntake, runExtraction, signIntakeFiles, type IntakeRow } from './queries';

export function IntakeReview({ row, orgId, projectId, onChanged }: { row: IntakeRow; orgId: string; projectId: string; onChanged: () => void }) {
  const categories = useAsync(() => listCategories(orgId), [orgId]);
  const vendors = useAsync(() => listVendors(orgId, false), [orgId]);
  const pathKey = row.attachment_paths.join('|');
  const signed = useAsync(() => signIntakeFiles(row.attachment_paths), [pathKey]);

  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Section title="Source (unchanged evidence)">
        <Evidence row={row} urls={signed.data ?? {}} signing={signed.loading} signError={signed.error} />
      </Section>
      <div className="space-y-3">
        <ErrorLine message={categories.error ?? vendors.error} />
        <Decision row={row} projectId={projectId} categories={categories.data} vendors={vendors.data} onChanged={onChanged} />
      </div>
    </div>
  );
}

function Evidence({ row, urls, signing, signError }: { row: IntakeRow; urls: Record<string, string>; signing: boolean; signError: string | null }) {
  return (
    <div className="space-y-3">
      <p className="text-muted">
        {row.source.replace('_', ' ')} · {new Date(row.created_at).toLocaleString()}
      </p>
      {row.raw_text ? <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-card border border-line bg-bg p-2">{row.raw_text}</pre> : null}
      <ErrorLine message={signError} />
      {signing && row.attachment_paths.length > 0 ? <Loading what="attachments" /> : null}
      <ul className="space-y-2">
        {row.attachment_paths.map((path) => {
          const url = urls[path];
          const name = path.split('/').pop() ?? path;
          const isImage = /\.(jpe?g|png|webp|gif)$/i.test(name);
          return (
            <li key={path}>
              {url && isImage ? <img src={url} alt={name} className="max-h-96 w-full rounded-card border border-line object-contain" /> : null}
              {url ? (
                <a className="text-accent hover:underline" href={url} target="_blank" rel="noreferrer noopener">
                  {name}
                </a>
              ) : (
                <span className="text-muted">{name}</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Decision({
  row,
  projectId,
  categories,
  vendors,
  onChanged,
}: {
  row: IntakeRow;
  projectId: string;
  categories: VendorCategoryRow[] | null;
  vendors: VendorListItem[] | null;
  onChanged: () => void;
}) {
  const action = useAction();

  if (row.status === 'approved') {
    return (
      <Section title="Approved">
        <p>Vendor and quotation were created from this item.</p>
        {row.created_quotation_id ? (
          <Link className="text-accent hover:underline" to={paths.hqQuote(row.project_id ?? projectId, row.created_quotation_id)}>
            Open the quotation
          </Link>
        ) : null}
      </Section>
    );
  }
  if (row.status === 'rejected') {
    return (
      <Section title="Rejected">
        <p className="text-muted">{row.rejected_reason ?? 'No reason given.'}</p>
      </Section>
    );
  }
  if (row.status === 'extracting') {
    return (
      <Section title="Extracting…">
        <p className="text-muted">Reading the message and attachments. This updates by itself.</p>
        <button type="button" className={`${hqButtonQuiet} mt-2`} onClick={onChanged}>
          Refresh
        </button>
      </Section>
    );
  }
  if (!categories || !vendors) return <Loading what="vendors" />;

  const rerun = async () => {
    await action.run(() => runExtraction(row.id));
    onChanged(); // pick up `extracted` / `failed` even when the call itself errored
  };
  return (
    <>
      {row.status === 'failed' ? (
        <p role="alert" className="text-danger">
          Extraction failed{row.extraction_error ? ` (${row.extraction_error})` : ''}. You can retry, or fill the form in by hand.
        </p>
      ) : null}
      {row.status === 'pending' ? <p className="text-warn-text">Not extracted yet. Run extraction, or fill the form in by hand.</p> : null}
      <ReviewEditor
        key={`${row.id}:${row.updated_at}`}
        row={row}
        projectId={projectId}
        categories={categories}
        vendors={vendors}
        onRerun={() => void rerun()}
        rerunning={action.pending}
        rerunError={action.error}
        onChanged={onChanged}
      />
    </>
  );
}

function ReviewEditor({
  row,
  projectId,
  categories,
  vendors,
  onRerun,
  rerunning,
  rerunError,
  onChanged,
}: {
  row: IntakeRow;
  projectId: string;
  categories: VendorCategoryRow[];
  vendors: VendorListItem[];
  onRerun: () => void;
  rerunning: boolean;
  rerunError: string | null;
  onChanged: () => void;
}) {
  const navigate = useNavigate();
  const extracted: ExtractedQuote | null = useMemo(() => parseExtracted(row.extracted), [row.extracted]);
  const [form, setForm] = useState<ReviewForm>(() => {
    const initial = formFromExtracted(extracted, categories);
    const name = initial.vendor.name.trim().toLowerCase();
    const known = name ? vendors.find((v) => v.name.trim().toLowerCase() === name) : undefined;
    return known ? { ...initial, vendorId: known.id } : initial;
  });
  const [rejectReason, setRejectReason] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const approve = useAction();
  const reject = useAction();

  const errors = validateForm(form);
  const totals = previewTotals(form);
  const patch = (fn: (draft: ReviewForm) => ReviewForm) => setForm((current) => fn(current));
  const text = (get: (f: ReviewForm) => string, set: (f: ReviewForm, v: string) => ReviewForm) => ({
    value: get(form),
    onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => patch((f) => set(f, e.target.value)),
  });
  const amount = (value: string, set: (v: string) => void) => ({
    value,
    inputMode: 'decimal' as const,
    onChange: (e: ChangeEvent<HTMLInputElement>) => set(e.target.value),
    onBlur: () => set(normaliseAmount(value)), // "1.5L" → "150000.00"
  });

  const onApprove = async () => {
    const result = await approve.run(async () => approveIntake(row.id, payloadFromForm(form, projectId)));
    if (result) {
      onChanged();
      void navigate(paths.hqQuote(result.projectId, result.quotationId));
    }
  };
  const onReject = async () => {
    const done = await reject.run(async () => { await rejectIntake(row.id, rejectReason); return true; });
    if (done) onChanged();
  };

  return (
    <>
      {extracted && extracted.confidenceNotes.length > 0 ? (
        <Section title="Check these">
          <ul className="list-disc space-y-0.5 pl-4 text-warn-text">
            {extracted.confidenceNotes.map((note, i) => (
              <li key={i}>{note}</li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section title="Vendor">
        <div className="grid grid-cols-2 gap-2">
          <Field label="Link to">
            <select
              className={hqInput}
              value={form.vendorId ?? ''}
              onChange={(e) => patch((f) => ({ ...f, vendorId: e.target.value || null }))}
            >
              <option value="">New vendor</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </Field>
          {form.vendorId ? null : (
            <>
              <Field label="Name">
                <input className={hqInput} {...text((f) => f.vendor.name, (f, v) => ({ ...f, vendor: { ...f.vendor, name: v } }))} />
              </Field>
              <Field label="Category">
                <select className={hqInput} {...text((f) => f.vendor.categoryId, (f, v) => ({ ...f, vendor: { ...f.vendor, categoryId: v } }))}>
                  <option value="">None</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Phone">
                <input className={hqInput} {...text((f) => f.vendor.phone, (f, v) => ({ ...f, vendor: { ...f.vendor, phone: v } }))} />
              </Field>
              <Field label="WhatsApp">
                <input className={hqInput} {...text((f) => f.vendor.whatsapp, (f, v) => ({ ...f, vendor: { ...f.vendor, whatsapp: v } }))} />
              </Field>
              <Field label="Email">
                <input className={hqInput} {...text((f) => f.vendor.email, (f, v) => ({ ...f, vendor: { ...f.vendor, email: v } }))} />
              </Field>
              <Field label="City">
                <input className={hqInput} {...text((f) => f.vendor.city, (f, v) => ({ ...f, vendor: { ...f.vendor, city: v } }))} />
              </Field>
            </>
          )}
        </div>
      </Section>

      <Section title="Quote">
        <div className="grid grid-cols-2 gap-2">
          <Field label="Title">
            <input className={hqInput} {...text((f) => f.quote.title, (f, v) => ({ ...f, quote: { ...f.quote, title: v } }))} />
          </Field>
          <Field label="Quoted on">
            <input type="date" className={hqInput} {...text((f) => f.quote.quotedOn, (f, v) => ({ ...f, quote: { ...f.quote, quotedOn: v } }))} />
          </Field>
          <Field label="Valid until">
            <input type="date" className={hqInput} {...text((f) => f.quote.validUntil, (f, v) => ({ ...f, quote: { ...f.quote, validUntil: v } }))} />
          </Field>
          <Field label="Client GST %">
            <input className={hqInput} inputMode="decimal" {...text((f) => f.quote.taxPct, (f, v) => ({ ...f, quote: { ...f.quote, taxPct: v } }))} />
          </Field>
          <Field label="Vendor GST % (internal)">
            <input className={hqInput} inputMode="decimal" {...text((f) => f.quote.vendorTaxPct, (f, v) => ({ ...f, quote: { ...f.quote, vendorTaxPct: v } }))} />
          </Field>
        </div>
        <Field label="Notes">
          <textarea rows={2} className={hqInput} {...text((f) => f.quote.notes, (f, v) => ({ ...f, quote: { ...f.quote, notes: v } }))} />
        </Field>
      </Section>

      <Section
        title="Line items"
        actions={
          <button
            type="button"
            className={hqButtonQuiet}
            onClick={() => patch((f) => ({ ...f, items: [...f.items, { key: newKey(), description: '', qty: '1', unit: '', vendorUnitCost: '', clientUnitPrice: '' }] }))}
          >
            Add item
          </button>
        }
      >
        {form.items.length === 0 ? (
          <div className="grid grid-cols-2 gap-2">
            <p className="col-span-2 text-muted">No line items: enter one lump sum before tax.</p>
            <Field label="Client price">
              <input className={hqInput} {...amount(form.quote.lumpClient, (v) => patch((f) => ({ ...f, quote: { ...f.quote, lumpClient: v } })))} />
            </Field>
            <Field label="Vendor cost (internal)">
              <input className={hqInput} {...amount(form.quote.lumpVendor, (v) => patch((f) => ({ ...f, quote: { ...f.quote, lumpVendor: v } })))} />
            </Field>
          </div>
        ) : (
          <table className="w-full tabular-nums">
            <thead className="text-left text-muted">
              <tr>
                <th>Description</th>
                <th className="w-16">Qty</th>
                <th className="w-20">Unit</th>
                <th className="w-28">Vendor cost</th>
                <th className="w-28">Client price</th>
                <th className="w-8" />
              </tr>
            </thead>
            <tbody>
              {form.items.map((item) => {
                const setItem = (change: Partial<typeof item>) =>
                  patch((f) => ({ ...f, items: f.items.map((i) => (i.key === item.key ? { ...i, ...change } : i)) }));
                return (
                  <tr key={item.key} className="border-t border-line align-top">
                    <td className="pr-1">
                      <input aria-label="Description" className={hqInput} value={item.description} onChange={(e) => setItem({ description: e.target.value })} />
                    </td>
                    <td className="pr-1">
                      <input aria-label="Quantity" className={hqInput} inputMode="decimal" value={item.qty} onChange={(e) => setItem({ qty: e.target.value })} />
                    </td>
                    <td className="pr-1">
                      <input aria-label="Unit" className={hqInput} value={item.unit} onChange={(e) => setItem({ unit: e.target.value })} />
                    </td>
                    <td className="pr-1">
                      <input aria-label="Vendor cost" className={hqInput} {...amount(item.vendorUnitCost, (v) => setItem({ vendorUnitCost: v }))} />
                    </td>
                    <td className="pr-1">
                      <input aria-label="Client price" className={hqInput} {...amount(item.clientUnitPrice, (v) => setItem({ clientUnitPrice: v }))} />
                    </td>
                    <td>
                      <button
                        type="button"
                        aria-label="Remove item"
                        className="px-1 text-muted hover:text-danger"
                        onClick={() => patch((f) => ({ ...f, items: f.items.filter((i) => i.key !== item.key) }))}
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {totals ? (
          <p className="mt-2 tabular-nums text-muted">
            Client {formatInr(totals.clientTotal)} · vendor cost {formatInr(totals.vendorTotal)} ·{' '}
            <span className={totals.margin < 0n ? 'text-danger' : 'text-fg'}>margin {formatInr(totals.margin)}</span>
          </p>
        ) : null}
      </Section>

      <ListSection
        title="Terms"
        addLabel="Add term"
        onAdd={() => patch((f) => ({ ...f, terms: [...f.terms, { kind: 'term', body: '' }] }))}
        empty={form.terms.length === 0}
      >
        {form.terms.map((term, index) => (
          <div key={index} className="flex gap-1">
            <select
              aria-label="Term kind"
              className={`${hqInput} w-28`}
              value={term.kind}
              onChange={(e) => patch((f) => ({ ...f, terms: f.terms.map((t, i) => (i === index ? { ...t, kind: e.target.value as TermKind } : t)) }))}
            >
              <option value="inclusion">Included</option>
              <option value="exclusion">Excluded</option>
              <option value="term">Term</option>
            </select>
            <input
              aria-label="Term"
              className={hqInput}
              value={term.body}
              onChange={(e) => patch((f) => ({ ...f, terms: f.terms.map((t, i) => (i === index ? { ...t, body: e.target.value } : t)) }))}
            />
            <button type="button" aria-label="Remove term" className="px-1 text-muted hover:text-danger" onClick={() => patch((f) => ({ ...f, terms: f.terms.filter((_, i) => i !== index) }))}>
              ×
            </button>
          </div>
        ))}
      </ListSection>

      <ListSection
        title="Payment schedule (client)"
        addLabel="Add payment"
        onAdd={() => patch((f) => ({ ...f, schedule: [...f.schedule, { label: '', dueOn: '', clientAmount: '' }] }))}
        empty={form.schedule.length === 0}
      >
        {form.schedule.map((s, index) => {
          const setRow = (change: Partial<typeof s>) => patch((f) => ({ ...f, schedule: f.schedule.map((r, i) => (i === index ? { ...r, ...change } : r)) }));
          return (
            <div key={index} className="flex gap-1">
              <input aria-label="Payment label" className={hqInput} value={s.label} onChange={(e) => setRow({ label: e.target.value })} />
              <input aria-label="Due on" type="date" className={`${hqInput} w-36`} value={s.dueOn} onChange={(e) => setRow({ dueOn: e.target.value })} />
              <input aria-label="Amount" className={`${hqInput} w-28`} {...amount(s.clientAmount, (v) => setRow({ clientAmount: v }))} />
              <button type="button" aria-label="Remove payment" className="px-1 text-muted hover:text-danger" onClick={() => patch((f) => ({ ...f, schedule: f.schedule.filter((_, i) => i !== index) }))}>
                ×
              </button>
            </div>
          );
        })}
      </ListSection>

      {errors.length > 0 ? (
        <ul className="list-disc pl-4 text-danger" aria-label="Fix before approving">
          {errors.slice(0, 4).map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      ) : null}
      <ErrorLine message={approve.error ?? reject.error ?? rerunError} />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={hqButtonPrimary} disabled={errors.length > 0 || approve.pending} onClick={() => void onApprove()}>
          {approve.pending ? 'Creating…' : 'Approve → vendor + quote'}
        </button>
        <button type="button" className={hqButtonQuiet} disabled={rerunning} onClick={onRerun}>
          {rerunning ? 'Extracting…' : row.extracted ? 'Re-run extraction' : 'Run extraction'}
        </button>
        {rejecting ? (
          <>
            <input aria-label="Reason" placeholder="Reason (optional)" className={`${hqInput} w-48`} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} />
            <button type="button" className={hqButtonQuiet} disabled={reject.pending} onClick={() => void onReject()}>
              Confirm reject
            </button>
          </>
        ) : (
          <button type="button" className={hqButtonQuiet} onClick={() => setRejecting(true)}>
            Reject
          </button>
        )}
        <Badge tone="muted">{row.status}</Badge>
      </div>
    </>
  );
}

function ListSection({ title, addLabel, onAdd, empty, children }: { title: string; addLabel: string; onAdd: () => void; empty: boolean; children: ReactNode }) {
  return (
    <Section
      title={title}
      actions={
        <button type="button" className={hqButtonQuiet} onClick={onAdd}>
          {addLabel}
        </button>
      }
    >
      {empty ? <p className="text-muted">None.</p> : <div className="space-y-1">{children}</div>}
    </Section>
  );
}
