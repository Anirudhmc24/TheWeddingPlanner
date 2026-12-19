import { useState, type FormEvent } from 'react';
import { Badge, ErrorLine, Field, Loading, Section } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { useAction } from '@/lib/useAsync';
import { bingoBoardProblem, bingoSize, lineBonus, STATUS_LABELS, nextStatuses, questionState, validateProofPrompt, type GameStatus } from './lib/games';
import { fetchReviewRows, openAllPrompts, signProofs, subscribeToProofs } from './proof-queries';
import { ProofReview } from './ProofReview';
import { closeQuestion, deleteGame, deleteQuestion, listQuestions, openQuestion, saveQuestion, setGameStatus, type GameRow, type QuestionRow } from './queries';
import { subscribeToGames } from './rpc';
import { useLiveData } from './useLiveData';

const STATE_TONES = { unopened: 'muted', open: 'ok', closed: 'warn' } as const;
const STATUS_ACTION_LABELS: Record<GameStatus, string> = { draft: 'Back to draft', live: 'Go live', paused: 'Pause', ended: 'End game' };
const POLL_MS = 10_000;

/** A scavenger hunt or a photo-bingo game: its prompts, and the queue of photos guests have sent. */
export function ProofGameDetail({ game, onGameChanged, onDeleted }: { game: GameRow; onGameChanged: () => void; onDeleted: () => void }) {
  const { projectId, project, role } = useHqProject();
  const bingo = game.kind === 'bingo';
  const size = bingoSize(game.config);
  const [editing, setEditing] = useState<QuestionRow | 'new' | null>(null);
  const status = useAction();
  const opening = useAction();

  const live = useLiveData(
    async () => {
      const [questions, rows] = await Promise.all([listQuestions(game.id), fetchReviewRows(game.id)]);
      const urls = await signProofs(rows.map((r) => r.path));
      return { questions, rows, urls };
    },
    (onChange) => {
      const stopProofs = subscribeToProofs(projectId, onChange);
      const stopGames = subscribeToGames('hq', projectId, onChange);
      return () => {
        stopProofs();
        stopGames();
      };
    },
    POLL_MS,
    [game.id, game.status, projectId],
  );

  const data = live.data;
  const now = Date.now();
  const unopened = data?.questions.filter((q) => questionState(q, now) === 'unopened').length ?? 0;
  const boardProblem = bingo && data ? bingoBoardProblem(data.questions.length, size) : null;
  const canControl = role.canEdit && game.status === 'live';
  const photoCounts = new Map<string, number>();
  for (const row of data?.rows ?? []) photoCounts.set(row.questionId, (photoCounts.get(row.questionId) ?? 0) + 1);

  return (
    <Section
      title={game.title}
      actions={
        role.canEdit ? (
          <div className="flex items-center gap-2">
            {nextStatuses(game.status).map((next) => (
              <button
                key={next}
                type="button"
                className={hqButtonQuiet}
                disabled={status.pending}
                onClick={() =>
                  void status.run(async () => {
                    await setGameStatus(game.id, next);
                    onGameChanged();
                  })
                }
              >
                {STATUS_ACTION_LABELS[next]}
              </button>
            ))}
            <button
              type="button"
              className="text-danger hover:underline"
              disabled={status.pending}
              onClick={() => {
                if (!window.confirm(`Delete “${game.title}” with all its prompts and every guest photo for it?`)) return;
                void status.run(async () => {
                  await deleteGame(game.id);
                  onDeleted();
                });
              }}
            >
              Delete
            </button>
          </div>
        ) : null
      }
    >
      <div className="space-y-3">
        <p className="text-muted">
          Status: <span className="text-fg">{STATUS_LABELS[game.status]}</span>.{' '}
          {game.status === 'draft' ? 'Guests can’t see a draft.' : null}
          {game.status === 'live' ? 'Prompts reach guests’ phones once opened. Guests send a photo; nothing scores until you approve it.' : null}
          {game.status === 'paused' ? 'New photos are paused; guests keep what they have sent.' : null}
          {game.status === 'ended' ? 'The game is over. You can still review photos that arrived.' : null}
          {bingo ? ` ${size}×${size} card${lineBonus(game.config) > 0 ? `, ${lineBonus(game.config)} bonus points per line` : ''}.` : null}
        </p>
        <ErrorLine message={status.error ?? opening.error ?? live.error} />

        {!data ? (
          <Loading what="prompts" />
        ) : data.questions.length === 0 ? (
          <p className="text-muted">No {bingo ? 'squares' : 'prompts'} yet.</p>
        ) : (
          <ol className="divide-y divide-line border-y border-line">
            {data.questions.map((q, index) => (
              <PromptItem
                key={q.id}
                index={index}
                question={q}
                bingo={bingo}
                inCard={!bingo || index < size * size}
                state={questionState(q, now)}
                photos={photoCounts.get(q.id) ?? 0}
                canControl={canControl}
                onEdit={() => setEditing(q)}
                onChanged={live.refresh}
              />
            ))}
          </ol>
        )}
        {boardProblem ? <p className={data && data.questions.length < size * size ? 'text-warn-text' : 'text-muted'}>{boardProblem}</p> : null}

        <div className="flex flex-wrap items-center gap-2">
          {role.canEdit && !editing ? (
            <button type="button" className={hqButtonQuiet} onClick={() => setEditing('new')}>{bingo ? 'Add square' : 'Add prompt'}</button>
          ) : null}
          {canControl && unopened > 0 ? (
            <button
              type="button"
              className={hqButtonPrimary}
              disabled={opening.pending || (bingo && data !== null && data.questions.length < size * size)}
              onClick={() =>
                void opening.run(async () => {
                  await openAllPrompts(game.id);
                  live.refresh();
                })
              }
            >
              {bingo ? 'Open the card' : `Open all ${unopened} prompts`}
            </button>
          ) : null}
          {game.status !== 'live' && role.canEdit && unopened > 0 ? <span className="text-muted">Go live to open prompts.</span> : null}
        </div>

        {editing && data ? (
          <PromptEditor
            key={editing === 'new' ? 'new' : editing.id}
            game={game}
            row={editing === 'new' ? null : editing}
            nextSort={data.questions.reduce((max, q) => Math.max(max, q.sort), 0) + 1}
            photos={editing === 'new' ? 0 : (photoCounts.get(editing.id) ?? 0)}
            onDone={() => {
              setEditing(null);
              live.refresh();
            }}
            onCancel={() => setEditing(null)}
          />
        ) : null}

        <div className="border-t border-line pt-3">
          <h3 className="mb-1 font-semibold">Photos from guests</h3>
          {data ? (
            <ProofReview rows={data.rows} urls={data.urls} canEdit={role.canEdit} timezone={project.timezone} onChanged={live.refresh} />
          ) : (
            <Loading what="photos" />
          )}
        </div>
      </div>
    </Section>
  );
}

function PromptItem({ index, question, bingo, inCard, state, photos, canControl, onEdit, onChanged }: {
  index: number;
  question: QuestionRow;
  bingo: boolean;
  inCard: boolean;
  state: 'unopened' | 'open' | 'closed';
  photos: number;
  canControl: boolean;
  onEdit: () => void;
  onChanged: () => void;
}) {
  const { role } = useHqProject();
  const { run, pending, error } = useAction();

  function act(fn: () => Promise<void>) {
    void run(async () => {
      await fn();
      onChanged();
    });
  }

  return (
    <li className="py-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-5 text-muted tabular-nums">{index + 1}.</span>
        <Badge tone={STATE_TONES[state]}>{state === 'unopened' ? 'Not opened' : state === 'open' ? 'Open' : 'Closed'}</Badge>
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{question.prompt}</span>
        {!inCard ? <Badge tone="warn">Not on the card</Badge> : null}
        <span className="text-muted tabular-nums">{photos} {photos === 1 ? 'photo' : 'photos'}</span>
        <span className="text-muted tabular-nums">{question.points} pts</span>
        {/* A bingo card opens all at once: guests can only place a square once the whole card is open. */}
        {canControl && !bingo ? (
          state === 'open' ? (
            <button type="button" className={hqButtonQuiet} disabled={pending} onClick={() => act(() => closeQuestion(question.id))}>Close</button>
          ) : (
            <button type="button" className={hqButtonPrimary} disabled={pending} onClick={() => act(() => openQuestion(question.id))}>
              {state === 'closed' ? 'Reopen' : 'Open'}
            </button>
          )
        ) : null}
        {role.canEdit ? (
          <>
            <button type="button" className={hqButtonQuiet} disabled={pending} onClick={onEdit}>Edit</button>
            <button
              type="button"
              className="text-danger hover:underline"
              disabled={pending}
              onClick={() => {
                if (!window.confirm(photos > 0 ? `Delete this prompt and its ${photos} guest ${photos === 1 ? 'photo' : 'photos'}?` : 'Delete this prompt?')) return;
                act(() => deleteQuestion(question.id));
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

function PromptEditor({ game, row, nextSort, photos, onDone, onCancel }: {
  game: GameRow;
  row: QuestionRow | null;
  nextSort: number;
  photos: number;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { projectId } = useHqProject();
  const [prompt, setPrompt] = useState(row?.prompt ?? '');
  const [points, setPoints] = useState(String(row?.points ?? 10));
  const [problem, setProblem] = useState<string | null>(null);
  const { run, pending, error } = useAction();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const check = validateProofPrompt({ prompt, points });
    if (!check.ok) {
      setProblem(check.error);
      return;
    }
    setProblem(null);
    const done = await run(async () => {
      await saveQuestion(row?.id ?? null, projectId, game.id, check.value, row?.sort ?? nextSort);
      return true;
    });
    if (done) onDone();
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="space-y-2 rounded-card border border-line bg-bg p-3">
      <div className="grid gap-2 sm:grid-cols-[1fr_8rem]">
        <Field label={game.kind === 'bingo' ? 'Square' : 'Prompt'}>
          <input className={hqInput} value={prompt} maxLength={120} placeholder="e.g. A selfie with the dhol" onChange={(e) => setPrompt(e.target.value)} />
        </Field>
        <Field label="Points">
          <input className={hqInput} inputMode="numeric" value={points} onChange={(e) => setPoints(e.target.value)} />
        </Field>
      </div>
      {photos > 0 ? <p className="text-warn-text">{photos} {photos === 1 ? 'photo is' : 'photos are'} in. Changing the wording can make them confusing.</p> : null}
      <ErrorLine message={problem ?? error} />
      <div className="flex items-center gap-2">
        <button type="submit" className={hqButtonPrimary} disabled={pending}>{row ? 'Save' : game.kind === 'bingo' ? 'Add square' : 'Add prompt'}</button>
        <button type="button" className={hqButtonQuiet} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
