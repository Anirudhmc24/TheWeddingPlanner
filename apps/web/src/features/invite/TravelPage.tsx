import { useState, type FormEvent } from 'react';
import { useAsync } from '@/lib/useAsync';
import { useInvite } from './InviteContext';
import { draftFromRow, TRAVEL_MODES, validateTravelPayload, type TravelDraft } from './lib/travel';
import { fetchMyHousehold, fetchMyTravel, upsertTravel, type GuestTravel, type HouseholdMember } from './queries';
import { Card, PageTitle, Status } from './ui/kit';
import { guestButton, guestButtonQuiet, guestInput } from './ui/styles';

export function TravelPage() {
  const { project } = useInvite();
  const { data, error, loading, reload } = useAsync(
    () => Promise.all([fetchMyHousehold(), fetchMyTravel(project.id)]),
    [project.id],
  );
  // The first member's last saved answers, offered to the others as a starting point.
  const [firstSaved, setFirstSaved] = useState<GuestTravel | null>(null);

  if (!data) return <Status error={error} loading={loading} onRetry={reload} />;
  const [household, travel] = data;
  const first = household[0];
  const template = firstSaved ?? travel.find((t) => t.guest_id === first?.id) ?? null;

  return (
    <div>
      <PageTitle title="Travel and stay">
        Let us know how you’re coming and whether you’d like a room. Every field is optional.
      </PageTitle>
      <div className="space-y-6">
        {household.map((member) => (
          <MemberTravel
            key={member.id}
            member={member}
            initial={travel.find((t) => t.guest_id === member.id) ?? null}
            copyFrom={first && member.id !== first.id && template ? { name: first.full_name, row: template } : null}
            onSaved={member.id === first?.id ? setFirstSaved : undefined}
          />
        ))}
      </div>
    </div>
  );
}

const checkRow = 'flex min-h-11 items-center gap-3';
const checkBox = 'size-6 shrink-0 accent-accent';
const fieldLabel = 'mb-1 block text-sm text-muted';

function MemberTravel({
  member,
  initial,
  copyFrom,
  onSaved,
}: {
  member: HouseholdMember;
  initial: GuestTravel | null;
  copyFrom: { name: string; row: GuestTravel } | null;
  onSaved: ((row: GuestTravel) => void) | undefined;
}) {
  const { project } = useInvite();
  const tz = project.timezone;
  const [row, setRow] = useState(initial);
  const [draft, setDraft] = useState(() => draftFromRow(initial, tz));
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [error, setError] = useState<string | null>(null);

  function set<K extends keyof TravelDraft>(key: K, value: TravelDraft[K]) {
    setDraft((d) => ({ ...d, [key]: value }));
    setState('idle');
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const result = validateTravelPayload(draft, { projectId: project.id, guestId: member.id }, tz);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    setState('saving');
    try {
      const stored = await upsertTravel(result.value);
      setRow(stored);
      onSaved?.(stored);
      setState('saved');
    } catch {
      setState('idle');
      setError('That didn’t save. Check your connection and try again.');
    }
  }

  const modeSelect = (key: 'arrivalMode' | 'departureMode') => (
    <label className="block">
      <span className={fieldLabel}>How</span>
      <select
        className={guestInput}
        value={draft[key]}
        onChange={(e) => set(key, TRAVEL_MODES.find((m) => m.value === e.target.value)?.value ?? '')}
      >
        <option value="">Not sure yet</option>
        {TRAVEL_MODES.map((m) => (
          <option key={m.value} value={m.value}>{m.label}</option>
        ))}
      </select>
    </label>
  );

  return (
    <Card>
      <h3 className="font-display text-xl leading-snug [overflow-wrap:anywhere]">{member.full_name}</h3>
      {row?.travel_status === 'confirmed' ? (
        <div className="mt-3 rounded-card border border-ok/40 p-4">
          <p className="text-ok">All arranged.</p>
          {row.hq_hotel ? <p>{row.hq_hotel}</p> : null}
          {row.hq_room ? <p className="text-muted">Room {row.hq_room}</p> : null}
        </div>
      ) : null}
      <form onSubmit={(e) => void save(e)} className="mt-4 space-y-6">
        {copyFrom ? (
          <button
            type="button"
            className={guestButtonQuiet}
            onClick={() => {
              setDraft(draftFromRow(copyFrom.row, tz));
              setState('idle');
            }}
          >
            Same as {copyFrom.name}
          </button>
        ) : null}
        <fieldset className="min-w-0 space-y-3">
          <legend className="font-medium">Arriving</legend>
          <label className="block">
            <span className={fieldLabel}>Date and time</span>
            <input type="datetime-local" className={guestInput} value={draft.arrivalAt} onChange={(e) => set('arrivalAt', e.target.value)} />
          </label>
          {modeSelect('arrivalMode')}
          <label className="block">
            <span className={fieldLabel}>Flight or train number</span>
            <input className={guestInput} value={draft.arrivalRef} maxLength={80} onChange={(e) => set('arrivalRef', e.target.value)} />
          </label>
          <label className={checkRow}>
            <input type="checkbox" className={checkBox} checked={draft.pickupNeeded} onChange={(e) => set('pickupNeeded', e.target.checked)} />
            I’d like to be picked up
          </label>
        </fieldset>
        <fieldset className="min-w-0 space-y-3">
          <legend className="font-medium">Leaving</legend>
          <label className="block">
            <span className={fieldLabel}>Date and time</span>
            <input type="datetime-local" className={guestInput} value={draft.departureAt} onChange={(e) => set('departureAt', e.target.value)} />
          </label>
          {modeSelect('departureMode')}
          <label className="block">
            <span className={fieldLabel}>Flight or train number</span>
            <input className={guestInput} value={draft.departureRef} maxLength={80} onChange={(e) => set('departureRef', e.target.value)} />
          </label>
          <label className={checkRow}>
            <input type="checkbox" className={checkBox} checked={draft.dropNeeded} onChange={(e) => set('dropNeeded', e.target.checked)} />
            I’d like a ride when I leave
          </label>
        </fieldset>
        <fieldset className="min-w-0 space-y-3">
          <legend className="font-medium">Staying</legend>
          <label className={checkRow}>
            <input type="checkbox" className={checkBox} checked={draft.needsStay} onChange={(e) => set('needsStay', e.target.checked)} />
            Please arrange a room
          </label>
          {draft.needsStay ? (
            <>
              <label className="block">
                <span className={fieldLabel}>Check in</span>
                <input type="date" className={guestInput} value={draft.checkIn} onChange={(e) => set('checkIn', e.target.value)} />
              </label>
              <label className="block">
                <span className={fieldLabel}>Check out</span>
                <input type="date" className={guestInput} value={draft.checkOut} onChange={(e) => set('checkOut', e.target.value)} />
              </label>
              <label className="block">
                <span className={fieldLabel}>Rooms</span>
                <select className={guestInput} value={draft.rooms} onChange={(e) => set('rooms', Number(e.target.value))}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
              </label>
            </>
          ) : null}
          <label className="block">
            <span className={fieldLabel}>Anything else?</span>
            <textarea className={guestInput} rows={3} value={draft.notes} maxLength={300} onChange={(e) => set('notes', e.target.value)} />
          </label>
        </fieldset>
        <div>
          <button type="submit" className={guestButton} disabled={state === 'saving'}>
            {state === 'saving' ? 'Saving…' : 'Save travel details'}
          </button>
          <p aria-live="polite" className={`mt-2 text-sm ${error ? 'text-danger' : 'text-ok'}`}>
            {error ?? (state === 'saved' ? 'Saved, thank you.' : '')}
          </p>
        </div>
      </form>
    </Card>
  );
}

export default TravelPage;
