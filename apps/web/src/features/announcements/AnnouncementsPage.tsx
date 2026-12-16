import { useState, type FormEvent } from 'react';
import { Badge, ErrorLine, Field, Loading, Section } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { listEvents, type EventRow } from '@/features/hq-events/queries';
import { MessageActions } from '@/features/hq-guests/MessageActions';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { errorMessage, useAction, useAsync } from '@/lib/useAsync';
import { broadcastMessage } from '@/lib/whatsapp';
import { formFor, KIND_LABELS, pushByDefault, statusOf, toRow, type AnnouncementKind } from './lib/announcements';
import { deleteAnnouncement, listAnnouncements, saveAnnouncement, sendPush, setPublished, type AnnouncementRow } from './queries';

const KINDS: readonly AnnouncementKind[] = ['info', 'delay', 'meal', 'transport', 'urgent'];
const TONES = { draft: 'muted', live: 'ok', expired: 'warn' } as const;

export function AnnouncementsPage() {
  const { projectId, role } = useHqProject();
  const list = useAsync(() => listAnnouncements(projectId), [projectId]);
  const events = useAsync(() => listEvents(projectId), [projectId]);
  const [editing, setEditing] = useState<AnnouncementRow | 'new' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  return (
    <div className="space-y-3">
      <header className="flex items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-base font-semibold">Announcements</h1>
          <p className="text-muted">Live updates on guests’ invitations: delays, meals, buses.</p>
        </div>
        {role.canEdit ? (
          <button type="button" className={hqButtonPrimary} onClick={() => setEditing('new')}>New announcement</button>
        ) : null}
      </header>

      <ErrorLine message={list.error ?? events.error} />
      <p aria-live="polite" className="text-muted">{notice}</p>

      {editing && events.data ? (
        <AnnouncementEditor
          key={editing === 'new' ? 'new' : editing.id}
          row={editing === 'new' ? null : editing}
          events={events.data}
          onDone={(message) => {
            setEditing(null);
            setNotice(message);
            list.reload();
          }}
          onCancel={() => {
            setEditing(null);
            // A draft may have been saved before a failed publish.
            list.reload();
          }}
        />
      ) : null}

      <Section title="All announcements">
        {!list.data ? (
          list.loading ? <Loading what="announcements" /> : null
        ) : list.data.length === 0 ? (
          <p className="text-muted">Nothing yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {list.data.map((row) => (
              <AnnouncementItem
                key={row.id}
                row={row}
                eventName={events.data?.find((e) => e.id === row.event_id)?.name ?? null}
                onEdit={() => setEditing(row)}
                onChanged={(message) => {
                  setNotice(message);
                  list.reload();
                }}
              />
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

function AnnouncementItem({ row, eventName, onEdit, onChanged }: {
  row: AnnouncementRow;
  eventName: string | null;
  onEdit: () => void;
  onChanged: (message: string) => void;
}) {
  const { role } = useHqProject();
  const { run, pending, error } = useAction();
  const status = statusOf(row, Date.now());

  return (
    <li className="py-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={TONES[status]}>{status}</Badge>
        <Badge tone={row.kind === 'urgent' ? 'danger' : 'muted'}>{KIND_LABELS[row.kind]}</Badge>
        <span className="min-w-0 flex-1 truncate">{row.title}</span>
        <span className="text-muted">{row.event_id ? (eventName ?? 'One event') : 'All guests'}</span>
        <MessageActions phone={null} message={broadcastMessage({ title: row.title, body: row.body, eventName })} label="for broadcast" />
        {role.canEdit ? (
          <>
            <button type="button" className={hqButtonQuiet} disabled={pending} onClick={onEdit}>Edit</button>
            {status === 'live' ? (
              <button
                type="button"
                className={hqButtonQuiet}
                disabled={pending}
                onClick={() => {
                  if (!window.confirm(`Send a push notification for “${row.title}”? It can only be sent once.`)) return;
                  void run(async () => onChanged(await sendPush(row.id)));
                }}
              >
                Send push
              </button>
            ) : null}
            <button
              type="button"
              className={hqButtonQuiet}
              disabled={pending}
              onClick={() =>
                void run(async () => {
                  await setPublished(row.id, !row.published_at);
                  onChanged(row.published_at ? 'Unpublished.' : 'Published.');
                })
              }
            >
              {row.published_at ? 'Unpublish' : 'Publish'}
            </button>
            <button
              type="button"
              className="text-danger hover:underline"
              disabled={pending}
              onClick={() => {
                if (!window.confirm(`Delete “${row.title}”?`)) return;
                void run(async () => {
                  await deleteAnnouncement(row.id);
                  onChanged('Deleted.');
                });
              }}
            >
              Delete
            </button>
          </>
        ) : null}
      </div>
      <ErrorLine message={error} />
    </li>
  );
}

function AnnouncementEditor({ row, events, onDone, onCancel }: {
  row: AnnouncementRow | null;
  events: EventRow[];
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const { projectId, project } = useHqProject();
  const [form, setForm] = useState(() => formFor(row, project.timezone));
  const [push, setPush] = useState(() => pushByDefault(row?.kind ?? 'info'));
  /** Set once the row exists, so retrying after a failed publish doesn't create a second draft. */
  const [savedId, setSavedId] = useState(row?.id ?? null);
  const { run, pending, error } = useAction();
  const alreadyPublished = Boolean(row?.published_at);

  async function save(publish: boolean) {
    const message = await run(async () => {
      const id = await saveAnnouncement(savedId, toRow(form, projectId, project.timezone));
      setSavedId(id);
      if (!publish) return alreadyPublished ? 'Saved.' : 'Draft saved.';
      await setPublished(id, true);
      if (!push) return 'Published.';
      // The announcement is live at this point, so a push failure is reported, not thrown.
      return sendPush(id).then(
        (result) => `Published. ${result}`,
        (e: unknown) => `Published, but: ${errorMessage(e)}`,
      );
    });
    if (message) onDone(message);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void save(!alreadyPublished);
  }

  return (
    <form onSubmit={onSubmit} className="space-y-2 rounded-card border border-line bg-panel p-3">
      <div className="grid gap-2 sm:grid-cols-3">
        <Field label="Kind">
          <select
            className={hqInput}
            value={form.kind}
            onChange={(e) => {
              const kind = KINDS.find((k) => k === e.target.value) ?? 'info';
              setForm({ ...form, kind });
              setPush(pushByDefault(kind));
            }}
          >
            {KINDS.map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
          </select>
        </Field>
        <Field label="Who sees it">
          <select className={hqInput} value={form.eventId} onChange={(e) => setForm({ ...form, eventId: e.target.value })}>
            <option value="">All guests</option>
            {events.map((e) => <option key={e.id} value={e.id}>{e.is_public ? e.name : `${e.name} (invited only)`}</option>)}
          </select>
        </Field>
        <Field label={`Hide after (optional, ${project.timezone})`}>
          <input type="datetime-local" className={hqInput} value={form.expiresAt} onChange={(e) => setForm({ ...form, expiresAt: e.target.value })} />
        </Field>
      </div>
      <Field label="Title"><input className={hqInput} value={form.title} maxLength={120} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
      <Field label="Message (optional)"><textarea className={hqInput} rows={3} value={form.body} maxLength={1000} onChange={(e) => setForm({ ...form, body: e.target.value })} /></Field>
      {!alreadyPublished ? (
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={push} onChange={(e) => setPush(e.target.checked)} />
          <span>Also send a push notification when publishing</span>
        </label>
      ) : null}
      <ErrorLine message={error} />
      <div className="flex items-center gap-2">
        <button type="submit" className={hqButtonPrimary} disabled={pending}>{alreadyPublished ? 'Save changes' : 'Publish'}</button>
        {!alreadyPublished ? (
          <button type="button" className={hqButtonQuiet} disabled={pending} onClick={() => void save(false)}>Save draft</button>
        ) : null}
        <button type="button" className={hqButtonQuiet} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

export default AnnouncementsPage;
