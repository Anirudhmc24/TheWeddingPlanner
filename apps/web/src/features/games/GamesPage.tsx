import { useState, type FormEvent } from 'react';
import { Badge, ErrorLine, Field, Loading, Section } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { listEvents, type EventRow } from '@/features/hq-events/queries';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { useAction, useAsync } from '@/lib/useAsync';
import { GameDetail } from './GameDetail';
import { KIND_LABELS, PLAYABLE_KINDS, STATUS_LABELS, isPlayableKind, type PlayableKind } from './lib/games';
import { listGames, saveGame, type GameRow } from './queries';

const STATUS_TONES = { draft: 'muted', live: 'ok', paused: 'warn', ended: 'muted' } as const;

export function GamesPage() {
  const { projectId, role } = useHqProject();
  const games = useAsync(() => listGames(projectId), [projectId]);
  const events = useAsync(() => listEvents(projectId), [projectId]);
  const [editing, setEditing] = useState<GameRow | 'new' | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = games.data?.find((g) => g.id === selectedId) ?? null;

  return (
    <div className="space-y-3">
      <header className="flex items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-base font-semibold">Games</h1>
          <p className="text-muted">Trivia and live polls for guests’ phones and the wall. Only one question is open at a time.</p>
        </div>
        {role.canEdit ? (
          <button type="button" className={hqButtonPrimary} onClick={() => setEditing('new')}>New game</button>
        ) : null}
      </header>

      <ErrorLine message={games.error ?? events.error} />

      {editing && events.data ? (
        <GameEditor
          key={editing === 'new' ? 'new' : editing.id}
          row={editing === 'new' ? null : editing}
          events={events.data}
          onDone={(id) => {
            setEditing(null);
            setSelectedId(id);
            games.reload();
          }}
          onCancel={() => setEditing(null)}
        />
      ) : null}

      <Section title="All games">
        {!games.data ? (
          games.loading ? <Loading what="games" /> : null
        ) : games.data.length === 0 ? (
          <p className="text-muted">No games yet. Draft one, add questions, then take it live.</p>
        ) : (
          <ul className="divide-y divide-line">
            {games.data.map((game) => (
              <li key={game.id} className="flex flex-wrap items-center gap-2 py-1.5">
                <Badge tone={STATUS_TONES[game.status]}>{STATUS_LABELS[game.status]}</Badge>
                <Badge>{KIND_LABELS[game.kind]}</Badge>
                <span className="min-w-0 flex-1 truncate">{game.title}</span>
                <span className="text-muted">{game.event_id ? (events.data?.find((e) => e.id === game.event_id)?.name ?? 'One event') : 'All guests'}</span>
                {game.show_on_wall ? <Badge tone="accent">On the wall</Badge> : null}
                <button type="button" className={hqButtonQuiet} onClick={() => setSelectedId(selectedId === game.id ? null : game.id)}>
                  {selectedId === game.id ? 'Close' : 'Manage'}
                </button>
                {role.canEdit ? <button type="button" className={hqButtonQuiet} onClick={() => setEditing(game)}>Edit</button> : null}
              </li>
            ))}
          </ul>
        )}
      </Section>

      {selected ? (
        <GameDetail
          key={selected.id}
          game={selected}
          onGameChanged={games.reload}
          onDeleted={() => {
            setSelectedId(null);
            games.reload();
          }}
        />
      ) : null}
    </div>
  );
}

function GameEditor({ row, events, onDone, onCancel }: {
  row: GameRow | null;
  events: EventRow[];
  onDone: (id: string) => void;
  onCancel: () => void;
}) {
  const { projectId } = useHqProject();
  const [title, setTitle] = useState(row?.title ?? '');
  const [kind, setKind] = useState<PlayableKind>(row && isPlayableKind(row.kind) ? row.kind : 'trivia');
  const [eventId, setEventId] = useState(row?.event_id ?? '');
  const [showOnWall, setShowOnWall] = useState(row?.show_on_wall ?? true);
  const { run, pending, error } = useAction();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim()) return;
    const id = await run(() => saveGame(row?.id ?? null, projectId, { title: title.trim(), kind, eventId: eventId || null, showOnWall }));
    if (id) onDone(id);
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="space-y-2 rounded-card border border-line bg-panel p-3">
      <div className="grid gap-2 sm:grid-cols-3">
        <Field label="Title">
          <input className={hqInput} value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="Kind">
          <select
            className={hqInput}
            value={kind}
            disabled={row !== null}
            onChange={(e) => setKind(PLAYABLE_KINDS.find((k) => k === e.target.value) ?? 'trivia')}
          >
            {PLAYABLE_KINDS.map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
          </select>
        </Field>
        <Field label="Who can play">
          <select className={hqInput} value={eventId} onChange={(e) => setEventId(e.target.value)}>
            <option value="">All guests</option>
            {events.map((e) => <option key={e.id} value={e.id}>{e.is_public ? e.name : `${e.name} (invited only)`}</option>)}
          </select>
        </Field>
      </div>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={showOnWall} onChange={(e) => setShowOnWall(e.target.checked)} />
        <span>Show on the TV wall (an invitation-only event’s game never appears on the wall)</span>
      </label>
      <p className="text-muted">Scavenger hunt and bingo come later, once guests can upload photos.</p>
      <ErrorLine message={error} />
      <div className="flex items-center gap-2">
        <button type="submit" className={hqButtonPrimary} disabled={pending || !title.trim()}>{row ? 'Save changes' : 'Create draft'}</button>
        <button type="button" className={hqButtonQuiet} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

export default GamesPage;
