import { useEffect, useState } from 'react';
import { ErrorLine, Loading } from '@/app/ui/layout';
import { hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { isoToZonedInput } from '@/lib/zoned';
import { useAction, useAsync } from '@/lib/useAsync';
import { listTravel, subscribeToTravel, updateTravel, type GuestRow, type TravelRow } from './queries';

const STATUSES: ReadonlyArray<{ value: TravelRow['travel_status']; label: string }> = [
  { value: 'requested', label: 'Requested' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'not_needed', label: 'Not needed' },
];

export function TravelRequests({ projectId, guests, editable }: { projectId: string; guests: GuestRow[]; editable: boolean }) {
  const travel = useAsync(() => listTravel(projectId), [projectId]);
  const { reload } = travel;
  useEffect(() => subscribeToTravel(projectId, reload), [projectId, reload]);
  const names = new Map(guests.map((g) => [g.id, g.full_name]));

  if (!travel.data) return travel.error ? <ErrorLine message={travel.error} /> : <Loading what="travel requests" />;
  if (travel.data.length === 0) return <p className="text-muted">No travel details yet. They appear here as guests fill them in.</p>;

  return (
    <div className="overflow-x-auto rounded-card border border-line bg-panel">
      <table className="w-full">
        <thead>
          <tr className="text-left text-muted">
            <th className="px-2 py-1 font-normal">Guest</th>
            <th className="py-1 pr-3 font-normal">Arrives</th>
            <th className="py-1 pr-3 font-normal">Leaves</th>
            <th className="py-1 pr-3 font-normal">Stay</th>
            <th className="py-1 pr-3 font-normal">Guest’s note</th>
            <th className="py-1 pr-3 font-normal">Status</th>
            <th className="py-1 pr-3 font-normal">Hotel (guest sees)</th>
            <th className="py-1 pr-3 font-normal">Room (guest sees)</th>
            <th className="py-1 pr-2 font-normal" />
          </tr>
        </thead>
        <tbody>
          {travel.data.map((row) => (
            // Keyed on updated_at so a Realtime change resets the inputs to the stored values.
            <TravelLine key={`${row.id}:${row.updated_at}`} row={row} name={names.get(row.guest_id) ?? '—'} editable={editable} onSaved={reload} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function leg(at: string | null, mode: string | null, ref: string | null, ride: boolean, rideLabel: string, timezone: string): string {
  const parts = [at ? isoToZonedInput(at, timezone).replace('T', ' ') : null, mode, ref, ride ? rideLabel : null].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : '—';
}

function TravelLine({ row, name, editable, onSaved }: { row: TravelRow; name: string; editable: boolean; onSaved: () => void }) {
  const { project } = useHqProject();
  const [status, setStatus] = useState(row.travel_status);
  const [hotel, setHotel] = useState(row.hq_hotel ?? '');
  const [room, setRoom] = useState(row.hq_room ?? '');
  const { run, pending, error } = useAction();
  const dirty = status !== row.travel_status || hotel !== (row.hq_hotel ?? '') || room !== (row.hq_room ?? '');
  const stay = row.needs_stay
    ? [`${row.rooms ?? 1} room${(row.rooms ?? 1) === 1 ? '' : 's'}`, row.stay_check_in, row.stay_check_out].filter(Boolean).join(', ')
    : '—';

  return (
    <tr className="h-7 border-t border-line">
      <td className="px-2">{name}</td>
      <td className="pr-3">{leg(row.arrival_at, row.arrival_mode, row.arrival_ref, row.pickup_needed, 'pickup', project.timezone)}</td>
      <td className="pr-3">{leg(row.departure_at, row.departure_mode, row.departure_ref, row.drop_needed, 'drop', project.timezone)}</td>
      <td className="pr-3">{stay}</td>
      <td className="max-w-48 pr-3">{row.guest_notes ?? '—'}</td>
      <td className="pr-3">
        <select className={hqInput} aria-label={`Travel status for ${name}`} value={status} disabled={!editable} onChange={(e) => setStatus(STATUSES.find((s) => s.value === e.target.value)?.value ?? status)}>
          {STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
      </td>
      <td className="pr-3"><input className={`${hqInput} min-w-32`} aria-label={`Hotel for ${name}`} value={hotel} maxLength={120} disabled={!editable} onChange={(e) => setHotel(e.target.value)} /></td>
      <td className="pr-3"><input className={`${hqInput} min-w-16`} aria-label={`Room for ${name}`} value={room} maxLength={60} disabled={!editable} onChange={(e) => setRoom(e.target.value)} /></td>
      <td className="pr-2">
        {editable && dirty ? (
          <button
            type="button"
            className={hqButtonQuiet}
            disabled={pending}
            onClick={() =>
              void run(async () => {
                await updateTravel(row.id, { travel_status: status, hq_hotel: hotel.trim() || null, hq_room: room.trim() || null });
                onSaved();
              })
            }
          >
            Save
          </button>
        ) : null}
        <ErrorLine message={error} />
      </td>
    </tr>
  );
}
