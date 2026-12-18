import { useState } from 'react';
import { fetchMyGameSide, fetchSideStandings } from '@/features/games/battle-rpc';
import { canPlay, gamesInSection, SIDE_LABEL, sectionCounts, type Section, type Side } from '@/features/games/lib/battle';
import { percentages, type QuestionResult } from '@/features/games/lib/games';
import type { WallGame, WallQuestion } from '@/features/games/lib/wall';
import { fetchProofGames } from '@/features/games/proof-rpc';
import { fetchGameBundle, subscribeToGames } from '@/features/games/rpc';
import { useLiveData } from '@/features/games/useLiveData';
import { useAction } from '@/lib/useAsync';
import { fetchMyAnswers, submitAnswer } from './games-queries';
import { useInvite } from './InviteContext';
import { Leaderboard } from './Leaderboard';
import { ProofGames } from './ProofGames';
import { SectionPicker, SideBattle } from './SideBattle';
import { answerErrorMessage, playView, resultLine, sortGames, type MyAnswer } from './lib/games';
import { Card, PageTitle, Status } from './ui/kit';
import { guestChip } from './ui/styles';

const POLL_MS = 15_000;

export function GamesPage() {
  const { project } = useInvite();
  const [section, setSection] = useState<Section>('all');
  const live = useLiveData(
    async () => {
      const games = await fetchGameBundle('guest', project.id);
      const answers = await fetchMyAnswers(games.map((g) => g.id));
      const proofGames = (await fetchProofGames('guest', project.id)).filter((g) => g.status !== 'draft');
      const [standings, mine] = await Promise.all([fetchSideStandings('guest', project.id), fetchMyGameSide()]);
      return { games, answers, proofGames, standings, mine };
    },
    (onChange) => subscribeToGames('guest', project.id, onChange),
    POLL_MS,
    [project.id],
  );

  if (!live.data) return <Status error={live.error} loading={live.error === null} onRetry={live.refresh} />;
  const { standings, mine } = live.data;
  const everyRound = [...live.data.games, ...live.data.proofGames];
  const counts = sectionCounts(everyRound);
  // Sections only appear once HQ has tagged a round for a side; until then there is nothing to filter.
  const hasSideRounds = counts.bride + counts.groom > 0;
  const shown = hasSideRounds ? section : 'all';
  const games = sortGames(gamesInSection(live.data.games, shown));
  const proofGames = gamesInSection(live.data.proofGames, shown);

  return (
    <div className="space-y-6">
      <PageTitle title="Games">Play along on your phone while the celebrations go on.</PageTitle>
      <SideBattle standings={standings} mine={mine} onChanged={live.refresh} />
      {hasSideRounds ? <SectionPicker value={shown} counts={counts} onChange={setSection} /> : null}
      {games.length === 0 && proofGames.length === 0 ? (
        <p className="text-center text-muted">
          {everyRound.length === 0
            ? 'No game right now. When the family starts one, it will appear here.'
            : `No ${shown === 'all' ? '' : `${SIDE_LABEL[shown]} `}rounds right now. Try another section.`}
        </p>
      ) : (
        <>
          {games.map((game) => <GameCard key={game.id} game={game} mySide={mine.side} answers={live.data?.answers ?? new Map()} onAnswered={live.refresh} />)}
          {proofGames.length > 0 ? <ProofGames games={proofGames} mySide={mine.side} /> : null}
        </>
      )}
    </div>
  );
}

function GameCard({ game, mySide, answers, onAnswered }: { game: WallGame; mySide: Side | null; answers: ReadonlyMap<string, MyAnswer>; onAnswered: () => void }) {
  const view = playView(game, answers, Date.now());
  const mayPlay = canPlay(game.sideScope, mySide);
  return (
    <Card>
      <p className="text-sm text-muted">{game.kind === 'poll' ? 'Live poll' : 'Trivia'}{game.status === 'paused' ? ' · paused' : game.status === 'ended' ? ' · finished' : ''}{game.sideScope !== 'both' ? ` · ${SIDE_LABEL[game.sideScope]} round` : ''}</p>
      <h3 className="mt-1 font-display text-2xl leading-snug">{game.title}</h3>

      {view.kind === 'waiting' ? (
        <p className="mt-4 text-muted">
          {game.status === 'ended' ? 'Thanks for playing!' : 'Waiting for the next question. Keep this page open.'}
        </p>
      ) : null}

      {view.kind === 'answering' && mayPlay ? <Answering game={game} question={view.question} onAnswered={onAnswered} /> : null}
      {view.kind === 'answering' && !mayPlay && game.sideScope !== 'both' ? (
        <div className="mt-4">
          <p className="font-display text-lg leading-snug">{view.question.prompt}</p>
          <p role="note" className="mt-3 rounded-card border border-line bg-bg px-3 py-2 text-sm">
            This round is for the {SIDE_LABEL[game.sideScope]}. Cheer them on from here.
          </p>
        </div>
      ) : null}

      {view.kind === 'saved' ? (
        <div className="mt-4">
          <p className="font-display text-lg leading-snug">{view.question.prompt}</p>
          <p className="mt-2">
            Your answer: <strong>{view.question.options[view.answer.chosen] ?? '—'}</strong>
          </p>
          <p className="mt-1 text-muted">
            {game.kind === 'poll' ? 'Thank you. Here’s how everyone is voting:' : 'Locked in. We’ll reveal the answer together.'}
          </p>
          {game.kind === 'poll' ? <Bars question={view.question} result={game.results.get(view.question.id) ?? null} chosen={view.answer.chosen} /> : null}
        </div>
      ) : null}

      {view.kind === 'revealed' ? (
        <div className="mt-4">
          <p className="font-display text-lg leading-snug">{view.question.prompt}</p>
          <p className="mt-2">{resultLine(view.answer, view.question.points)}</p>
          <Bars question={view.question} result={game.results.get(view.question.id) ?? null} chosen={view.answer?.chosen ?? null} />
        </div>
      ) : null}

      {game.kind === 'trivia' && game.leaderboard.length > 0 ? <Leaderboard rows={game.leaderboard} /> : null}
    </Card>
  );
}

function Answering({ game, question, onAnswered }: { game: WallGame; question: WallQuestion; onAnswered: () => void }) {
  const { claim, project } = useInvite();
  const { run, pending, error } = useAction();
  const [problem, setProblem] = useState<string | null>(null);

  async function choose(option: number) {
    setProblem(null);
    const sent = await run(async () => {
      try {
        await submitAnswer({ projectId: project.id, gameId: game.id, questionId: question.id, guestId: claim.guestId, option });
        return true;
      } catch (e) {
        setProblem(answerErrorMessage(e));
        return false;
      }
    });
    // A rejected answer (already answered, just closed) still means the card is out of date.
    if (sent !== undefined) onAnswered();
  }

  return (
    <div className="mt-4">
      <p className="font-display text-xl leading-snug">{question.prompt}</p>
      <ul className="mt-4 space-y-3">
        {question.options.map((label, i) => (
          <li key={i}>
            <button type="button" className={`${guestChip(false)} w-full text-left`} disabled={pending} onClick={() => void choose(i)}>
              {label}
            </button>
          </li>
        ))}
      </ul>
      {game.kind === 'trivia' && question.points > 0 ? <p className="mt-3 text-sm text-muted">Worth {question.points} points. One answer each.</p> : null}
      {problem ?? error ? (
        <p role="alert" className="mt-3 text-sm text-danger">
          {problem ?? 'That didn’t send. Check your connection and try again.'}
        </p>
      ) : null}
    </div>
  );
}

function Bars({ question, result, chosen }: { question: WallQuestion; result: QuestionResult | null; chosen: number | null }) {
  if (!result?.hasVotes) return null;
  const votes = question.options.map((_, i) => result.options.find((o) => o.index === i)?.votes ?? 0);
  const pct = percentages(votes);
  return (
    <ul className="mt-4 space-y-2">
      {question.options.map((label, i) => {
        const correct = result.correctIndex === i;
        return (
          <li key={i}>
            <div className="flex justify-between gap-3 text-sm">
              <span className={chosen === i ? 'font-medium' : ''}>
                {label}
                {correct ? ' ✓' : ''}
                {chosen === i ? ' (you)' : ''}
              </span>
              <span className="tabular-nums text-muted">{pct[i] ?? 0}%</span>
            </div>
            <div className="mt-1 h-2 overflow-hidden rounded-card bg-bg">
              <div className={`h-full ${correct ? 'bg-ok' : 'bg-accent'}`} style={{ width: `${pct[i] ?? 0}%` }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export default GamesPage;
