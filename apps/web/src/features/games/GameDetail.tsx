import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { Badge, ErrorLine, Field, Loading, Section } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { canSeeCosts } from '@/features/quotes/lib/cost-visibility';
import { useAction } from '@/lib/useAsync';
import { ProofGameDetail } from './ProofGameDetail';
import { loadAnswerKeys, saveAnswerKey } from './answer-key-queries';
import {
  MAX_OPTIONS,
  STATUS_LABELS,
  isPlayableKind,
  isProofKind,
  nextStatuses,
  parseOptions,
  percentages,
  questionState,
  validateQuestion,
  type GameStatus,
  type LeaderRow,
  type QuestionResult,
} from './lib/games';
import {
  closeQuestion,
  deleteGame,
  deleteQuestion,
  listQuestions,
  openQuestion,
  saveQuestion,
  setGameStatus,
  subscribeToResponses,
  type GameRow,
  type QuestionRow,
} from './queries';
import { fetchGameLeaderboard, fetchGameResults, subscribeToGames } from './rpc';
import { useLiveData } from './useLiveData';

const STATE_TONES = { unopened: 'muted', open: 'ok', closed: 'warn' } as const;
const STATUS_ACTION_LABELS: Record<GameStatus, string> = { draft: 'Back to draft', live: 'Go live', paused: 'Pause', ended: 'End game' };
const POLL_MS = 5_000;

type DetailProps = { game: GameRow; onGameChanged: () => void; onDeleted: () => void };

/** Hunt and bingo have prompts and a photo review queue; trivia and poll have options and result bars. */
export function GameDetail(props: DetailProps) {
  return isProofKind(props.game.kind) ? <ProofGameDetail {...props} /> : <ChoiceGameDetail {...props} />;
}

function ChoiceGameDetail({ game, onGameChanged, onDeleted }: DetailProps) {
  const { projectId, role } = useHqProject();
  // Correct answers are an internal-staff table: family and client admins build questions only.
  const internal = canSeeCosts(role);
  const kind = isPlayableKind(game.kind) ? game.kind : null;
  const [editing, setEditing] = useState<QuestionRow | 'new' | null>(null);
  const status = useAction();

  const live = useLiveData(
    async () => {
      const [questions, results, keys, board] = await Promise.all([
        listQuestions(game.id),
        fetchGameResults('hq', game.id),
        loadAnswerKeys(internal, projectId),
        kind === 'trivia' ? fetchGameLeaderboard('hq', game.id, 20) : Promise.resolve<LeaderRow[]>([]),
      ]);
      return { questions, results, keys, board };
    },
    (onChange) => {
      const stopResponses = subscribeToResponses(projectId, onChange);
      const stopGames = subscribeToGames('hq', projectId, onChange);
      return () => {
        stopResponses();
        stopGames();
      };
    },
    POLL_MS,
    [game.id, game.status, internal, projectId, kind],
  );

  if (!kind) {
    return <Section title={game.title}><p className="text-muted">This kind of game can’t be run yet.</p></Section>;
  }

  const data = live.data;
  const now = Date.now();

  return (
    <Section
      title={`${game.title}`}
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
                if (!window.confirm(`Delete “${game.title}” with all its questions and answers?`)) return;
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
          {game.status === 'live' ? 'Open a question to put it on guests’ phones and the wall. Keys: o opens, c closes the focused row.' : null}
          {game.status === 'paused' ? 'Answers are paused; guests keep what they have.' : null}
          {game.status === 'ended' ? 'The game is over.' : null}
        </p>
        <ErrorLine message={status.error ?? live.error} />

        {!data ? (
          <Loading what="questions" />
        ) : data.questions.length === 0 ? (
          <p className="text-muted">No questions yet.</p>
        ) : (
          <ol className="divide-y divide-line border-y border-line">
            {data.questions.map((q, index) => (
              <QuestionItem
                key={q.id}
                index={index}
                question={q}
                game={game}
                state={questionState(q, now)}
                result={data.results.get(q.id) ?? null}
                correct={data.keys.get(q.id) ?? null}
                internal={internal}
                onEdit={() => setEditing(q)}
                onChanged={live.refresh}
              />
            ))}
          </ol>
        )}

        {role.canEdit && !editing ? (
          <button type="button" className={hqButtonQuiet} onClick={() => setEditing('new')}>Add question</button>
        ) : null}

        {editing && data ? (
          <QuestionEditor
            key={editing === 'new' ? 'new' : editing.id}
            game={game}
            kind={kind}
            row={editing === 'new' ? null : editing}
            nextSort={data.questions.reduce((max, q) => Math.max(max, q.sort), 0) + 1}
            correct={editing === 'new' ? null : (data.keys.get(editing.id) ?? null)}
            answered={editing === 'new' ? 0 : (data.results.get(editing.id)?.totalAnswers ?? 0)}
            internal={internal}
            onDone={() => {
              setEditing(null);
              live.refresh();
            }}
            onCancel={() => setEditing(null)}
          />
        ) : null}

        {kind === 'trivia' && data && data.board.length > 0 ? (
          <div>
            <h3 className="font-semibold">Leaderboard (closed questions)</h3>
            <ol className="mt-1 grid gap-x-6 sm:grid-cols-2">
              {data.board.map((row) => (
                <li key={`${row.rank}-${row.displayName}`} className="flex justify-between border-b border-line py-0.5">
                  <span>{row.rank}. {row.displayName}</span>
                  <span className="tabular-nums">{row.points}</span>
                </li>
              ))}
            </ol>
          </div>
        ) : null}
      </div>
    </Section>
  );
}

function QuestionItem({ index, question, game, state, result, correct, internal, onEdit, onChanged }: {
  index: number;
  question: QuestionRow;
  game: GameRow;
  state: 'unopened' | 'open' | 'closed';
  result: QuestionResult | null;
  correct: number | null;
  internal: boolean;
  onEdit: () => void;
  onChanged: () => void;
}) {
  const { role } = useHqProject();
  const { run, pending, error } = useAction();
  const options = parseOptions(question.options);
  const votes = options.map((_, i) => result?.options.find((o) => o.index === i)?.votes ?? 0);
  const pct = percentages(votes);
  const canControl = role.canEdit && game.status === 'live';

  function act(fn: () => Promise<void>) {
    void run(async () => {
      await fn();
      onChanged();
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLLIElement>) {
    if (event.target !== event.currentTarget || !canControl || pending) return;
    if (event.key === 'o' && state !== 'open') act(() => openQuestion(question.id));
    if (event.key === 'c' && state === 'open') act(() => closeQuestion(question.id));
  }

  return (
    <li tabIndex={0} onKeyDown={onKeyDown} className="py-1.5 focus-visible:outline-2 focus-visible:outline-accent">
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-5 text-muted tabular-nums">{index + 1}.</span>
        <Badge tone={STATE_TONES[state]}>{state === 'unopened' ? 'Not opened' : state === 'open' ? 'Open' : 'Closed'}</Badge>
        <span className="min-w-0 flex-1">{question.prompt}</span>
        <span className="text-muted tabular-nums">{result?.totalAnswers ?? 0} answers</span>
        {game.kind === 'trivia' ? <span className="text-muted tabular-nums">{question.points} pts</span> : null}
        {canControl ? (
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
                if (!window.confirm('Delete this question and its answers?')) return;
                act(() => deleteQuestion(question.id));
              }}
            >
              Delete
            </button>
          </>
        ) : null}
      </div>
      <ul className="mt-1 grid gap-x-6 gap-y-0.5 pl-7 sm:grid-cols-2">
        {options.map((label, i) => (
          <li key={i} className="relative flex items-center justify-between overflow-hidden rounded-card border border-line px-2 py-0.5">
            <span aria-hidden className="absolute inset-y-0 left-0 bg-accent opacity-15" style={{ width: `${pct[i] ?? 0}%` }} />
            <span className="relative">
              {label}
              {internal && correct === i ? <span className="ml-1 text-ok">✓ correct</span> : null}
            </span>
            <span className="relative text-muted tabular-nums">{result?.hasVotes ? `${votes[i] ?? 0} · ${pct[i] ?? 0}%` : '—'}</span>
          </li>
        ))}
      </ul>
      <ErrorLine message={error} />
    </li>
  );
}

function QuestionEditor({ game, kind, row, nextSort, correct, answered, internal, onDone, onCancel }: {
  game: GameRow;
  kind: 'trivia' | 'poll';
  row: QuestionRow | null;
  nextSort: number;
  correct: number | null;
  answered: number;
  internal: boolean;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { projectId } = useHqProject();
  const [prompt, setPrompt] = useState(row?.prompt ?? '');
  const [options, setOptions] = useState<string[]>(() => {
    const existing = row ? parseOptions(row.options) : [];
    return existing.length >= 2 ? existing : [...existing, ...Array.from({ length: 4 - existing.length }, () => '')];
  });
  const [points, setPoints] = useState(String(row?.points ?? 10));
  const [key, setKey] = useState(correct === null ? '' : String(correct));
  const { run, pending, error } = useAction();
  const [problem, setProblem] = useState<string | null>(null);
  const withKey = internal && kind === 'trivia';

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const check = validateQuestion({ prompt, options, points }, kind);
    if (!check.ok) {
      setProblem(check.error);
      return;
    }
    // Blank options are dropped, so the chosen answer has to be re-indexed against what is kept.
    const kept = options.map((text, i) => ({ text: text.trim(), i })).filter((o) => o.text !== '');
    const keyIndex = key === '' ? null : kept.findIndex((o) => o.i === Number(key));
    if (key !== '' && keyIndex === -1) {
      setProblem('The correct answer needs some text.');
      return;
    }
    setProblem(null);
    const done = await run(async () => {
      const id = await saveQuestion(row?.id ?? null, projectId, game.id, check.value, row?.sort ?? nextSort);
      if (withKey) await saveAnswerKey(true, projectId, id, keyIndex);
      return true;
    });
    if (done) onDone();
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="space-y-2 rounded-card border border-line bg-bg p-3">
      <Field label="Question">
        <input className={hqInput} value={prompt} maxLength={200} onChange={(e) => setPrompt(e.target.value)} />
      </Field>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((text, i) => (
          <Field key={i} label={`Option ${i + 1}`}>
            <input
              className={hqInput}
              value={text}
              maxLength={80}
              onChange={(e) => setOptions(options.map((o, j) => (j === i ? e.target.value : o)))}
            />
          </Field>
        ))}
      </div>
      {options.length < MAX_OPTIONS ? (
        <button type="button" className={hqButtonQuiet} onClick={() => setOptions([...options, ''])}>Add option</button>
      ) : null}
      {kind === 'trivia' ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="Points">
            <input className={hqInput} inputMode="numeric" value={points} onChange={(e) => setPoints(e.target.value)} />
          </Field>
          {withKey ? (
            <Field label="Correct answer">
              <select className={hqInput} value={key} onChange={(e) => setKey(e.target.value)}>
                <option value="">Not set (scores nothing)</option>
                {options.map((text, i) => (text.trim() ? <option key={i} value={i}>{text.trim()}</option> : null))}
              </select>
            </Field>
          ) : (
            <p className="self-end text-muted">The planner sets the correct answer.</p>
          )}
        </div>
      ) : null}
      {answered > 0 ? <p className="text-warn-text">{answered} answers are in. Changing the options can make them confusing.</p> : null}
      <ErrorLine message={problem ?? error} />
      <div className="flex items-center gap-2">
        <button type="submit" className={hqButtonPrimary} disabled={pending}>{row ? 'Save question' : 'Add question'}</button>
        <button type="button" className={hqButtonQuiet} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
