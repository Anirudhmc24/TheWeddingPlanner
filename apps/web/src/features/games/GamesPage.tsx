import { useState, type FormEvent } from 'react';
import { Badge, ErrorLine, Field, Loading, Section } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { listEvents, type EventRow } from '@/features/hq-events/queries';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { useAction, useAsync } from '@/lib/useAsync';
import { fetchSideStandings } from './battle-rpc';
import { GameDetail } from './GameDetail';
import { parseSideScope, SIDE_LABEL, type SideScope } from './lib/battle';
import { TeamBattle } from './TeamBattle';
import {
  BINGO_SIZES,
  BUILDABLE_KINDS,
  KIND_LABELS,
  STATUS_LABELS,
  bingoSize,
  isProofKind,
  lineBonus,
  mergeConfig,
  validateGameForm,
  type GameKind,
} from './lib/games';
import { fetchWaitingCounts } from './proof-queries';
import { listGames, saveGame, type GameRow } from './queries';

const STATUS_TONES = { draft: 'muted', live: 'ok', paused: 'warn', ended: 'muted' } as const;

export function GamesPage() {
  const { projectId, role } = useHqProject();
  const games = useAsync(() => listGames(projectId), [projectId]);
  const events = useAsync(() => listEvents(projectId), [projectId]);
  // Waiting-proof badges are a convenience: a failed count must not hide the games list.
  const waiting = useAsync(() => fetchWaitingCounts(projectId), [projectId]);
  // Also a convenience: it only decides whether to warn about side rounds while the battle is off.
  const battle = useAsync(() => fetchSideStandings('hq', projectId), [projectId]);
  const battleOff = battle.data ? !battle.data.on : false;
  const [editing, setEditing] = useState<GameRow | 'new' | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = games.data?.find((g) => g.id === selectedId) ?? null;

  return (
    <div className="space-y-3">
      <header className="flex items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-base font-semibold">Games</h1>
          <p className="text-muted">Trivia and live polls for guests’ phones and the wall (one question open at a time), plus photo scavenger hunts and bingo that you review.</p>
        </div>
        {role.canEdit ? (
          <button type="button" className={hqButtonPrimary} onClick={() => setEditing('new')}>New game</button>
        ) : null}
      </header>

      <ErrorLine message={games.error ?? events.error} />

      <TeamBattle onChanged={battle.reload} />

      {editing && events.data ? (
        <GameEditor
          key={editing === 'new' ? 'new' : editing.id}
          row={editing === 'new' ? null : editing}
          events={events.data}
          battleOff={battleOff}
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
                {game.side_scope !== 'both' ? <Badge tone="accent">{SIDE_LABEL[game.side_scope]} only</Badge> : null}
                {game.side_scope !== 'both' && battleOff && game.status !== 'ended' ? <Badge tone="warn">Battle is off</Badge> : null}
                {game.show_on_wall ? <Badge tone="accent">On the wall</Badge> : null}
                {(waiting.data?.get(game.id) ?? 0) > 0 ? <Badge tone="warn">{waiting.data?.get(game.id)} to review</Badge> : null}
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

function GameEditor({ row, events, battleOff, onDone, onCancel }: {
  row: GameRow | null;
  events: EventRow[];
  battleOff: boolean;
  onDone: (id: string) => void;
  onCancel: () => void;
}) {
  const { projectId } = useHqProject();
  const [title, setTitle] = useState(row?.title ?? '');
  const [kind, setKind] = useState<GameKind>(row?.kind ?? 'trivia');
  const [eventId, setEventId] = useState(row?.event_id ?? '');
  const [size, setSize] = useState(String(bingoSize(row?.config)));
  const [bonus, setBonus] = useState(String(lineBonus(row?.config)));
  const [problem, setProblem] = useState<string | null>(null);
  const [showOnWall, setShowOnWall] = useState(row?.show_on_wall ?? true);
  const [sideScope, setSideScope] = useState<SideScope>(parseSideScope(row?.side_scope));
  const { run, pending, error } = useAction();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const check = validateGameForm({ title, kind, eventId, size, bonus });
    if (!check.ok) {
      setProblem(check.error);
      return;
    }
    setProblem(null);
    // An edit keeps the stored config except for what this form owns.
    const config = mergeConfig(row?.config, check.value.config);
    const id = await run(() => saveGame(row?.id ?? null, projectId, { title: check.value.title, kind, eventId: check.value.eventId, showOnWall, sideScope, config }));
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
            onChange={(e) => setKind(BUILDABLE_KINDS.find((k) => k === e.target.value) ?? 'trivia')}
          >
            {BUILDABLE_KINDS.map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
          </select>
        </Field>
        <Field label={isProofKind(kind) ? 'Celebration' : 'Who can play'}>
          <select className={hqInput} value={eventId} onChange={(e) => setEventId(e.target.value)}>
            <option value="">{isProofKind(kind) ? 'Choose a celebration…' : 'All guests'}</option>
            {events.map((e) => <option key={e.id} value={e.id}>{e.is_public ? e.name : `${e.name} (invited only)`}</option>)}
          </select>
        </Field>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <Field label="Which side plays">
          <select className={hqInput} value={sideScope} onChange={(e) => setSideScope(parseSideScope(e.target.value))}>
            <option value="both">Everyone (head-to-head)</option>
            <option value="bride">{SIDE_LABEL.bride} only</option>
            <option value="groom">{SIDE_LABEL.groom} only</option>
          </select>
        </Field>
        <p className="self-end text-muted sm:col-span-2">
          A side round can be seen by every guest but only played by guests on that side, and its points go to that side’s total.
        </p>
      </div>
      {sideScope !== 'both' && battleOff ? (
        <p role="note" className="text-warn-text">
          The team battle is off. Guests can’t pick a side yet, so only guests already placed on the {SIDE_LABEL[sideScope]} (by their household or by you under Guests) can play this round, and nobody sees standings. Start the battle above when you’re ready.
        </p>
      ) : null}
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={showOnWall} onChange={(e) => setShowOnWall(e.target.checked)} />
        <span>Show on the TV wall (an invitation-only event’s game never appears on the wall)</span>
      </label>
      {kind === 'bingo' ? (
        <div className="grid gap-2 sm:grid-cols-3">
          <Field label="Card size">
            <select className={hqInput} value={size} onChange={(e) => setSize(e.target.value)}>
              {BINGO_SIZES.map((n) => <option key={n} value={n}>{n}×{n} ({n * n} squares)</option>)}
            </select>
          </Field>
          <Field label="Bonus points per line">
            <input className={hqInput} inputMode="numeric" value={bonus} onChange={(e) => setBonus(e.target.value)} />
          </Field>
          <p className="self-end text-muted">Each square is a photo prompt. Only squares you approve count towards a line.</p>
        </div>
      ) : null}
      {isProofKind(kind) ? (
        <p className="text-muted">
          Guests answer each prompt with a photo from their phone. Nothing is scored until you approve it, and a photo only reaches the wall if the guest shares it and you feature it.
        </p>
      ) : null}
      <ErrorLine message={problem ?? error} />
      <div className="flex items-center gap-2">
        <button type="submit" className={hqButtonPrimary} disabled={pending || !title.trim()}>{row ? 'Save changes' : 'Create draft'}</button>
        <button type="button" className={hqButtonQuiet} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

export default GamesPage;
