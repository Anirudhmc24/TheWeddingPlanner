import { useState, type FormEvent } from 'react';
import { ErrorLine, Field, Loading, Section } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { formatTimeRange, groupByDay } from '@/features/invite/lib/schedule';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { safeHttpUrl } from '@/lib/maps';
import { useAction, useAsync } from '@/lib/useAsync';
import { isoToZonedInput, zonedInputToIso } from '@/lib/zoned';
import {
  deleteEvent,
  deleteVenue,
  listEvents,
  listVenues,
  saveEvent,
  saveVenue,
  type EventRow,
  type VenueRow,
} from './queries';

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63);
}

export function EventsPage() {
  const { projectId, project, role } = useHqProject();
  const editable = role.canEdit;
  const events = useAsync(() => listEvents(projectId), [projectId]);
  const venues = useAsync(() => listVenues(projectId), [projectId]);
  const [editingEvent, setEditingEvent] = useState<EventRow | 'new' | null>(null);
  const [editingVenue, setEditingVenue] = useState<VenueRow | 'new' | null>(null);
  const venueName = new Map((venues.data ?? []).map((v) => [v.id, v.name]));

  return (
    <div className="space-y-3">
      <header>
        <h1 className="font-display text-base font-semibold">Events</h1>
        <p className="text-muted">Times are in {project.timezone}. Invitation-only events show only to invited households and never on the TV wall.</p>
      </header>

      <Section
        title="Events"
        actions={editable ? <button type="button" className={hqButtonQuiet} onClick={() => setEditingEvent('new')}>Add event</button> : null}
      >
        <ErrorLine message={events.error} />
        {!events.data ? (
          events.loading ? <Loading what="events" /> : null
        ) : events.data.length === 0 ? (
          <p className="text-muted">No events yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="text-left text-muted">
                  <th className="py-1 pr-3 font-normal">Event</th>
                  <th className="py-1 pr-3 font-normal">When</th>
                  <th className="py-1 pr-3 font-normal">Venue</th>
                  <th className="py-1 pr-3 font-normal">Dress code</th>
                  <th className="py-1 pr-3 font-normal">Visible to</th>
                  <th className="py-1 font-normal" />
                </tr>
              </thead>
              <tbody>
                {events.data.map((event) => (
                  <tr key={event.id} className="h-7 border-t border-line">
                    <td className="pr-3">{event.name} <span className="text-muted">{event.slug}</span></td>
                    <td className="pr-3 whitespace-nowrap">
                      {groupByDay([event], project.timezone)[0]?.label}, {formatTimeRange(event.starts_at, event.ends_at, project.timezone)}
                    </td>
                    <td className="pr-3">{event.venue_id ? (venueName.get(event.venue_id) ?? '—') : '—'}</td>
                    <td className="pr-3">{event.dress_code ?? '—'}</td>
                    <td className="pr-3">{event.is_public ? 'All guests' : 'Invited only'}</td>
                    <td className="text-right">
                      {editable ? <button type="button" className="text-accent hover:underline" onClick={() => setEditingEvent(event)}>Edit</button> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {editingEvent ? (
          <EventForm
            key={editingEvent === 'new' ? 'new' : editingEvent.id}
            event={editingEvent === 'new' ? null : editingEvent}
            venues={venues.data ?? []}
            onDone={() => {
              setEditingEvent(null);
              events.reload();
            }}
            onCancel={() => setEditingEvent(null)}
          />
        ) : null}
      </Section>

      <Section
        title="Venues"
        actions={editable ? <button type="button" className={hqButtonQuiet} onClick={() => setEditingVenue('new')}>Add venue</button> : null}
      >
        <ErrorLine message={venues.error} />
        {!venues.data ? (
          venues.loading ? <Loading what="venues" /> : null
        ) : venues.data.length === 0 ? (
          <p className="text-muted">No venues yet.</p>
        ) : (
          <table className="w-full">
            <tbody>
              {venues.data.map((venue) => (
                <tr key={venue.id} className="h-7 border-b border-line last:border-b-0">
                  <td className="pr-3">{venue.name}</td>
                  <td className="pr-3 text-muted">{venue.address ?? '—'}</td>
                  <td className="text-right">
                    {editable ? <button type="button" className="text-accent hover:underline" onClick={() => setEditingVenue(venue)}>Edit</button> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {editingVenue ? (
          <VenueForm
            key={editingVenue === 'new' ? 'new' : editingVenue.id}
            venue={editingVenue === 'new' ? null : editingVenue}
            onDone={() => {
              setEditingVenue(null);
              venues.reload();
              events.reload();
            }}
            onCancel={() => setEditingVenue(null)}
          />
        ) : null}
      </Section>
    </div>
  );
}

function EventForm({ event, venues, onDone, onCancel }: { event: EventRow | null; venues: VenueRow[]; onDone: () => void; onCancel: () => void }) {
  const { projectId, project } = useHqProject();
  const tz = project.timezone;
  const [name, setName] = useState(event?.name ?? '');
  const [slug, setSlug] = useState(event?.slug ?? '');
  const [startsAt, setStartsAt] = useState(() => isoToZonedInput(event?.starts_at, tz));
  const [endsAt, setEndsAt] = useState(() => isoToZonedInput(event?.ends_at, tz));
  const [venueId, setVenueId] = useState(event?.venue_id ?? '');
  const [dressCode, setDressCode] = useState(event?.dress_code ?? '');
  const [description, setDescription] = useState(event?.description ?? '');
  const [isPublic, setIsPublic] = useState(event?.is_public ?? true);
  const [sort, setSort] = useState(String(event?.sort ?? 0));
  const [cameraKind, setCameraKind] = useState<string>(event ? (event.camera_kind ?? 'off') : 'disposable');
  const [filmQuota, setFilmQuota] = useState(String(event?.film_quota ?? 24));
  const [revealAt, setRevealAt] = useState(() => isoToZonedInput(event?.reveal_at, tz));
  const { run, pending, error } = useAction();

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const done = await run(async () => {
      const starts = zonedInputToIso(startsAt, tz);
      const ends = zonedInputToIso(endsAt, tz);
      if (!name.trim()) throw new Error('Give the event a name.');
      if (!starts) throw new Error('Choose when the event starts.');
      if (ends && ends < starts) throw new Error('The event can’t end before it starts.');
      if (!Number.isInteger(Number(sort))) throw new Error('Order must be a whole number.');
      const quota = Number(filmQuota);
      if (!Number.isInteger(quota) || quota < 0 || quota > 500) throw new Error('Frames per guest must be a whole number from 0 to 500.');
      const reveal = zonedInputToIso(revealAt, tz);
      await saveEvent(event?.id ?? null, {
        project_id: projectId,
        name: name.trim(),
        slug: slug.trim() || slugify(name),
        starts_at: starts,
        ends_at: ends,
        venue_id: venueId || null,
        dress_code: dressCode.trim() || null,
        description: description.trim() || null,
        is_public: isPublic,
        sort: Number(sort),
        camera_kind: cameraKind === 'disposable' || cameraKind === 'instax' ? cameraKind : null,
        film_quota: quota,
        reveal_at: reveal,
      });
      return true;
    });
    if (done) onDone();
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="mt-3 space-y-2 rounded-card border border-line bg-bg p-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Name"><input className={hqInput} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Slug (used in CSV import)"><input className={hqInput} value={slug} placeholder={slugify(name)} onChange={(e) => setSlug(e.target.value)} /></Field>
        <Field label="Starts"><input type="datetime-local" className={hqInput} value={startsAt} onChange={(e) => setStartsAt(e.target.value)} /></Field>
        <Field label="Ends"><input type="datetime-local" className={hqInput} value={endsAt} onChange={(e) => setEndsAt(e.target.value)} /></Field>
        <Field label="Venue">
          <select className={hqInput} value={venueId} onChange={(e) => setVenueId(e.target.value)}>
            <option value="">No venue</option>
            {venues.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </Field>
        <Field label="Dress code"><input className={hqInput} value={dressCode} onChange={(e) => setDressCode(e.target.value)} /></Field>
        <Field label="Order within the same start time"><input className={hqInput} inputMode="numeric" value={sort} onChange={(e) => setSort(e.target.value)} /></Field>
        <label className="flex items-center gap-2 self-end py-1">
          <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} />
          Visible to all guests
        </label>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <Field label="Guest camera">
          <select className={hqInput} value={cameraKind} onChange={(e) => setCameraKind(e.target.value)}>
            <option value="disposable">Disposable (develops at the reveal)</option>
            <option value="instax">Instax (prints at once)</option>
            <option value="off">Off</option>
          </select>
        </Field>
        <Field label="Frames per guest"><input className={hqInput} inputMode="numeric" value={filmQuota} onChange={(e) => setFilmQuota(e.target.value)} /></Field>
        <Field label="Reveal time (disposable)"><input type="datetime-local" className={hqInput} value={revealAt} onChange={(e) => setRevealAt(e.target.value)} /></Field>
      </div>
      {cameraKind === 'disposable' && !revealAt ? (
        <p className="text-warn-text">With no reveal time, guests can’t see their disposable photos until you set one.</p>
      ) : null}
      <Field label="Description (guests see this)"><textarea className={hqInput} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
      <ErrorLine message={error} />
      <div className="flex items-center gap-2">
        <button type="submit" className={hqButtonPrimary} disabled={pending}>Save event</button>
        <button type="button" className={hqButtonQuiet} onClick={onCancel}>Cancel</button>
        {event ? (
          <button
            type="button"
            className="ml-auto text-danger hover:underline"
            disabled={pending}
            onClick={() =>
              void run(async () => {
                if (!window.confirm(`Delete "${event.name}"? Its invitations and RSVPs are deleted with it.`)) return;
                await deleteEvent(event.id);
                onDone();
              })
            }
          >
            Delete event
          </button>
        ) : null}
      </div>
    </form>
  );
}

function VenueForm({ venue, onDone, onCancel }: { venue: VenueRow | null; onDone: () => void; onCancel: () => void }) {
  const { projectId } = useHqProject();
  const [name, setName] = useState(venue?.name ?? '');
  const [address, setAddress] = useState(venue?.address ?? '');
  const [mapsUrl, setMapsUrl] = useState(venue?.maps_url ?? '');
  const { run, pending, error } = useAction();

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const done = await run(async () => {
      if (!name.trim()) throw new Error('Give the venue a name.');
      const link = safeHttpUrl(mapsUrl);
      if (mapsUrl.trim() && !link) throw new Error('The Maps link must be a web address.');
      await saveVenue(venue?.id ?? null, {
        project_id: projectId,
        name: name.trim(),
        address: address.trim() || null,
        maps_url: link,
      });
      return true;
    });
    if (done) onDone();
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="mt-3 space-y-2 rounded-card border border-line bg-bg p-3">
      <Field label="Name"><input className={hqInput} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Address"><input className={hqInput} value={address} onChange={(e) => setAddress(e.target.value)} /></Field>
      <Field label="Google Maps link"><input className={hqInput} value={mapsUrl} onChange={(e) => setMapsUrl(e.target.value)} /></Field>
      <ErrorLine message={error} />
      <div className="flex items-center gap-2">
        <button type="submit" className={hqButtonPrimary} disabled={pending}>Save venue</button>
        <button type="button" className={hqButtonQuiet} onClick={onCancel}>Cancel</button>
        {venue ? (
          <button
            type="button"
            className="ml-auto text-danger hover:underline"
            disabled={pending}
            onClick={() =>
              void run(async () => {
                if (!window.confirm(`Delete "${venue.name}"? A venue that an event still uses can’t be deleted.`)) return;
                await deleteVenue(venue.id);
                onDone();
              })
            }
          >
            Delete venue
          </button>
        ) : null}
      </div>
    </form>
  );
}

export default EventsPage;
