import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { Badge, ErrorLine, Loading, Section } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { canSeeCosts } from '@/features/quotes/lib/cost-visibility';
import { shareInbox } from '@/shared/share-inbox';
import { errorMessage, useAction, useAsync } from '@/lib/useAsync';
import { IntakeReview } from './IntakeReview';
import { intakeFromShared, screenFiles } from './lib/share-drain';
import { createIntake, listIntake, runExtraction, subscribeIntake, type IntakeRow, type IntakeSource, type IntakeStatus } from './queries';

const TONE: Record<IntakeStatus, 'muted' | 'ok' | 'warn' | 'danger' | 'accent'> = {
  pending: 'warn',
  extracting: 'accent',
  extracted: 'accent',
  approved: 'ok',
  rejected: 'muted',
  failed: 'danger',
};

function preview(row: IntakeRow): string {
  const firstLine = row.raw_text?.split('\n').find((l) => l.trim() !== '');
  if (firstLine) return firstLine.slice(0, 80);
  return `${row.attachment_paths.length} attachment${row.attachment_paths.length === 1 ? '' : 's'}`;
}

export function IntakePage() {
  const { orgId, projectId, role } = useHqProject();
  const internal = canSeeCosts(role);
  const [params, setParams] = useSearchParams();
  const list = useAsync(internal ? () => listIntake(orgId) : null, [orgId, internal]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const reload = list.reload;

  // Realtime status changes (extraction finishing, another device approving).
  useEffect(() => {
    if (!internal) return;
    return subscribeIntake(orgId, reload);
  }, [orgId, internal, reload]);

  // Create the row, then extract in the background; the row's status follows through Realtime.
  const ingest = useCallback(
    async (source: IntakeSource, text: string | null, files: File[]): Promise<IntakeRow> => {
      const created = await createIntake({ orgId, projectId, source, text, files });
      reload();
      void runExtraction(created.id).catch(() => undefined).finally(reload); // failure is recorded on the row
      return created;
    },
    [orgId, projectId, reload],
  );

  // Android share sheet → service worker → IndexedDB → here. Drain once per visit.
  const draining = useRef(false);
  const shared = params.get('shared');
  useEffect(() => {
    if (!internal || !shared || draining.current) return;
    draining.current = true;
    const done = () => setParams({}, { replace: true });
    if (shared === 'error') {
      setNotice('The shared content could not be received. Try sharing again, or paste it below.');
      done();
      return;
    }
    void (async () => {
      try {
        const payloads = await shareInbox.list();
        if (payloads.length === 0) setNotice('Nothing was waiting from the share sheet.');
        const problems: string[] = [];
        let last: IntakeRow | null = null;
        for (const payload of payloads) {
          const input = intakeFromShared(payload);
          problems.push(...input.rejected);
          if (input.rawText === null && input.files.length === 0) {
            await shareInbox.remove(payload.id); // nothing usable; don't keep it around
            continue;
          }
          last = await ingest('share_target', input.rawText, input.files);
          await shareInbox.remove(payload.id); // only after the row and files are safely stored
        }
        if (last) setSelectedId(last.id);
        if (problems.length > 0) setNotice(`Skipped: ${problems.join('; ')}`);
      } catch (error) {
        setNotice(`Couldn't import the shared content: ${errorMessage(error)}`);
      } finally {
        done();
      }
    })();
  }, [internal, shared, ingest, setParams]);

  const rows = list.data ?? [];
  const selected = rows.find((r) => r.id === selectedId) ?? null;

  // j / k move through the queue, like the rest of the cockpit.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      if (event.key !== 'j' && event.key !== 'k') return;
      const index = rows.findIndex((r) => r.id === selectedId);
      const next = rows[event.key === 'j' ? Math.min(index + 1, rows.length - 1) : Math.max(index - 1, 0)];
      if (next) setSelectedId(next.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rows, selectedId]);

  if (!internal) {
    return (
      <div className="max-w-xl space-y-1">
        <h1 className="font-display text-base font-semibold">WhatsApp intake</h1>
        <p className="text-muted">Vendor quotes are reviewed by the planning team. This page is internal only.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <header>
        <h1 className="font-display text-base font-semibold">WhatsApp intake</h1>
        <p className="text-muted">Share or paste a vendor message, check the extracted fields against the original, then approve.</p>
      </header>
      {notice ? (
        <p role="status" className="rounded-card border border-line bg-panel px-3 py-1.5 text-warn-text">
          {notice}
        </p>
      ) : null}
      <AddIntake onAdd={async (text, files) => setSelectedId((await ingest(files.length > 0 ? 'upload' : 'paste', text, files)).id)} />
      <div className="grid gap-3 xl:grid-cols-[18rem_1fr]">
        <Section title={`Queue (${rows.length})`}>
          <ErrorLine message={list.error} />
          {list.loading && !list.data ? <Loading what="queue" /> : null}
          {list.data && rows.length === 0 ? <p className="text-muted">Nothing yet. Share a WhatsApp message to Wedding HQ, or paste one above.</p> : null}
          <ul className="-mx-3 divide-y divide-line">
            {rows.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  aria-current={row.id === selectedId}
                  onClick={() => setSelectedId(row.id)}
                  className={`flex w-full items-center justify-between gap-2 px-3 py-1 text-left hover:bg-bg ${row.id === selectedId ? 'bg-bg' : ''}`}
                >
                  <span className="min-w-0 truncate">{preview(row)}</span>
                  <Badge tone={TONE[row.status]}>{row.status}</Badge>
                </button>
              </li>
            ))}
          </ul>
        </Section>
        <div>
          {selected ? (
            <IntakeReview row={selected} orgId={orgId} projectId={projectId} onChanged={reload} />
          ) : (
            <p className="text-muted">Select an item to review it. Press j / k to move through the queue.</p>
          )}
        </div>
      </div>
    </div>
  );
}

function AddIntake({ onAdd }: { onAdd: (text: string | null, files: File[]) => Promise<void> }) {
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [skipped, setSkipped] = useState<string[]>([]);
  const action = useAction();
  const fileInput = useRef<HTMLInputElement>(null);

  const onFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const { accepted, rejected } = screenFiles([...(event.target.files ?? [])]);
    setFiles(accepted);
    setSkipped(rejected);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const done = await action.run(async () => {
      await onAdd(text.trim() === '' ? null : text, files);
      return true;
    });
    if (done) {
      setText('');
      setFiles([]);
      setSkipped([]);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  return (
    <Section title="Add a message">
      <form onSubmit={(e) => void submit(e)} className="space-y-2">
        <textarea
          aria-label="Pasted WhatsApp message"
          rows={3}
          className={hqInput}
          placeholder="Paste the forwarded chat here…"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInput}
            type="file"
            multiple
            accept="image/*,application/pdf,text/plain"
            aria-label="Screenshots or PDFs"
            className="text-muted"
            onChange={onFiles}
          />
          <button type="submit" className={hqButtonPrimary} disabled={action.pending || (text.trim() === '' && files.length === 0)}>
            {action.pending ? 'Adding…' : 'Add to queue'}
          </button>
          {text !== '' || files.length > 0 ? (
            <button type="button" className={hqButtonQuiet} onClick={() => { setText(''); setFiles([]); if (fileInput.current) fileInput.current.value = ''; }}>
              Clear
            </button>
          ) : null}
        </div>
        {skipped.length > 0 ? <p className="text-warn-text">Skipped: {skipped.join('; ')}</p> : null}
        <ErrorLine message={action.error} />
      </form>
    </Section>
  );
}

export default IntakePage;
