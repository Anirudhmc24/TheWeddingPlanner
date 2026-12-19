import { useState } from 'react';
import { Icon } from '@/app/ui/icons';
import { useAsync } from '@/lib/useAsync';
import { useInvite } from './InviteContext';
import {
  choiceFromStatus,
  DIETARY_OPTIONS,
  NOTES_MAX,
  toRsvpUpsert,
  validateRsvpPayload,
  type RsvpChoice,
  type RsvpDraft,
} from './lib/rsvp';
import { formatTime, groupByDay } from './lib/schedule';
import {
  fetchMyHousehold,
  fetchMyInvitations,
  fetchMyRsvps,
  fetchSchedule,
  upsertRsvp,
  type GuestRsvp,
  type HouseholdMember,
} from './queries';
import { Card, PageTitle, Status } from './ui/kit';
import { guestButtonQuiet, guestChip, guestInput } from './ui/styles';

const CHOICES: ReadonlyArray<{ value: RsvpChoice; label: string }> = [
  { value: 'going', label: 'Going' },
  { value: 'not_going', label: 'Not going' },
];

export function RsvpPage() {
  const { project } = useInvite();
  const { data, error, loading, reload } = useAsync(
    () => Promise.all([fetchSchedule(project.id), fetchMyHousehold(), fetchMyInvitations(project.id), fetchMyRsvps(project.id)]),
    [project.id],
  );

  if (!data) return <Status error={error} loading={loading} onRetry={reload} />;
  const [events, household, invitations, rsvps] = data;
  const invited = new Set(invitations.map((i) => `${i.event_id}:${i.guest_id}`));
  const days = groupByDay(events, project.timezone);

  return (
    <div>
      <PageTitle title="Will you join us?">
        {events.length === 0
          ? 'There’s nothing to reply to yet. Please look in again soon.'
          : 'Reply for each celebration. You can change your mind later.'}
      </PageTitle>
      <div className="space-y-6">
        {days.flatMap((day) =>
          day.events.map((event) => {
            const members = household.filter((m) => event.is_public || invited.has(`${event.id}:${m.id}`));
            if (members.length === 0) return null;
            return (
              <Card key={event.id}>
                <h3 className="font-display text-xl leading-snug">{event.name}</h3>
                <p className="text-sm text-muted">
                  {day.label}, {formatTime(event.starts_at, project.timezone)}
                </p>
                <ul className="mt-2 divide-y divide-line">
                  {members.map((member) => (
                    <MemberReply
                      key={member.id}
                      eventId={event.id}
                      member={member}
                      initial={rsvps.find((r) => r.event_id === event.id && r.guest_id === member.id) ?? null}
                    />
                  ))}
                </ul>
              </Card>
            );
          }),
        )}
      </div>
    </div>
  );
}

function draftFrom(row: GuestRsvp | null): RsvpDraft {
  return {
    choice: choiceFromStatus(row?.status),
    plusOnes: row?.plus_ones ?? 0,
    dietary: row?.dietary ?? null,
    notes: row?.dietary_notes ?? '',
  };
}

function MemberReply({ eventId, member, initial }: { eventId: string; member: HouseholdMember; initial: GuestRsvp | null }) {
  const { project } = useInvite();
  const [saved, setSaved] = useState(() => draftFrom(initial));
  const [draft, setDraft] = useState(saved);
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [error, setError] = useState<string | null>(null);
  const busy = state === 'saving';
  const allowed = member.plus_ones_allowed;

  /** Shows `next` at once and saves it; on failure the last saved reply comes back. */
  async function commit(next: RsvpDraft) {
    // HQ may have lowered the allowance since the last reply.
    const result = validateRsvpPayload({ ...next, plusOnes: Math.min(next.plusOnes, allowed) }, allowed);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setDraft(next);
    setError(null);
    setState('saving');
    try {
      await upsertRsvp(toRsvpUpsert({ projectId: project.id, eventId, guestId: member.id }, result.value));
      const stored: RsvpDraft = { ...result.value, notes: result.value.notes ?? '' };
      setSaved(stored);
      setDraft(stored);
      setState('saved');
    } catch {
      setDraft(saved);
      setState('idle');
      setError('That didn’t save. Check your connection and tap again.');
    }
  }

  const name = member.full_name;
  return (
    <li className="space-y-3 py-4 last:pb-0">
      <p className="font-medium [overflow-wrap:anywhere]">{name}</p>
      <div role="group" aria-label={`Reply for ${name}`} className="grid grid-cols-2 gap-2">
        {CHOICES.map((c) => {
          const selected = draft.choice === c.value;
          return (
            <button
              key={c.value}
              type="button"
              className={`flex min-h-24 flex-col items-center justify-center gap-2 rounded-control border-2 px-3 py-3 font-medium disabled:opacity-60 ${
                selected ? 'border-accent bg-accent/10 ring-2 ring-accent/30' : 'border-line bg-panel'
              }`}
              aria-pressed={selected}
              disabled={busy}
              onClick={() => void commit({ ...draft, choice: c.value })}
            >
              <span className={`flex size-8 items-center justify-center rounded-full ${selected ? 'bg-accent text-accent-fg' : 'bg-well text-muted'}`}>
                <Icon name={c.value === 'going' ? 'check' : 'cross'} />
              </span>
              {c.label}
            </button>
          );
        })}
      </div>

      {draft.choice === 'going' ? (
        <div className="space-y-4">
          {allowed > 0 ? (
            <div className="flex items-center justify-between gap-3">
              <span>Guests coming with you</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className={guestButtonQuiet}
                  aria-label="One fewer guest"
                  disabled={busy || draft.plusOnes <= 0}
                  onClick={() => void commit({ ...draft, plusOnes: draft.plusOnes - 1 })}
                >
                  −
                </button>
                <output className="min-w-6 text-center tabular-nums">{draft.plusOnes}</output>
                <button
                  type="button"
                  className={guestButtonQuiet}
                  aria-label="One more guest"
                  disabled={busy || draft.plusOnes >= allowed}
                  onClick={() => void commit({ ...draft, plusOnes: draft.plusOnes + 1 })}
                >
                  +
                </button>
              </div>
            </div>
          ) : null}
          <div>
            <p className="mb-2 text-sm text-muted">Meal preference</p>
            <div className="flex flex-wrap gap-2">
              {DIETARY_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={guestChip(draft.dietary === option.value)}
                  aria-pressed={draft.dietary === option.value}
                  disabled={busy}
                  onClick={() => void commit({ ...draft, dietary: draft.dietary === option.value ? null : option.value })}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          <label className="block">
            <span className="mb-2 block text-sm text-muted">Anything the kitchen should know?</span>
            <input
              className={guestInput}
              value={draft.notes}
              maxLength={NOTES_MAX}
              disabled={busy}
              placeholder="No peanuts, please"
              onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
            />
          </label>
          {draft.notes.trim() !== saved.notes ? (
            <button type="button" className={guestButtonQuiet} disabled={busy} onClick={() => void commit(draft)}>
              Save note
            </button>
          ) : null}
        </div>
      ) : null}

      <p aria-live="polite" className={error ? 'text-sm text-danger' : 'text-sm text-ok'}>
        {error ?? (state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved, thank you.' : '')}
      </p>
    </li>
  );
}

export default RsvpPage;
