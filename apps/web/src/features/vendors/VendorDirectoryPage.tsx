import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { paths } from '@/app/paths';
import { Badge, EmptyState, ErrorLine, Field, Initials, KpiStrip, Loading, PageHeader, Section } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { useAction, useAsync } from '@/lib/useAsync';
import { createVendor, listCategories, listVendors } from './queries';

/** Org-wide vendor directory. Clients only see vendors linked to their wedding (RLS). */
export function VendorDirectoryPage() {
  const { orgId, role } = useHqProject();
  const internal = role.kind === 'internal';
  const [category, setCategory] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [archived, setArchived] = useState(false);
  const [adding, setAdding] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const categories = useAsync(() => listCategories(orgId), [orgId]);
  const vendors = useAsync(() => listVendors(orgId, archived), [orgId, archived]);

  // "/" focuses the search box (keyboard-first cockpit).
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (event.key === '/' && target?.tagName !== 'INPUT' && target?.tagName !== 'TEXTAREA') {
        event.preventDefault();
        searchRef.current?.focus();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (vendors.data ?? []).filter((v) => {
      if (category !== 'all' && v.category_id !== category) return false;
      if (!needle) return true;
      return [v.name, v.city, v.phone, v.email, ...v.tags].some((f) => f?.toLowerCase().includes(needle));
    });
  }, [vendors.data, category, search]);

  return (
    <div className="space-y-3">
      <PageHeader
        title="Vendors"
        description={internal ? 'Organization-wide directory, shared across every wedding.' : 'Vendors linked to your wedding.'}
        action={
          internal ? (
            <button type="button" className={hqButtonPrimary} onClick={() => setAdding((v) => !v)}>
              {adding ? 'Close' : 'Add vendor'}
            </button>
          ) : null
        }
      />
      {vendors.data ? (
        <KpiStrip
          items={[
            { label: 'Vendors', value: vendors.data.length },
            { label: 'Shown', value: visible.length },
            { label: 'Categories used', value: new Set(vendors.data.map((x) => x.category_id).filter(Boolean)).size },
            { label: 'Rated 4★ or more', value: vendors.data.filter((x) => (x.rating ?? 0) >= 4).length },
          ]}
        />
      ) : null}

      {adding && internal ? (
        <AddVendor
          orgId={orgId}
          categories={categories.data ?? []}
          onDone={() => {
            setAdding(false);
            vendors.reload();
          }}
        />
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={searchRef}
          className={`${hqInput} max-w-xs`}
          placeholder="Search name, city, phone, tag  ( / )"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="flex flex-wrap gap-1">
          <button type="button" className={category === 'all' ? hqButtonPrimary : hqButtonQuiet} onClick={() => setCategory('all')}>
            All
          </button>
          {(categories.data ?? []).map((c) => (
            <button key={c.id} type="button" className={category === c.id ? hqButtonPrimary : hqButtonQuiet} onClick={() => setCategory(c.id)}>
              {c.name}
            </button>
          ))}
        </div>
        {internal ? (
          <label className="ml-auto flex items-center gap-1 text-muted">
            <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Show archived
          </label>
        ) : null}
      </div>

      <ErrorLine message={vendors.error} />
      {vendors.loading && !vendors.data ? <Loading what="vendors" /> : null}
      {vendors.data ? (
        <div className="overflow-x-auto rounded-card border border-line bg-panel">
        <table className="w-full tabular-nums">
          <thead>
            <tr className="text-left text-muted">
              <th className="py-1 pr-3 font-normal">Vendor</th>
              <th className="py-1 pr-3 font-normal">Category</th>
              <th className="py-1 pr-3 font-normal">City</th>
              <th className="py-1 pr-3 font-normal">Phone</th>
              <th className="py-1 font-normal">Rating</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((v) => (
              <tr key={v.id} className="h-7 border-t border-line">
                <td className="pr-3">
                  <span className="mr-2 align-middle"><Initials name={v.name} /></span>
                  <Link className="text-accent hover:underline" to={paths.hqVendor(v.id)}>
                    {v.name}
                  </Link>{' '}
                  {v.is_archived ? <Badge>archived</Badge> : null}
                </td>
                <td className="pr-3 text-muted">{v.vendor_categories?.name ?? '—'}</td>
                <td className="pr-3">{v.city ?? '—'}</td>
                <td className="pr-3">{v.phone ?? '—'}</td>
                <td>{v.rating ? '★'.repeat(v.rating) : '—'}</td>
              </tr>
            ))}
            {visible.length === 0 ? (
              <tr>
                <td colSpan={5}>
                  <EmptyState
                    icon="money"
                    note="No vendors match."
                    action={
                      search || category !== 'all' ? (
                        <button type="button" className={hqButtonQuiet} onClick={() => { setSearch(''); setCategory('all'); }}>Clear filters</button>
                      ) : null
                    }
                  />
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
        </div>
      ) : null}
    </div>
  );
}

function AddVendor({
  orgId,
  categories,
  onDone,
}: {
  orgId: string;
  categories: Array<{ id: string; name: string }>;
  onDone: () => void;
}) {
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const { run, pending, error } = useAction();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    const created = await run(() =>
      createVendor({
        org_id: orgId,
        name: name.trim(),
        category_id: categoryId || null,
        phone: phone.trim() || null,
        city: city.trim() || null,
      }),
    );
    if (created) onDone();
  }

  return (
    <Section title="New vendor">
      <form onSubmit={(e) => void onSubmit(e)} className="grid gap-3 sm:grid-cols-4">
        <Field label="Name">
          <input className={hqInput} value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
        </Field>
        <Field label="Category">
          <select className={hqInput} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">—</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Phone">
          <input className={hqInput} value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <Field label="City">
          <input className={hqInput} value={city} onChange={(e) => setCity(e.target.value)} />
        </Field>
        <div className="flex items-center gap-3 sm:col-span-4">
          <button type="submit" className={hqButtonPrimary} disabled={pending || !name.trim()}>
            {pending ? 'Saving…' : 'Save vendor'}
          </button>
          <ErrorLine message={error} />
        </div>
      </form>
    </Section>
  );
}

export default VendorDirectoryPage;
