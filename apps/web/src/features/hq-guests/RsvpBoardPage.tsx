import { useEffect, useState } from 'react';
import { Badge, ErrorLine, Loading, Section } from '@/app/ui/layout';
import { hqInput } from '@/app/ui/styles';
import { listEvents } from '@/features/hq-events/queries';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { useAsync } from '@/lib/useAsync';
import { loadGuestBook, loadRsvpBoard, subscribeToRsvps } from './queries';
import { Reminders } from './Reminders';

const COLUMNS = [
  { key: 'attending_guests', label: 'Going' },
  { key: 'attending_plus_ones', label: 'Plus ones' },
  { key: 'adults', label: 'Adults' },
  { key: 'children', label: 'Children' },
  { key: 'infants', label: 'Infants' },
  { key: 'veg', label: 'Veg' },
  { key: 'non_veg', label: 'Non-veg' },
  { key: 'jain', label: 'Jain' },
  { key: 'vegan', label: 'Vegan' },
  { key: 'eggetarian', label: 'Egg' },
  { key: 'dietary_unspecified', label: 'Other / unset' },
  { key: 'maybe', label: 'Maybe' },
  { key: 'declined', label: 'Not going' },
] as const;

const STATUS = {
  attending: { label: 'Going', tone: 'ok' },
  declined: { label: 'Not going', tone: 'danger' },
  maybe: { label: 'Maybe', tone: 'warn' },
  pending: { label: 'No reply', tone: 'muted' },
} as const;

export function RsvpBoardPage() {
  const { projectId, role } = useHqProject();
  const board = useAsync(() => loadRsvpBoard(projectId), [projectId]);
  const book = useAsync(() => loadGuestBook(projectId), [projectId]);
  const events = useAsync(() => listEvents(projectId), [projectId]);
  const [eventId, setEventId] = useState('');
  const { reload } = board;
  useEffect(() => subscribeToRsvps(projectId, reload), [projectId, reload]);

  const event = events.data?.find((e) => e.id === eventId) ?? events.data?.[0] ?? null;
  const invited = new Set(book.data?.invitations.map((i) => `${i.event_id}:${i.guest_id}`));
  const replies = new Map(board.data?.rsvps.filter((r) => r.event_id === event?.id).map((r) => [r.guest_id, r]));
  const rows = event ? (book.data?.guests ?? []).filter((g) => event.is_public || invited.has(`${event.id}:${g.id}`) || replies.has(g.id)) : [];

  return (
    <div className="space-y-3">
      <header>
        <h1 className="font-display text-base font-semibold">RSVPs</h1>
        <p className="text-muted">Catering headcount per event, updated as guests reply.</p>
      </header>
      <ErrorLine message={board.error ?? book.error ?? events.error} />

      <Section title="Headcount">
        {!board.data ? (
          board.loading ? <Loading what="headcount" /> : null
        ) : board.data.headcount.length === 0 ? (
          <p className="text-muted">No events yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="text-muted">
                  <th className="py-1 pr-3 text-left font-normal">Event</th>
                  {COLUMNS.map((c) => <th key={c.key} className="px-2 py-1 text-right font-normal">{c.label}</th>)}
                </tr>
              </thead>
              <tbody>
                {board.data.headcount.map((row) => (
                  <tr key={row.event_id} className="h-7 border-t border-line">
                    <td className="pr-3">{row.event_name}</td>
                    {COLUMNS.map((c) => <td key={c.key} className="px-2 text-right">{row[c.key] ?? 0}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {role.canEdit && board.data && book.data && events.data ? (
        <Reminders book={book.data} events={events.data} rsvps={board.data.rsvps} />
      ) : null}

      <Section
        title="Replies"
        actions={
          events.data && events.data.length > 0 ? (
            <select className={`${hqInput} w-auto!`} aria-label="Event" value={event?.id ?? ''} onChange={(e) => setEventId(e.target.value)}>
              {events.data.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
          ) : null
        }
      >
        {!book.data || !board.data ? (
          book.loading || board.loading ? <Loading what="replies" /> : null
        ) : rows.length === 0 ? (
          <p className="text-muted">Nobody is invited to this event yet.</p>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="text-left text-muted">
                <th className="py-1 pr-3 font-normal">Guest</th>
                <th className="py-1 pr-3 font-normal">Reply</th>
                <th className="py-1 pr-3 font-normal">Plus ones</th>
                <th className="py-1 pr-3 font-normal">Meal</th>
                <th className="py-1 font-normal">Note</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((guest) => {
                const reply = replies.get(guest.id);
                const status = STATUS[reply?.status ?? 'pending'];
                return (
                  <tr key={guest.id} className="h-7 border-t border-line">
                    <td className="pr-3">{guest.full_name}</td>
                    <td className="pr-3"><Badge tone={status.tone}>{status.label}</Badge></td>
                    <td className="pr-3">{reply?.plus_ones ?? 0}</td>
                    <td className="pr-3">{reply?.dietary?.replace('_', '-') ?? '—'}</td>
                    <td>{reply?.dietary_notes ?? '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Section>
    </div>
  );
}

export default RsvpBoardPage;
