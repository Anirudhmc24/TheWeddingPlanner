import { useState } from 'react';
import { ErrorLine, Loading, Section } from '@/app/ui/layout';
import { hqButtonQuiet } from '@/app/ui/styles';
import { errorMessage, useAsync } from '@/lib/useAsync';
import { canRemove, roleWords } from './lib/roles';
import { listTeamMembers, removeTeamMember, type TeamMember } from './queries';

/** Who is on the team, with their email, and a way to remove them. Owner only. */
export function TeamMembers() {
  const team = useAsync(listTeamMembers, []);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function remove(member: TeamMember) {
    setBusy(true);
    setFailure(null);
    try {
      await removeTeamMember(member.userId);
      setDone(`${member.email} was removed. They lose access straight away.`);
      setConfirming(null);
      team.reload();
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section title="Team">
      <ErrorLine message={team.error ?? failure} />
      {done ? <p role="status" className="mb-2 text-ok">{done}</p> : null}
      {team.loading && !team.data ? <Loading what="the team" /> : null}
      {team.data ? (
        <ul className="divide-y divide-line">
          {team.data.map((member) => (
            <li key={`${member.scope}-${member.userId}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                <span className="block font-semibold">
                  {member.email}
                  {member.isYou ? <span className="ml-2 font-normal text-accent">You</span> : null}
                </span>
                <span className="block text-muted">{roleWords(member.role)}</span>
              </span>
              {canRemove(member) ? (
                confirming === member.userId ? (
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-danger">Remove {member.email}? They lose access straight away.</span>
                    <button type="button" className="rounded-control bg-danger px-3 py-1 font-medium text-accent-fg disabled:opacity-60" disabled={busy} onClick={() => void remove(member)}>
                      {busy ? 'Removing…' : 'Yes, remove'}
                    </button>
                    <button type="button" className={hqButtonQuiet} disabled={busy} onClick={() => setConfirming(null)}>Keep</button>
                  </span>
                ) : (
                  <button type="button" className={hqButtonQuiet} aria-label={`Remove ${member.email}`} onClick={() => { setConfirming(member.userId); setDone(null); }}>
                    Remove
                  </button>
                )
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="mt-2 text-muted">Owners can’t be removed here. Someone you remove can ask for access again.</p>
    </Section>
  );
}
