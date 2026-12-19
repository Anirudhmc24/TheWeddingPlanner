import { useEffect, useState, type FormEvent } from 'react';
import { paths } from '@/app/paths';
import { EmptyState, ErrorLine, Field, Initials, KpiStrip, Loading, PageHeader, Section } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { listEvents, listVenues, type EventRow } from '@/features/hq-events/queries';
import { parseBrandConfig } from '@/lib/brand';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { errorMessage, useAction, useAsync } from '@/lib/useAsync';
import { invitationMessage, type MessageLanguage } from '@/lib/whatsapp';
import { defaultContact, eventsForHousehold, groupByHousehold, toMessageEvents } from './lib/households';
import { effectiveSide, isSide, SIDE_LABEL, sideCounts, type Side as BattleSide } from '@/features/games/lib/battle';
import { LanguageSelect, MessageActions } from './MessageActions';
import { CSV_TEMPLATE, inviteLinksCsv, parseGuestCsv, type ImportResult } from './lib/csv';
import {
  createGuest,
  createHousehold,
  deleteGuest,
  importGuests,
  issueInviteToken,
  loadGuestBook,
  promoteWalkIn,
  setInvited,
  updateGuest,
  updateHousehold,
  type GuestBook,
  type GuestRow,
  type HouseholdRow,
} from './queries';
import { TravelRequests } from './TravelRequests';
import { WalkInJoin } from './WalkInJoin';

type Side = NonNullable<HouseholdRow['side']>;
const SIDES: readonly Side[] = ['bride', 'groom', 'both'];
const AGES: ReadonlyArray<GuestRow['age_group']> = ['adult', 'child', 'infant'];

interface IssuedLink {
  guestId: string;
  name: string;
  phone: string | null;
  link: string;
}

export function GuestsPage() {
  const { projectId, role } = useHqProject();
  const editable = role.canEdit;
  const book = useAsync(() => loadGuestBook(projectId), [projectId]);
  const events = useAsync(() => listEvents(projectId), [projectId]);
  const [tab, setTab] = useState<'guests' | 'travel'>('guests');

  return (
    <div className="space-y-3">
      <PageHeader
        title="Guests"
        description="Guest list, invitations and travel"
        action={
          <div className="flex gap-1">
            <button type="button" className={tab === 'guests' ? `${hqButtonQuiet} bg-well! font-semibold` : hqButtonQuiet} aria-pressed={tab === 'guests'} onClick={() => setTab('guests')}>Guest list</button>
            <button type="button" className={tab === 'travel' ? `${hqButtonQuiet} bg-well! font-semibold` : hqButtonQuiet} aria-pressed={tab === 'travel'} onClick={() => setTab('travel')}>Travel requests</button>
          </div>
        }
      />
      {book.data ? (
        <KpiStrip
          items={[
            { label: 'Guests', value: book.data.guests.length },
            { label: 'Households', value: book.data.households.length },
            { label: 'Walk-ins', value: book.data.guests.filter((x) => x.self_joined_at !== null).length },
            { label: 'No phone', value: book.data.guests.filter((x) => !x.phone).length },
          ]}
        />
      ) : null}

      <ErrorLine message={book.error ?? events.error} />
      {!book.data || !events.data ? (
        book.loading || events.loading ? <Loading what="guests" /> : null
      ) : tab === 'travel' ? (
        <TravelRequests projectId={projectId} guests={book.data.guests} editable={editable} />
      ) : (
        <GuestList book={book.data} events={events.data} editable={editable} reload={book.reload} />
      )}
    </div>
  );
}

function GuestList({ book, events, editable, reload }: { book: GuestBook; events: EventRow[]; editable: boolean; reload: () => void }) {
  const { projectId } = useHqProject();
  const [side, setSide] = useState<Side | 'all'>('all');
  const [householdFilter, setHouseholdFilter] = useState('all');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [editing, setEditing] = useState<GuestRow | 'new' | null>(null);
  const [links, setLinks] = useState<IssuedLink[]>([]);
  const { run, pending, error } = useAction();
  const [issueError, setIssueError] = useState<string | null>(null);

  const households = new Map(book.households.map((h) => [h.id, h]));
  const invited = new Set(book.invitations.map((i) => `${i.event_id}:${i.guest_id}`));
  const privateEvents = events.filter((e) => !e.is_public);
  const visible = book.guests.filter((g) => {
    const household = g.household_id ? households.get(g.household_id) : undefined;
    if (side !== 'all' && household?.side !== side) return false;
    if (householdFilter === 'none') return !g.household_id;
    return householdFilter === 'all' || g.household_id === householdFilter;
  });
  const chosen = visible.filter((g) => selected.has(g.id));
  const counts = sideCounts(book.guests.map((g) => ({ side: g.side, householdSide: g.household_id ? (households.get(g.household_id)?.side ?? null) : null })));

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  async function issue() {
    const count = chosen.length;
    if (!window.confirm(`Issue new invite links for ${count} ${count === 1 ? 'guest' : 'guests'}?\n\nAny link these guests already have stops working, and their phones are signed out of the invitation.`)) return;
    setIssueError(null);
    const issued: IssuedLink[] = [];
    await run(async () => {
      // One at a time, so a failure part-way still shows the links that were already rotated.
      for (const guest of chosen) {
        try {
          const token = await issueInviteToken(guest.id);
          issued.push({ guestId: guest.id, name: guest.full_name, phone: guest.phone, link: `${window.location.origin}${paths.invite(token)}` });
        } catch (e) {
          setIssueError(`Stopped at ${guest.full_name}: ${errorMessage(e)}. ${issued.length} of ${count} links were issued.`);
          break;
        }
      }
    });
    setLinks(issued);
    setSelected(new Set());
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <select className={`${hqInput} w-auto!`} aria-label="Side filter" value={side} onChange={(e) => setSide(SIDES.find((s) => s === e.target.value) ?? 'all')}>
          <option value="all">Both sides</option>
          {SIDES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select className={`${hqInput} w-auto!`} aria-label="Household filter" value={householdFilter} onChange={(e) => setHouseholdFilter(e.target.value)}>
          <option value="all">All households</option>
          <option value="none">No household</option>
          {book.households.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
        </select>
        {editable ? (
          <>
            <button type="button" className={hqButtonQuiet} onClick={() => setEditing('new')}>Add guest</button>
            <button
              type="button"
              className={hqButtonQuiet}
              title="Selects the first adult with a phone number in each household shown"
              onClick={() => setSelected(new Set(groupByHousehold(visible).flatMap((members) => defaultContact(members)?.id ?? [])))}
            >
              Select one per household
            </button>
            <button type="button" className={hqButtonPrimary} disabled={pending || chosen.length === 0 || links.length > 0} onClick={() => void issue()}>
              {pending ? 'Issuing…' : `Issue invite links (${chosen.length})`}
            </button>
          </>
        ) : null}
      </div>
      <ErrorLine message={issueError ?? error} />
      <p className="text-muted" aria-label="Guests per battle side">
        Battle sides: <strong className="text-bride">Bride {counts.bride}</strong> · <strong className="text-groom">Groom {counts.groom}</strong> · Not set {counts.none}
        <span className="ml-1">(a guest’s own side, else their household’s when it is bride or groom)</span>
      </p>

      <WalkInJoin projectId={projectId} editable={editable} walkInCount={book.guests.filter((g) => g.self_joined_at !== null).length} />

      {links.length > 0 ? <IssuedLinks links={links} book={book} events={events} onClose={() => setLinks([])} /> : null}

      {editing ? (
        <GuestForm
          key={editing === 'new' ? 'new' : editing.id}
          guest={editing === 'new' ? null : editing}
          households={book.households}
          onDone={() => {
            setEditing(null);
            reload();
          }}
          onCancel={() => setEditing(null)}
        />
      ) : null}

      <div className="overflow-x-auto rounded-card border border-line bg-panel">
        <table className="w-full">
          <thead>
            <tr className="text-left text-muted">
              <th className="w-8 px-2 py-1 font-normal">
                {editable ? (
                  <input
                    type="checkbox"
                    aria-label="Select all shown guests"
                    checked={visible.length > 0 && chosen.length === visible.length}
                    onChange={(e) => setSelected(e.target.checked ? new Set(visible.map((g) => g.id)) : new Set())}
                  />
                ) : null}
              </th>
              <th className="py-1 pr-3 font-normal">Name</th>
              <th className="py-1 pr-3 font-normal">Household</th>
              <th className="py-1 pr-3 font-normal">Battle side</th>
              <th className="py-1 pr-3 font-normal">Phone</th>
              <th className="py-1 pr-3 font-normal">Age</th>
              <th className="py-1 pr-3 font-normal">Plus ones</th>
              {privateEvents.map((event) => (
                <th key={event.id} className="py-1 pr-3 font-normal">Invited: {event.name}</th>
              ))}
              <th className="py-1 pr-2 font-normal" />
            </tr>
          </thead>
          <tbody>
            {visible.map((guest) => (
              <tr key={guest.id} className="h-7 border-t border-line">
                <td className="px-2">
                  {editable ? <input type="checkbox" aria-label={`Select ${guest.full_name}`} checked={selected.has(guest.id)} onChange={() => toggle(guest.id)} /> : null}
                </td>
                <td className="pr-3 whitespace-nowrap">
                  <span className="mr-2 align-middle"><Initials name={guest.full_name} /></span>
                  {guest.full_name}
                  {guest.self_joined_at !== null ? (
                    <span className="ml-1 rounded-card border border-line px-1 text-xs text-muted" title="Joined with the venue code: Games, Camera and Wishes only">Walk-in</span>
                  ) : null}
                </td>
                <td className="pr-3 text-muted">{guest.household_id ? (households.get(guest.household_id)?.name ?? '—') : '—'}</td>
                <td className="pr-3">
                  <BattleSideCell
                    guest={guest}
                    householdSide={guest.household_id ? (households.get(guest.household_id)?.side ?? null) : null}
                    editable={editable}
                    disabled={pending}
                    onChange={(next) =>
                      void run(async () => {
                        await updateGuest(guest.id, { side: next });
                        reload();
                      })
                    }
                  />
                </td>
                <td className="pr-3">{guest.phone ?? '—'}</td>
                <td className="pr-3">{guest.age_group}</td>
                <td className="pr-3">{guest.plus_ones_allowed}</td>
                {privateEvents.map((event) => {
                  const key = `${event.id}:${guest.id}`;
                  return (
                    <td key={event.id} className="pr-3">
                      <input
                        type="checkbox"
                        aria-label={`Invite ${guest.full_name} to ${event.name}`}
                        checked={invited.has(key)}
                        disabled={!editable || pending}
                        onChange={(e) =>
                          void run(async () => {
                            await setInvited(projectId, event.id, guest.id, e.target.checked);
                            reload();
                          })
                        }
                      />
                    </td>
                  );
                })}
                <td className="pr-2 text-right">
                  {editable && guest.self_joined_at !== null ? (
                    <button
                      type="button"
                      className="mr-2 text-accent hover:underline"
                      disabled={pending}
                      title="Gives them the full guest portal (RSVP, gifts, photos)"
                      onClick={() => void run(async () => { await promoteWalkIn(guest.id); reload(); })}
                    >
                      Make full guest
                    </button>
                  ) : null}
                  {editable ? <button type="button" className="text-accent hover:underline" onClick={() => setEditing(guest)}>Edit</button> : null}
                </td>
              </tr>
            ))}
            {visible.length === 0 ? (
              <tr className="border-t border-line">
                <td colSpan={8 + privateEvents.length}>
                  <EmptyState
                    icon="guests"
                    note="No guests here yet."
                    action={editable ? <button type="button" className={hqButtonQuiet} onClick={() => setEditing('new')}>Add the first guest</button> : null}
                  />
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {events.length > 0 ? (
        <p className="text-muted">
          {privateEvents.length === 0
            ? 'Every event is visible to all guests. Mark an event “invited only” on the Events page to choose who sees it.'
            : 'Events visible to all guests need no tick here.'}
        </p>
      ) : null}

      <Households households={book.households} editable={editable} reload={reload} />
      {editable ? <CsvImport book={book} events={events} reload={reload} /> : null}
    </>
  );
}

function IssuedLinks({ links, book, events, onClose }: { links: IssuedLink[]; book: GuestBook; events: EventRow[]; onClose: () => void }) {
  const { project, projectId } = useHqProject();
  const [copied, setCopied] = useState<string | null>(null);
  const [language, setLanguage] = useState<MessageLanguage>('en');
  const venues = useAsync(() => listVenues(projectId), [projectId]);

  function messageFor(link: IssuedLink): string {
    const guest = book.guests.find((g) => g.id === link.guestId);
    const members = guest?.household_id ? book.guests.filter((g) => g.household_id === guest.household_id) : guest ? [guest] : [];
    return invitationMessage({
      language,
      guestName: link.name,
      hosts: parseBrandConfig(project.brand_config).coupleNames ?? project.name,
      timezone: project.timezone,
      events: toMessageEvents(eventsForHousehold(events, members, book.invitations), venues.data ?? []),
      link: link.link,
    });
  }

  // These links exist nowhere else: warn before a reload or tab close throws them away.
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(`${what} copied.`);
    } catch {
      setCopied('Couldn’t copy. Download the CSV instead.');
    }
  }

  function download() {
    const url = URL.createObjectURL(new Blob([inviteLinksCsv(links)], { type: 'text/csv' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'invite-links.csv';
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  return (
    <div role="dialog" aria-label="New invite links" className="space-y-2 rounded-card border border-warn bg-panel p-3">
      <p className="font-semibold">New invite links</p>
      <p className="text-warn-text">These are shown once. Copy, download or send them before you close this. Issuing again replaces them.</p>
      <ErrorLine message={venues.error ? `Venue names couldn’t be loaded, so messages leave them out: ${venues.error}` : null} />
      <label className="flex items-center gap-2">
        <span className="text-muted">Messages in</span>
        <LanguageSelect value={language} onChange={setLanguage} />
      </label>
      <ul className="max-h-64 divide-y divide-line overflow-y-auto">
        {links.map((link) => (
          <li key={link.guestId} className="flex items-center gap-2 py-1">
            <span className="w-40 shrink-0 truncate">{link.name}</span>
            <code className="min-w-0 flex-1 truncate">{link.link}</code>
            <button type="button" className={hqButtonQuiet} onClick={() => void copy(link.link, `Link for ${link.name}`)}>Copy link</button>
            <MessageActions phone={link.phone} message={messageFor(link)} />
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-2">
        <button type="button" className={hqButtonPrimary} onClick={() => void copy(links.map((l) => `${l.name}: ${l.link}`).join('\n'), 'All links')}>Copy all</button>
        <button type="button" className={hqButtonQuiet} onClick={download}>Download CSV</button>
        <button type="button" className={hqButtonQuiet} onClick={() => { if (window.confirm('Close? These links can’t be shown again.')) onClose(); }}>Done</button>
        <span aria-live="polite" className="text-muted">{copied}</span>
      </div>
    </div>
  );
}

function GuestForm({ guest, households, onDone, onCancel }: { guest: GuestRow | null; households: HouseholdRow[]; onDone: () => void; onCancel: () => void }) {
  const { projectId } = useHqProject();
  const [name, setName] = useState(guest?.full_name ?? '');
  const [householdId, setHouseholdId] = useState(guest?.household_id ?? '');
  const [phone, setPhone] = useState(guest?.phone ?? '');
  const [email, setEmail] = useState(guest?.email ?? '');
  const [age, setAge] = useState<GuestRow['age_group']>(guest?.age_group ?? 'adult');
  const [plusOnes, setPlusOnes] = useState(String(guest?.plus_ones_allowed ?? 0));
  const [notes, setNotes] = useState(guest?.notes ?? '');
  const { run, pending, error } = useAction();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const done = await run(async () => {
      if (!name.trim()) throw new Error('Give the guest a name.');
      const allowed = Number(plusOnes);
      if (!Number.isInteger(allowed) || allowed < 0 || allowed > 10) throw new Error('Plus ones must be a whole number from 0 to 10.');
      const row = {
        full_name: name.trim(),
        household_id: householdId || null,
        phone: phone.trim() || null,
        email: email.trim() || null,
        age_group: age,
        plus_ones_allowed: allowed,
        notes: notes.trim() || null,
      };
      if (guest) await updateGuest(guest.id, row);
      else await createGuest({ ...row, project_id: projectId });
      return true;
    });
    if (done) onDone();
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="space-y-2 rounded-card border border-line bg-panel p-3">
      <div className="grid gap-2 sm:grid-cols-3">
        <Field label="Name"><input className={hqInput} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Household">
          <select className={hqInput} value={householdId} onChange={(e) => setHouseholdId(e.target.value)}>
            <option value="">No household</option>
            {households.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
          </select>
        </Field>
        <Field label="Phone"><input className={hqInput} value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        <Field label="Email"><input type="email" className={hqInput} value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Age group">
          <select className={hqInput} value={age} onChange={(e) => setAge(AGES.find((a) => a === e.target.value) ?? 'adult')}>
            {AGES.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </Field>
        <Field label="Plus ones allowed"><input className={hqInput} inputMode="numeric" value={plusOnes} onChange={(e) => setPlusOnes(e.target.value)} /></Field>
      </div>
      <Field label="Notes (team only)"><textarea className={hqInput} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      <ErrorLine message={error} />
      <div className="flex items-center gap-2">
        <button type="submit" className={hqButtonPrimary} disabled={pending}>Save guest</button>
        <button type="button" className={hqButtonQuiet} onClick={onCancel}>Cancel</button>
        {guest ? (
          <button
            type="button"
            className="ml-auto text-danger hover:underline"
            disabled={pending}
            onClick={() =>
              void run(async () => {
                if (!window.confirm(`Delete ${guest.full_name}? Their invite link, RSVPs, travel details and wishes are deleted too.`)) return;
                await deleteGuest(guest.id);
                onDone();
              })
            }
          >
            Delete guest
          </button>
        ) : null}
      </div>
    </form>
  );
}

function Households({ households, editable, reload }: { households: HouseholdRow[]; editable: boolean; reload: () => void }) {
  const { projectId } = useHqProject();
  const [name, setName] = useState('');
  const { run, pending, error } = useAction();

  async function add(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    const done = await run(() => createHousehold({ project_id: projectId, name: name.trim() }).then(() => true));
    if (done) {
      setName('');
      reload();
    }
  }

  return (
    <Section title="Households">
      {households.length === 0 ? <p className="text-muted">No households yet. Guests in the same household can reply for each other.</p> : null}
      <ul className="divide-y divide-line">
        {households.map((household) => (
          <li key={household.id} className="flex h-7 items-center justify-between gap-2">
            <span>{household.name}</span>
            <select
              className={`${hqInput} w-auto!`}
              aria-label={`Side of ${household.name}`}
              value={household.side ?? ''}
              disabled={!editable || pending}
              onChange={(e) =>
                void run(async () => {
                  await updateHousehold(household.id, { side: SIDES.find((s) => s === e.target.value) ?? null });
                  reload();
                })
              }
            >
              <option value="">Side not set</option>
              {SIDES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </li>
        ))}
      </ul>
      {editable ? (
        <form onSubmit={(e) => void add(e)} className="mt-2 flex items-center gap-2">
          <input className={`${hqInput} w-64!`} aria-label="New household name" placeholder="Rao family" value={name} onChange={(e) => setName(e.target.value)} />
          <button type="submit" className={hqButtonQuiet} disabled={pending || !name.trim()}>Add household</button>
        </form>
      ) : null}
      <ErrorLine message={error} />
    </Section>
  );
}

function CsvImport({ book, events, reload }: { book: GuestBook; events: EventRow[]; reload: () => void }) {
  const { projectId } = useHqProject();
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [imported, setImported] = useState<number | null>(null);
  const [inputKey, setInputKey] = useState(0);
  const { run, pending, error } = useAction();

  async function onFile(file: File | undefined) {
    setImported(null);
    setPreview(null);
    if (!file) return;
    const text = await run(() => file.text());
    if (text !== undefined) setPreview(parseGuestCsv(text, new Set(events.map((e) => e.slug))));
  }

  async function confirmImport() {
    if (!preview) return;
    const count = await run(() => importGuests(projectId, preview.rows, book.households, new Map(events.map((e) => [e.slug, e.id]))));
    if (count !== undefined) {
      setImported(count);
      setPreview(null);
      setInputKey((k) => k + 1);
      reload();
    }
  }

  return (
    <Section title="Import from CSV">
      <p className="text-muted">
        Columns: <code>{CSV_TEMPLATE.split('\n')[0]}</code>. Only <code>name</code> is required. <code>events</code> takes event slugs separated by spaces.
      </p>
      <input key={inputKey} type="file" accept=".csv,text/csv" aria-label="CSV file" className="mt-2" onChange={(e) => void onFile(e.target.files?.[0])} />
      {preview ? (
        <div className="mt-2 space-y-2">
          <p>
            {preview.rows.length} {preview.rows.length === 1 ? 'guest' : 'guests'} ready to import
            {preview.errors.length > 0 ? `, ${preview.errors.length} ${preview.errors.length === 1 ? 'row' : 'rows'} will be skipped` : ''}.
          </p>
          {preview.errors.length > 0 ? (
            <ul className="max-h-40 overflow-y-auto text-danger">
              {preview.errors.map((e) => <li key={e.line}>Line {e.line}: {e.message}</li>)}
            </ul>
          ) : null}
          <button type="button" className={hqButtonPrimary} disabled={pending || preview.rows.length === 0} onClick={() => void confirmImport()}>
            {pending ? 'Importing…' : `Import ${preview.rows.length} ${preview.rows.length === 1 ? 'guest' : 'guests'}`}
          </button>
        </div>
      ) : null}
      {imported !== null ? <p className="mt-2 text-ok">Imported {imported} {imported === 1 ? 'guest' : 'guests'}.</p> : null}
      <ErrorLine message={error} />
    </Section>
  );
}

export default GuestsPage;

/**
 * HQ's override of a guest's battle side. "From household" clears the guest's own value so the household
 * decides (or, if the household is "both" or unset, the guest picks for themselves). The database keeps a
 * guest's pick locked; only an editor can change it here, and the trigger clears the "picked" mark.
 */
function BattleSideCell({ guest, householdSide, editable, disabled, onChange }: {
  guest: GuestRow;
  householdSide: string | null;
  editable: boolean;
  disabled: boolean;
  onChange: (side: BattleSide | null) => void;
}) {
  const inherited = effectiveSide(null, householdSide);
  const effective = effectiveSide(isSide(guest.side) ? guest.side : null, householdSide);
  const origin = guest.side ? (guest.side_chosen_at ? 'picked by guest' : 'set by HQ') : inherited ? 'from household' : 'not set';
  const label = effective ? SIDE_LABEL[effective] : 'Not set';
  if (!editable) {
    return <span>{label}<span className="ml-1 text-muted">· {origin}</span></span>;
  }
  return (
    <span className="flex items-center gap-1.5">
      <select
        className={`${hqInput} w-auto!`}
        aria-label={`Battle side of ${guest.full_name}`}
        value={guest.side ?? ''}
        disabled={disabled}
        onChange={(e) => onChange(isSide(e.target.value) ? e.target.value : null)}
      >
        <option value="">{inherited ? `From household (${SIDE_LABEL[inherited]})` : 'Not set (guest picks)'}</option>
        <option value="bride">{SIDE_LABEL.bride}</option>
        <option value="groom">{SIDE_LABEL.groom}</option>
      </select>
      <span className="whitespace-nowrap text-muted">{origin}</span>
    </span>
  );
}
