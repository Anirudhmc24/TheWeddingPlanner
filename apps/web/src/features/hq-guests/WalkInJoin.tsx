import { QRCodeSVG } from 'qrcode.react';
import { useState } from 'react';
import { ErrorLine, Loading, Section } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { useAction, useAsync } from '@/lib/useAsync';
import { DEFAULT_CAP, joinUrl, parseCap, walkInSummary } from './lib/join-link';
import { fetchJoinSettings, setWalkInJoin } from './queries';

/**
 * Walk-in joining: one venue code per project. The code is shown once, when it is created or
 * replaced; only its hash is stored. Replacing it stops the old QR but never signs anyone out.
 */
export function WalkInJoin({ projectId, editable, walkInCount }: { projectId: string; editable: boolean; walkInCount: number }) {
  const settings = useAsync(() => fetchJoinSettings(projectId), [projectId]);
  const { run, pending, error } = useAction();
  const [capText, setCapText] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  if (settings.loading && !settings.data) return <Loading what="walk-in joining" />;
  const current = settings.data;
  const enabled = current?.enabled ?? false;
  const savedCap = current?.max_walk_ins ?? DEFAULT_CAP;
  const cap = parseCap(capText ?? String(savedCap));

  async function apply(next: { enabled: boolean; rotate: boolean }) {
    if (cap === null) return;
    const code = await run(() => setWalkInJoin(projectId, { enabled: next.enabled, cap, rotate: next.rotate }));
    if (code === undefined) return;
    setCapText(null);
    setCopied(false);
    if (code) setLink(joinUrl(window.location.origin, code));
    settings.reload();
  }

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <Section title="Walk-in joining">
      <div className="space-y-2 p-3">
        <p className="text-muted">
          Guests who aren’t on the list can scan one QR code at the venue, enter a first name and a last initial, and play Games, use the
          Camera and leave Wishes. They can’t RSVP, send gifts or see photos. Make someone a full guest from the list below.
        </p>
        <ErrorLine message={error ?? settings.error} />
        <p aria-label="Walk-in status">{walkInSummary(walkInCount, savedCap, enabled)}</p>

        {editable ? (
          <div className="flex flex-wrap items-end gap-2">
            <label className="block">
              <span className="text-muted">Limit</span>
              <input
                className={`${hqInput} w-20`}
                inputMode="numeric"
                aria-label="Walk-in limit"
                value={capText ?? String(savedCap)}
                disabled={pending}
                onChange={(event) => setCapText(event.target.value)}
              />
            </label>
            {current ? (
              <>
                <button type="button" className={enabled ? hqButtonQuiet : hqButtonPrimary} disabled={pending || cap === null} onClick={() => void apply({ enabled: !enabled, rotate: false })}>
                  {enabled ? 'Turn joining off' : 'Turn joining on'}
                </button>
                {capText !== null && cap !== savedCap ? (
                  <button type="button" className={hqButtonQuiet} disabled={pending || cap === null} onClick={() => void apply({ enabled, rotate: false })}>Save limit</button>
                ) : null}
                <button type="button" className={hqButtonQuiet} disabled={pending || cap === null} onClick={() => void apply({ enabled: true, rotate: true })}>
                  New join link
                </button>
              </>
            ) : (
              <button type="button" className={hqButtonPrimary} disabled={pending || cap === null} onClick={() => void apply({ enabled: true, rotate: false })}>
                Create join link
              </button>
            )}
            {cap === null ? <span role="alert" className="text-danger">Enter a whole number from 0 to 500.</span> : null}
          </div>
        ) : null}

        {link ? (
          <div className="flex flex-wrap items-start gap-4 rounded-card border border-line p-3">
            {/* Dark modules on a light ground from the theme's own tokens, so it scans and prints. */}
            <QRCodeSVG value={link} size={168} marginSize={4} level="M" bgColor="var(--wh-panel)" fgColor="var(--wh-fg)" title="Walk-in join QR code" />
            <div className="min-w-0 flex-1 space-y-2">
              <p className="font-semibold">Save this now. It can’t be shown again.</p>
              <p className="text-muted">Print or display the QR code at the venue. “New join link” replaces it and stops the old one; guests who already joined keep playing.</p>
              <p className="[overflow-wrap:anywhere] font-mono text-xs" aria-label="Join link">{link}</p>
              <div className="flex gap-1">
                <button type="button" className={hqButtonQuiet} onClick={() => void copy()}>{copied ? 'Copied' : 'Copy link'}</button>
                <button type="button" className={hqButtonQuiet} onClick={() => setLink(null)}>Done</button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </Section>
  );
}
