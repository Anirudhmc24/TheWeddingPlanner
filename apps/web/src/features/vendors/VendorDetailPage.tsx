import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { paths } from '@/app/paths';
import { Badge, ErrorLine, Field, Loading, Section } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { canSeeCosts } from '@/features/quotes/lib/cost-visibility';
import { formatInr, parsePaise } from '@/lib/money';
import { useAction, useAsync } from '@/lib/useAsync';
import { safeHttpUrl, vendorMapsUrl } from '@/lib/maps';
import {
  addContact,
  deleteContact,
  deletePortfolioItem,
  getVendorDetail,
  linkVendorToProject,
  listCategories,
  listPriceHistory,
  signPortfolio,
  updateVendor,
  uploadPortfolioItem,
  type VendorDetail,
} from './queries';

export function VendorDetailPage() {
  const { vendorId = '' } = useParams();
  const { orgId, projectId, role } = useHqProject();
  const internal = role.kind === 'internal';
  const detail = useAsync(() => getVendorDetail(vendorId), [vendorId]);
  const categories = useAsync(internal ? () => listCategories(orgId) : null, [orgId, internal]);
  const link = useAction();
  const [linked, setLinked] = useState(false);

  if (detail.loading && !detail.data) return <Loading what="vendor" />;
  if (detail.error) return <ErrorLine message={detail.error} />;
  if (!detail.data) {
    return (
      <p className="text-muted">
        Vendor not found, or not shared with your account. <Link className="text-accent" to={paths.hqVendorDirectory()}>Back to vendors</Link>
      </p>
    );
  }
  const { vendor, contacts, portfolio } = detail.data;
  const maps = vendorMapsUrl(vendor);

  return (
    <div className="max-w-4xl space-y-3">
      <header className="flex items-end justify-between gap-3">
        <div>
          <Link className="text-muted hover:underline" to={paths.hqVendorDirectory()}>
            ← Vendors
          </Link>
          <h1 className="font-display text-base font-semibold">
            {vendor.name} {vendor.is_archived ? <Badge>archived</Badge> : null}
          </h1>
          <p className="text-muted">{vendor.vendor_categories?.name ?? 'No category'}</p>
        </div>
        <div className="flex items-center gap-2">
          {maps ? (
            <a className={hqButtonQuiet} href={maps} target="_blank" rel="noreferrer noopener">
              Open in Maps
            </a>
          ) : null}
          {internal ? (
            <button
              type="button"
              className={hqButtonPrimary}
              disabled={link.pending || linked}
              onClick={() =>
                void link.run(async () => {
                  await linkVendorToProject(projectId, vendor.id);
                  setLinked(true);
                })
              }
            >
              {linked ? 'Added to this wedding' : 'Add to this wedding'}
            </button>
          ) : null}
        </div>
      </header>
      <ErrorLine message={link.error} />

      {internal ? (
        <EditVendor detail={detail.data} categories={categories.data ?? []} onSaved={detail.reload} />
      ) : (
        <Section title="Details">
          <ReadOnlyDetails vendor={vendor} />
        </Section>
      )}

      <Contacts vendorId={vendor.id} orgId={orgId} contacts={contacts} editable={internal} onChange={detail.reload} />
      <Portfolio vendorId={vendor.id} orgId={orgId} items={portfolio} editable={internal} onChange={detail.reload} />
      {canSeeCosts(role) ? <PriceHistory vendorId={vendor.id} /> : null}
    </div>
  );
}

function ReadOnlyDetails({ vendor }: { vendor: VendorDetail['vendor'] }) {
  const site = safeHttpUrl(vendor.website);
  const rows: Array<[string, string | null]> = [
    ['Phone', vendor.phone],
    ['WhatsApp', vendor.whatsapp],
    ['Email', vendor.email],
    ['Instagram', vendor.instagram],
    ['Address', [vendor.address, vendor.city].filter(Boolean).join(', ') || null],
    ['Notes', vendor.notes],
  ];
  return (
    <dl>
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-3 border-b border-line py-1 last:border-b-0">
          <dt className="text-muted">{label}</dt>
          <dd className="text-right">{value ?? '—'}</dd>
        </div>
      ))}
      <div className="flex justify-between gap-3 py-1">
        <dt className="text-muted">Website</dt>
        <dd>{site ? <a className="text-accent" href={site} target="_blank" rel="noreferrer noopener">{vendor.website}</a> : '—'}</dd>
      </div>
    </dl>
  );
}

const TEXT_FIELDS = [
  ['phone', 'Phone'],
  ['whatsapp', 'WhatsApp'],
  ['email', 'Email'],
  ['instagram', 'Instagram'],
  ['website', 'Website'],
  ['maps_url', 'Google Maps link'],
  ['address', 'Address'],
  ['city', 'City'],
] as const;

function EditVendor({
  detail,
  categories,
  onSaved,
}: {
  detail: VendorDetail;
  categories: Array<{ id: string; name: string }>;
  onSaved: () => void;
}) {
  const { vendor } = detail;
  const [form, setForm] = useState({
    name: vendor.name,
    category_id: vendor.category_id ?? '',
    rating: vendor.rating ? String(vendor.rating) : '',
    notes: vendor.notes ?? '',
    tags: vendor.tags.join(', '),
    ...Object.fromEntries(TEXT_FIELDS.map(([key]) => [key, vendor[key] ?? ''])),
  } as Record<string, string>);
  const [saved, setSaved] = useState(false);
  const { run, pending, error } = useAction();
  const set = (key: string, value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    setSaved(false);
  };
  const text = (key: string): string | null => (form[key] ?? '').trim() || null;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const name = (form.name ?? '').trim();
    if (!name) return;
    const rating = form.rating ? Number(form.rating) : null;
    const done = await run(() =>
      updateVendor(vendor.id, {
        name,
        category_id: form.category_id || null,
        rating,
        notes: text('notes'),
        tags: (form.tags ?? '').split(',').map((t) => t.trim()).filter(Boolean),
        phone: text('phone'),
        whatsapp: text('whatsapp'),
        email: text('email'),
        instagram: text('instagram'),
        website: text('website'),
        maps_url: text('maps_url'),
        address: text('address'),
        city: text('city'),
      }).then(() => true),
    );
    if (done) {
      setSaved(true);
      onSaved();
    }
  }

  return (
    <Section
      title="Details"
      actions={
        <button
          type="button"
          className={hqButtonQuiet}
          onClick={() =>
            void run(async () => {
              await updateVendor(vendor.id, { is_archived: !vendor.is_archived });
              onSaved();
            })
          }
        >
          {vendor.is_archived ? 'Restore' : 'Archive'}
        </button>
      }
    >
      <form onSubmit={(e) => void onSubmit(e)} className="grid gap-3 sm:grid-cols-3">
        <Field label="Name">
          <input className={hqInput} value={form.name} onChange={(e) => set('name', e.target.value)} required />
        </Field>
        <Field label="Category">
          <select className={hqInput} value={form.category_id} onChange={(e) => set('category_id', e.target.value)}>
            <option value="">—</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Rating">
          <select className={hqInput} value={form.rating} onChange={(e) => set('rating', e.target.value)}>
            <option value="">—</option>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {'★'.repeat(n)}
              </option>
            ))}
          </select>
        </Field>
        {TEXT_FIELDS.map(([key, label]) => (
          <Field key={key} label={label}>
            <input className={hqInput} value={form[key]} onChange={(e) => set(key, e.target.value)} />
          </Field>
        ))}
        <Field label="Tags (comma separated)">
          <input className={hqInput} value={form.tags} onChange={(e) => set('tags', e.target.value)} />
        </Field>
        <div className="sm:col-span-3">
          <Field label="Notes">
            <textarea className={hqInput} rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
          </Field>
        </div>
        <div className="flex items-center gap-3 sm:col-span-3">
          <button type="submit" className={hqButtonPrimary} disabled={pending}>
            {pending ? 'Saving…' : 'Save details'}
          </button>
          {saved ? <span className="text-ok">Saved.</span> : null}
          <ErrorLine message={error} />
        </div>
      </form>
    </Section>
  );
}

function Contacts({
  vendorId,
  orgId,
  contacts,
  editable,
  onChange,
}: {
  vendorId: string;
  orgId: string;
  contacts: VendorDetail['contacts'];
  editable: boolean;
  onChange: () => void;
}) {
  const [name, setName] = useState('');
  const [contactRole, setContactRole] = useState('');
  const [phone, setPhone] = useState('');
  const { run, pending, error } = useAction();

  async function onAdd(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    const done = await run(() =>
      addContact({ org_id: orgId, vendor_id: vendorId, name: name.trim(), role: contactRole.trim() || null, phone: phone.trim() || null }).then(() => true),
    );
    if (done) {
      setName('');
      setContactRole('');
      setPhone('');
      onChange();
    }
  }

  return (
    <Section title="Contacts">
      <table className="w-full">
        <tbody>
          {contacts.map((c) => (
            <tr key={c.id} className="h-7 border-t border-line first:border-t-0">
              <td className="pr-3">{c.name}</td>
              <td className="pr-3 text-muted">{c.role ?? ''}</td>
              <td className="pr-3">{c.phone ?? ''}</td>
              <td className="text-right">
                {editable ? (
                  <button
                    type="button"
                    className="text-danger hover:underline"
                    onClick={() => void run(async () => { await deleteContact(c.id); onChange(); })}
                  >
                    Remove
                  </button>
                ) : null}
              </td>
            </tr>
          ))}
          {contacts.length === 0 ? (
            <tr>
              <td className="text-muted">No contacts yet.</td>
            </tr>
          ) : null}
        </tbody>
      </table>
      {editable ? (
        <form onSubmit={(e) => void onAdd(e)} className="mt-2 flex flex-wrap items-end gap-2">
          <Field label="Name"><input className={hqInput} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Role"><input className={hqInput} value={contactRole} onChange={(e) => setContactRole(e.target.value)} /></Field>
          <Field label="Phone"><input className={hqInput} value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
          <button type="submit" className={hqButtonQuiet} disabled={pending || !name.trim()}>Add contact</button>
        </form>
      ) : null}
      <ErrorLine message={error} />
    </Section>
  );
}

function Portfolio({
  vendorId,
  orgId,
  items,
  editable,
  onChange,
}: {
  vendorId: string;
  orgId: string;
  items: VendorDetail['portfolio'];
  editable: boolean;
  onChange: () => void;
}) {
  // Portfolio bytes live in the org-internal area of hq-files, so only internal
  // staff can sign them. Clients just see the captions.
  const urls = useAsync(
    editable ? () => signPortfolio(items.map((i) => i.storage_path)) : null,
    [editable, items.map((i) => i.storage_path).join('|')],
  );
  const { run, pending, error } = useAction();
  const isImage = (path: string) => /\.(jpe?g|png|webp|gif|avif)$/i.test(path);

  async function onFile(file: File | undefined) {
    if (!file) return;
    const done = await run(() => uploadPortfolioItem(orgId, vendorId, file, null).then(() => true));
    if (done) onChange();
  }

  return (
    <Section title="Portfolio">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {items.map((item) => {
          const url = urls.data?.[item.storage_path];
          return (
            <figure key={item.id} className="rounded-card border border-line p-1">
              {url && isImage(item.storage_path) ? (
                <img src={url} alt={item.caption ?? 'Portfolio'} loading="lazy" className="aspect-square w-full rounded-card object-cover" />
              ) : url ? (
                <a className="text-accent" href={url} target="_blank" rel="noreferrer noopener">Open file</a>
              ) : (
                <div className="aspect-square w-full rounded-card bg-bg" />
              )}
              <figcaption className="flex items-center justify-between text-muted">
                <span>{item.caption ?? ''}</span>
                {editable ? (
                  <button type="button" className="text-danger hover:underline" onClick={() => void run(async () => { await deletePortfolioItem(item); onChange(); })}>
                    Remove
                  </button>
                ) : null}
              </figcaption>
            </figure>
          );
        })}
        {items.length === 0 ? <p className="text-muted">No portfolio files yet.</p> : null}
      </div>
      {editable ? (
        <label className="mt-2 inline-block">
          <span className="text-muted">Add image or PDF </span>
          <input type="file" accept="image/*,application/pdf" disabled={pending} onChange={(e) => void onFile(e.target.files?.[0])} />
        </label>
      ) : null}
      <ErrorLine message={error ?? urls.error} />
    </Section>
  );
}

/** Mounted only for internal roles, so clients never request vendor_price_history. */
function PriceHistory({ vendorId }: { vendorId: string }) {
  const history = useAsync(() => listPriceHistory(vendorId, true), [vendorId]);
  return (
    <Section title="Price history (internal)">
      <ErrorLine message={history.error} />
      {history.loading && !history.data ? <Loading what="price history" /> : null}
      {history.data ? (
        <table className="w-full tabular-nums">
          <thead>
            <tr className="text-left text-muted">
              <th className="py-1 pr-3 font-normal">Date</th>
              <th className="py-1 pr-3 font-normal">Item</th>
              <th className="py-1 pr-3 text-right font-normal">Vendor cost</th>
              <th className="py-1 text-right font-normal">Client price</th>
            </tr>
          </thead>
          <tbody>
            {history.data.map((h) => (
              <tr key={h.id} className="h-7 border-t border-line">
                <td className="pr-3">{h.observed_on}</td>
                <td className="pr-3">{h.item}{h.unit ? ` / ${h.unit}` : ''}</td>
                <td className="pr-3 text-right">{h.vendor_cost === null ? '—' : formatInr(parsePaise(h.vendor_cost))}</td>
                <td className="text-right">{h.client_price === null ? '—' : formatInr(parsePaise(h.client_price))}</td>
              </tr>
            ))}
            {history.data.length === 0 ? (
              <tr><td colSpan={4} className="py-2 text-muted">Nothing recorded yet. Accepting a quote adds its items here.</td></tr>
            ) : null}
          </tbody>
        </table>
      ) : null}
    </Section>
  );
}

export default VendorDetailPage;
