import { percentages, type LeaderRow, type QuestionResult } from '@/features/games/lib/games';
import type { WallGame, WallQuestion } from '@/features/games/lib/wall';
import type { ProofGame } from '@/features/games/proof-rpc';
import { leader, type Standings } from '@/features/games/lib/battle';
import { SideBadge } from '@/features/games/SideBadge';
import { aheadLine, TugBar, WinnerCard } from '@/features/games/TugBar';
import type { ProofSlideData } from './lib/rotation';

/** Big, read-only game views for the projector. No controls; only counts and wall-safe names. */

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

function OptionRows({ question, result, reveal }: { question: WallQuestion; result: QuestionResult | null; reveal: boolean }) {
  const showVotes = result?.hasVotes === true;
  const votes = question.options.map((_, i) => result?.options.find((o) => o.index === i)?.votes ?? 0);
  const pct = percentages(votes);
  return (
    <ul className="mx-auto mt-10 w-full max-w-5xl space-y-4 text-left">
      {question.options.map((label, i) => {
        const correct = reveal && result?.correctIndex === i;
        return (
          <li key={i} className="relative overflow-hidden rounded-card border border-line px-8 py-5 text-4xl">
            {showVotes ? (
              <span
                aria-hidden
                className={`absolute inset-y-0 left-0 opacity-30 ${correct ? 'bg-ok' : 'bg-accent'}`}
                style={{ width: `${pct[i] ?? 0}%` }}
              />
            ) : null}
            <span className="relative flex items-baseline justify-between gap-8">
              <span className="[overflow-wrap:anywhere]">
                <span className="mr-5 text-muted">{LETTERS[i]}</span>
                {label}
                {correct ? <span className="ml-4 text-ok">✓</span> : null}
              </span>
              {showVotes ? <span className="font-display text-5xl tabular-nums">{pct[i] ?? 0}%</span> : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function GameQuestionView({ game, question, result }: { game: WallGame; question: WallQuestion; result: QuestionResult | null }) {
  return (
    <>
      <p className="text-4xl text-accent">{game.title}</p>
      <p className="mt-6 font-display text-7xl leading-tight text-balance">{question.prompt}</p>
      <OptionRows question={question} result={result} reveal={false} />
      <p className="mt-8 text-3xl text-muted tabular-nums">
        {result?.totalAnswers ?? 0} {(result?.totalAnswers ?? 0) === 1 ? 'answer' : 'answers'} so far
      </p>
    </>
  );
}

export function GameRevealView({ game, question, result }: { game: WallGame; question: WallQuestion; result: QuestionResult | null }) {
  return (
    <>
      <p className="text-4xl text-accent">{game.kind === 'poll' ? `${game.title}: the votes` : `${game.title}: the answer`}</p>
      <p className="mt-6 font-display text-6xl leading-tight text-balance">{question.prompt}</p>
      <OptionRows question={question} result={result} reveal />
    </>
  );
}

export function GameBoardView({ game, rows, final }: { game: WallGame; rows: readonly LeaderRow[]; final: boolean }) {
  return (
    <>
      <p className="text-4xl text-accent">{game.title}</p>
      <p className="mt-4 font-display text-7xl">{final ? 'Final standings' : 'Standings'}</p>
      <ol className="mx-auto mt-10 grid w-full max-w-4xl gap-x-16 gap-y-3 text-left">
        {rows.slice(0, 10).map((row) => (
          <li key={`${row.rank}-${row.displayName}`} className="flex items-baseline justify-between gap-8 border-b border-line pb-2 text-4xl">
            <span className="[overflow-wrap:anywhere]">
              <span className="mr-5 inline-block w-14 text-right text-muted tabular-nums">{row.rank}</span>
              {row.displayName}
              {row.side ? <span className="ml-5 align-middle"><SideBadge side={row.side} size="tv" /></span> : null}
            </span>
            <span className="font-display text-5xl tabular-nums">{row.points}</span>
          </li>
        ))}
      </ol>
    </>
  );
}

/** One approved photo from a hunt or bingo that the guest shared and HQ featured. */
export function ProofPhotoView({ proof }: { proof: ProofSlideData }) {
  return (
    <>
      <p className="text-4xl text-accent">{proof.gameTitle}</p>
      <figure className="mx-auto mt-6 max-w-4xl">
        <img src={proof.url} alt={`${proof.name}'s photo: ${proof.prompt}`} className="mx-auto h-[52vh] w-full rounded-card object-contain" />
        <figcaption className="mt-6">
          <span className="font-display text-6xl leading-tight text-balance">{proof.prompt}</span>
          <span className="mt-3 block text-4xl text-muted">{proof.name}</span>
        </figcaption>
      </figure>
    </>
  );
}

/** Hunt standings, or the bingo lines table. Wall-safe names only. */
export function ProofBoardView({ game, final }: { game: ProofGame; final: boolean }) {
  const bingo = game.kind === 'bingo';
  const rows = bingo
    ? game.bingo.slice(0, 10).map((r) => ({ key: `${r.rank}-${r.displayName}`, rank: r.rank, name: r.displayName, side: r.side, score: r.lines, unit: r.lines === 1 ? 'line' : 'lines' }))
    : game.leaderboard.slice(0, 10).map((r) => ({ key: `${r.rank}-${r.displayName}`, rank: r.rank, name: r.displayName, side: r.side, score: r.points, unit: 'pts' }));
  return (
    <>
      <p className="text-4xl text-accent">{game.title}</p>
      <p className="mt-4 font-display text-7xl">{final ? 'Final standings' : bingo ? 'Bingo lines' : 'Standings'}</p>
      <ol className="mx-auto mt-10 grid w-full max-w-4xl gap-x-16 gap-y-3 text-left">
        {rows.map((row) => (
          <li key={row.key} className="flex items-baseline justify-between gap-8 border-b border-line pb-2 text-4xl">
            <span className="[overflow-wrap:anywhere]">
              <span className="mr-5 inline-block w-14 text-right text-muted tabular-nums">{row.rank}</span>
              {row.name}
              {row.side ? <span className="ml-5 align-middle"><SideBadge side={row.side} size="tv" /></span> : null}
            </span>
            <span className="font-display text-5xl tabular-nums">
              {row.score} <span className="text-3xl text-muted">{row.unit}</span>
            </span>
          </li>
        ))}
      </ol>
    </>
  );
}

/**
 * Bride Side vs Groom Side on the wall: the tug-of-war bar with both sides' totals and averages, and the
 * winner (or a draw) once HQ declares the finale. Read-only; aggregates only, no guest names.
 */
export function BattleView({ standings, finale }: { standings: Standings; finale: boolean }) {
  return (
    <>
      <p className="text-4xl text-accent">{finale ? 'And the winner is…' : 'Team battle'}</p>
      <p className="mt-4 font-display text-7xl">Bride Side vs Groom Side</p>
      <div className="mx-auto mt-12 w-full max-w-6xl">
        <TugBar standings={standings} rule={standings.rule} size="tv" />
      </div>
      <div className="mx-auto mt-10 max-w-5xl">
        {finale ? <WinnerCard who={leader(standings, standings.rule)} size="tv" /> : <p className="text-4xl text-balance">{aheadLine(standings)}</p>}
      </div>
    </>
  );
}
