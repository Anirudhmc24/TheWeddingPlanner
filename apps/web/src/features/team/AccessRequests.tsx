import { useState } from 'react';
import { EmptyState, ErrorLine, Loading, Section } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { formatShortDate } from '@/lib/dates';
import { errorMessage, useAsync } from '@/lib/useAsync';
import { ACCESS_ROLE_CHOICES, roleChoice } from './lib/roles';
import { approveAccessRequest, declineAccessRequest, listPendingAccessRequests, type AccessRequestRow } from './queries';

/** People who signed in and asked to join. Owner only: the database shows anyone else nothing but their own row. */
export function AccessRequests({ orgId }: { orgId: string }) {
  const requests = useAsync(() => listPendingAccessRequests(orgId), [orgId]);
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function decide(row: AccessRequestRow, approve: boolean) {
    const picked = roleChoice(choice[row.id] ?? '');
    if (approve && !picked) {
      setFailure('Choose what this person may see first.');
      return;
    }
    setBusy(row.id);
    setFailure(null);
    setDone(null);
    try {
      if (approve && picked) await approveAccessRequest(row.id, picked.scope, picked.role);
      else await declineAccessRequest(row.id);
      setDone(approve ? `${row.email} can now sign in. Ask them to reload Wedding HQ.` : `Declined ${row.email}.`);
      requests.reload();
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Section title={`People asking to join${requests.data?.length ? ` (${requests.data.length})` : ''}`}>
      <ErrorLine message={requests.error ?? failure} />
      {done ? <p role="status" className="mb-2 text-ok">{done}</p> : null}
      {requests.loading && !requests.data ? <Loading what="requests" /> : null}
      {requests.data?.length === 0 ? (
        <EmptyState icon="guests" note="No one is waiting. When someone signs in and asks, they appear here." />
      ) : null}
      <ul className="divide-y divide-line">
        {requests.data?.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span>
              <span className="block font-semibold">{row.email}</span>
              <span className="block text-muted">Asked on {formatShortDate(row.requested_at.slice(0, 10))}</span>
            </span>
            <span className="flex flex-wrap items-center gap-2">
              <select
                aria-label={`Access for ${row.email}`}
                className={`${hqInput} w-auto`}
                value={choice[row.id] ?? ''}
                onChange={(e) => setChoice((c) => ({ ...c, [row.id]: e.target.value }))}
              >
                <option value="">Choose access…</option>
                {ACCESS_ROLE_CHOICES.map((c) => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
              <button type="button" className={hqButtonPrimary} disabled={busy === row.id} onClick={() => void decide(row, true)}>Approve</button>
              <button type="button" className={hqButtonQuiet} disabled={busy === row.id} onClick={() => void decide(row, false)}>Decline</button>
            </span>
            {choice[row.id] ? <p className="basis-full text-muted">{roleChoice(choice[row.id] ?? '')?.detail}</p> : null}
          </li>
        ))}
      </ul>
    </Section>
  );
}
