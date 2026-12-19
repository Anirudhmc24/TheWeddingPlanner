import { useState, type FormEvent } from 'react';
import { paths } from '@/app/paths';
import { Badge, ErrorLine, Loading, Section } from '@/app/ui/layout';
import { hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { useAction, useAsync } from '@/lib/useAsync';
import {
  issueDisplayKey,
  listDisplayKeys,
  listWallWishes,
  revokeDisplayKey,
  setWishStatus,
  type WishRow,
} from './display-queries';
import { useHqProject } from './HqProjectContext';

export function WallSettings() {
  const { role } = useHqProject();
  return (
    <>
      {role.kind === 'internal' ? <TvDisplays /> : null}
      <WishModeration />
    </>
  );
}

function TvDisplays() {
  const { projectId, project } = useHqProject();
  const keys = useAsync(() => listDisplayKeys(projectId), [projectId]);
  const [label, setLabel] = useState('');
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const { run, pending, error } = useAction();

  async function issue(event: FormEvent) {
    event.preventDefault();
    const name = label.trim();
    if (!name) return;
    const key = await run(() => issueDisplayKey(projectId, name));
    if (key === undefined) return;
    setLink(`${window.location.origin}${paths.tv(project.slug, key)}`);
    setCopied(null);
    setLabel('');
    keys.reload();
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied('Copied.');
    } catch {
      setCopied('Couldn’t copy. Select the link and copy it by hand.');
    }
  }

  return (
    <Section title="TV displays">
      {link ? (
        <div className="mb-3 space-y-2 rounded-card border border-warn p-2">
          <p className="text-warn-text">Open this link on the projector. It is shown once.</p>
          <code className="block break-all">{link}</code>
          <div className="flex items-center gap-2">
            <button type="button" className={hqButtonQuiet} onClick={() => void copy(link)}>Copy link</button>
            <button type="button" className={hqButtonQuiet} onClick={() => setLink(null)}>Done</button>
            <span aria-live="polite" className="text-muted">{copied}</span>
          </div>
        </div>
      ) : null}
      {!keys.data ? (
        keys.loading ? <Loading what="displays" /> : null
      ) : (
        <ul className="divide-y divide-line">
          {keys.data.map((key) => (
            <li key={key.id} className="flex h-7 items-center justify-between gap-2">
              <span>{key.label}</span>
              {key.revoked_at ? (
                <Badge>Revoked</Badge>
              ) : (
                <button
                  type="button"
                  className="text-danger hover:underline"
                  disabled={pending}
                  onClick={() =>
                    void run(async () => {
                      if (!window.confirm(`Revoke "${key.label}"? Any screen using this link stops showing the wall.`)) return;
                      await revokeDisplayKey(key.id);
                      keys.reload();
                    })
                  }
                >
                  Revoke
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={(e) => void issue(e)} className="mt-2 flex items-center gap-2">
        <input className={`${hqInput} w-64!`} aria-label="Display name" placeholder="Reception projector" value={label} onChange={(e) => setLabel(e.target.value)} />
        <button type="submit" className={hqButtonQuiet} disabled={pending || !label.trim() || link !== null}>Create display link</button>
      </form>
      <ErrorLine message={keys.error ?? error} />
    </Section>
  );
}

const WISH_STATUS: Record<WishRow['wall_status'], { label: string; tone: 'muted' | 'ok' | 'warn' }> = {
  none: { label: 'Not on wall', tone: 'muted' },
  pending: { label: 'Waiting', tone: 'warn' },
  approved: { label: 'On the wall', tone: 'ok' },
  hidden: { label: 'Hidden', tone: 'muted' },
};

function WishModeration() {
  const { projectId, role } = useHqProject();
  const wishes = useAsync(() => listWallWishes(projectId), [projectId]);
  const { run, pending, error } = useAction();

  const set = (id: string, status: 'approved' | 'hidden') =>
    void run(async () => {
      await setWishStatus(id, status);
      wishes.reload();
    });

  return (
    <Section title="Wishes for the live wall">
      {!wishes.data ? (
        wishes.loading ? <Loading what="wishes" /> : null
      ) : wishes.data.length === 0 ? (
        <p className="text-muted">No guest has asked for a wish to be shown on the wall yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {wishes.data.map((wish) => (
            <li key={wish.id} className="flex items-start gap-3 py-1.5">
              <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">{wish.body}</p>
              <Badge tone={WISH_STATUS[wish.wall_status].tone}>{WISH_STATUS[wish.wall_status].label}</Badge>
              {role.canEdit ? (
                <>
                  <button type="button" className={hqButtonQuiet} disabled={pending || wish.wall_status === 'approved'} onClick={() => set(wish.id, 'approved')}>Approve</button>
                  <button type="button" className={hqButtonQuiet} disabled={pending || wish.wall_status === 'hidden'} onClick={() => set(wish.id, 'hidden')}>Hide</button>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <ErrorLine message={wishes.error ?? error} />
    </Section>
  );
}
