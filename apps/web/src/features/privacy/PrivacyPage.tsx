import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { paths } from '@/app/paths';
import { Badge, ErrorLine, Loading, Section } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { useLiveData } from '@/features/games/useLiveData';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { formatShortDate, todayIn } from '@/lib/dates';
import { errorMessage } from '@/lib/useAsync';
import {
  canActOnRequests, matchesFilter, REASON_MAX, reasonProblem, REQUEST_FILTERS, requestStatus, retentionNotices,
  type BiometricRequest, type RequestFilter, type RequestStatus, type Retention,
} from './lib/privacy';
import { fetchRequests, fetchRetention, staffWithdraw } from './queries';

/** Nothing here changes second to second, and the biometric tables are not on Realtime: a slow poll is enough. */
const POLL_MS = 60_000;
const TONE: Record<RequestStatus, 'ok' | 'warn' | 'muted'> = { enrolled: 'ok', consented: 'muted', expired: 'warn', withdrawn: 'warn' };
const LABEL: Record<RequestStatus, string> = { enrolled: 'Face data kept', consented: 'Agreed, no selfie', expired: 'Expired', withdrawn: 'Withdrawn' };

function day(iso: string | null, timeZone: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

export function PrivacyPage() {
  const { projectId, project, role } = useHqProject();
  const timeZone = project.timezone;
  const staff = canActOnRequests(role.kind);

  const live = useLiveData(
    async () => {
      const [retention, requests] = await Promise.all([fetchRetention(projectId), staff ? fetchRequests(projectId) : Promise.resolve(null)]);
      return { retention, requests };
    },
    null,
    POLL_MS,
    [projectId, staff],
  );

  return (
    <div className="space-y-3">
      <h1 className="font-semibold">Privacy &amp; retention</h1>
      <ErrorLine message={live.error} />
      {live.data ? (
        <>
          <RetentionCard retention={live.data.retention} projectId={projectId} timeZone={timeZone} />
          {live.data.requests ? <Requests rows={live.data.requests} timeZone={timeZone} onChanged={live.refresh} /> : null}
        </>
      ) : live.error ? null : (
        <Loading what="privacy" />
      )}
    </div>
  );
}

function RetentionCard({ retention, projectId, timeZone }: { retention: Retention | null; projectId: string; timeZone: string }) {
  if (!retention) return <Section title="Retention"><p className="text-muted">No retention schedule is available for this project.</p></Section>;
  const today = todayIn(timeZone);
  const notices = retentionNotices(retention, today, timeZone);
  const rows: readonly { label: string; purgeAt: string | null; count: number }[] = [
    { label: 'Published pro photos', purgeAt: retention.proPublishedPurgeAt, count: retention.proPublishedPhotos },
    { label: 'Pro photos never published', purgeAt: retention.proUnpublishedPurgeAt, count: retention.proUnpublishedPhotos },
    { label: 'Guest camera shots', purgeAt: retention.guestPurgeAt, count: retention.guestCaptures },
    { label: 'Game proof images', purgeAt: retention.guestPurgeAt, count: retention.gameProofs },
  ];
  return (
    <Section
      title="Retention"
      actions={<Badge tone={retention.purgeEnabled ? 'ok' : 'muted'}>{retention.purgeEnabled ? 'Purge on' : 'Purge off'}</Badge>}
    >
      {notices.map((n) => (
        <p key={n.text} role={n.tone === 'warn' ? 'alert' : 'status'} className={`mb-2 ${n.tone === 'warn' ? 'text-warn-text' : 'text-muted'}`}>
          {n.text}
        </p>
      ))}
      <table className="w-full tabular-nums">
        <thead>
          <tr className="text-left text-muted">
            <th className="px-2 py-1 font-normal">Kept</th>
            <th className="px-2 py-1 text-right font-normal">Items</th>
            <th className="px-2 py-1 font-normal">Removed from</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className="border-t border-line">
              <td className="px-2 py-1">{r.label}</td>
              <td className="px-2 py-1 text-right">{r.count}</td>
              <td className="px-2 py-1">{day(r.purgeAt, timeZone)}</td>
            </tr>
          ))}
          <tr className="border-t border-line">
            <td className="px-2 py-1">Guest face data (all guests)</td>
            <td className="px-2 py-1 text-right text-muted">—</td>
            <td className="px-2 py-1">{day(retention.biometricWindowCloses, timeZone)}</td>
          </tr>
        </tbody>
      </table>
      <p className="mt-2 text-muted">
        Counted from {retention.anchor ? formatShortDate(retention.anchor) : 'no date set'}.{' '}
        <Link className="text-accent underline" to={paths.hqProject(projectId, 'memories')}>
          Export from Memories
        </Link>{' '}
        before anything is removed.
      </p>
    </Section>
  );
}

function Requests({ rows, timeZone, onChanged }: { rows: readonly BiometricRequest[]; timeZone: string; onChanged: () => void }) {
  const [filter, setFilter] = useState<RequestFilter>('all');
  const [target, setTarget] = useState<BiometricRequest | null>(null);
  const shown = useMemo(() => rows.filter((r) => matchesFilter(r, filter)), [rows, filter]);
  const now = Date.now();

  return (
    <Section
      title={`Face data requests (${shown.length})`}
      actions={
        <div role="group" aria-label="Filter" className="flex gap-1">
          {REQUEST_FILTERS.map((f) => (
            <button key={f.id} type="button" aria-pressed={filter === f.id} className={filter === f.id ? hqButtonPrimary : hqButtonQuiet} onClick={() => setFilter(f.id)}>
              {f.label}
            </button>
          ))}
        </div>
      }
    >
      {shown.length === 0 ? (
        <p className="text-muted">No guests match.</p>
      ) : (
        <table className="w-full tabular-nums">
          <thead>
            <tr className="text-left text-muted">
              <th className="px-2 py-1 font-normal">Guest</th>
              <th className="px-2 py-1 font-normal">Status</th>
              <th className="px-2 py-1 font-normal">Agreed</th>
              <th className="px-2 py-1 font-normal">Withdrawn</th>
              <th className="px-2 py-1 font-normal">Kept until</th>
              <th className="px-2 py-1 font-normal">Guardian</th>
              <th className="px-2 py-1" />
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const status = requestStatus(r, now);
              return (
                <tr key={r.guestId} className="h-7 border-t border-line">
                  <td className="px-2">
                    {r.fullName} {r.isMinor ? <Badge tone="accent">Minor</Badge> : null}
                  </td>
                  <td className="px-2">
                    <Badge tone={TONE[status]}>{LABEL[status]}</Badge>
                  </td>
                  <td className="px-2">{day(r.consentedAt, timeZone)}</td>
                  <td className="px-2">{day(r.withdrawnAt, timeZone)}</td>
                  <td className="px-2">{day(r.expiresAt, timeZone)}</td>
                  <td className="px-2">{r.guardianName ? `${r.guardianName} (${r.guardianRelation ?? '—'})` : '—'}</td>
                  <td className="px-2 text-right">
                    {status === 'enrolled' || status === 'consented' ? (
                      <button type="button" className={hqButtonQuiet} onClick={() => setTarget(r)}>
                        Withdraw &amp; delete
                      </button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {target ? (
        <WithdrawDialog
          row={target}
          onClose={() => setTarget(null)}
          onDone={() => {
            setTarget(null);
            onChanged();
          }}
        />
      ) : null}
    </Section>
  );
}

function WithdrawDialog({ row, onClose, onDone }: { row: BiometricRequest; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problem = reasonProblem(reason);

  async function confirm() {
    if (problem) return;
    setPending(true);
    setError(null);
    try {
      await staffWithdraw(row.guestId, reason);
      onDone();
    } catch (e) {
      setError(errorMessage(e));
      setPending(false);
    }
  }

  return (
    <div role="dialog" aria-modal="true" aria-label={`Withdraw ${row.fullName}`} className="mt-3 space-y-2 rounded-card border border-line bg-bg p-3">
      <p>
        Delete <strong>{row.fullName}</strong>’s face data now and end their consent. This can’t be undone; they can opt in again themselves.
      </p>
      <label className="block">
        <span className="text-muted">Why (kept in the audit log, {REASON_MAX} characters at most)</span>
        <input className={hqInput} value={reason} maxLength={REASON_MAX} onChange={(e) => setReason(e.target.value)} />
      </label>
      {reason && problem ? <p className="text-warn-text">{problem}</p> : null}
      <ErrorLine message={error} />
      <div className="flex gap-2">
        <button type="button" className={hqButtonPrimary} disabled={pending || problem !== null} onClick={() => void confirm()}>
          {pending ? 'Deleting…' : 'Withdraw & delete'}
        </button>
        <button type="button" className={hqButtonQuiet} disabled={pending} onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export default PrivacyPage;
