import { useEffect, useState } from 'react';
import { monogramFor, parseBrandConfig } from '@/lib/brand';
import { formatDateRange } from '@/lib/dates';
import type { WallGame } from '@/features/games/lib/wall';
import { subscribeToGames } from '@/features/games/rpc';
import { useLiveData } from '@/features/games/useLiveData';
import { InstaxFrame } from '@/features/camera/InstaxFrame';
import { formatTime, formatTimeRange, groupByDay } from '@/features/invite/lib/schedule';
import type { ProofGame } from '@/features/games/proof-rpc';
import type { Standings } from '@/features/games/lib/battle';
import { BattleView, GameBoardView, GameQuestionView, GameRevealView, ProofBoardView, ProofPhotoView } from './GameSlides';
import { buildSlides, slideAt, wallTakeover, type Slide } from './lib/rotation';
import {
  DisplayInactiveError,
  fetchWallData,
  fetchWallGames,
  fetchWallPhotos,
  fetchWallProofGames,
  fetchWallProofs,
  fetchWallStandings,
  subscribeToWallPhotos,
  subscribeToWishes,
  type WallPhoto,
  type WallProof,
  type WallData,
  type WallEventRow,
  type WallProject,
} from './queries';

const SLIDE_MS = 12_000;
/** Also how quickly a wish that HQ hides leaves the wall: RLS stops Realtime from announcing it. */
const POLL_MS = 30_000;
/** Answers and results arrive within this long. Guests' answers reach the wall only through the database. */
const GAME_POLL_MS = 5_000;
const NO_GAMES: readonly WallGame[] = [];
const NO_PHOTOS: readonly WallPhoto[] = [];
const NO_PROOFS: readonly WallProof[] = [];
const NO_PROOF_GAMES: readonly ProofGame[] = [];
const EMPTY: WallData = { events: [], totals: new Map(), wishes: [] };

function useWallData(projectId: string, onInactive: () => void): WallData {
  const [data, setData] = useState(EMPTY);
  useEffect(() => {
    let active = true;
    let request = 0;
    const load = () => {
      const mine = ++request;
      fetchWallData(projectId)
        .then((next) => {
          if (active && mine === request) setData(next);
        })
        .catch((error: unknown) => {
          // A dropped connection keeps the last good picture on screen; only a revoked key blanks it.
          if (active && error instanceof DisplayInactiveError) onInactive();
        });
    };
    load();
    let unsubscribe = subscribeToWishes(projectId, load);
    const poll = window.setInterval(load, POLL_MS);
    const online = () => {
      unsubscribe();
      unsubscribe = subscribeToWishes(projectId, load);
      load();
    };
    window.addEventListener('online', online);
    return () => {
      active = false;
      window.clearInterval(poll);
      window.removeEventListener('online', online);
      unsubscribe();
    };
  }, [projectId, onInactive]);
  return data;
}

function useWallGames(projectId: string, onInactive: () => void): readonly WallGame[] {
  const live = useLiveData(
    () => fetchWallGames(projectId),
    (onChange) => subscribeToGames('tv', projectId, onChange),
    GAME_POLL_MS,
    [projectId],
    // A dropped connection keeps the last picture on screen; only a revoked key blanks the wall.
    (error) => {
      if (error instanceof DisplayInactiveError) onInactive();
    },
  );
  return live.data ?? NO_GAMES;
}

function useWallPhotos(projectId: string, onInactive: () => void): readonly WallPhoto[] {
  const live = useLiveData(
    () => fetchWallPhotos(),
    (onChange) => subscribeToWallPhotos(projectId, onChange),
    // Also how quickly an unpinned photo leaves the wall: RLS stops Realtime from announcing it.
    POLL_MS,
    [projectId],
    (error) => {
      if (error instanceof DisplayInactiveError) onInactive();
    },
  );
  return live.data ?? NO_PHOTOS;
}

function useWallProofs(projectId: string, onInactive: () => void): { proofs: readonly WallProof[]; proofGames: readonly ProofGame[] } {
  const live = useLiveData(
    async () => {
      const [proofs, proofGames] = await Promise.all([fetchWallProofs(), fetchWallProofGames(projectId)]);
      return { proofs, proofGames };
    },
    // Approvals are decided by HQ and reach the wall through the database; the poll is the only signal needed.
    null,
    GAME_POLL_MS * 2,
    [projectId],
    (error) => {
      if (error instanceof DisplayInactiveError) onInactive();
    },
  );
  return { proofs: live.data?.proofs ?? NO_PROOFS, proofGames: live.data?.proofGames ?? NO_PROOF_GAMES };
}

function useWallStandings(projectId: string, onInactive: () => void): Standings | null {
  const live = useLiveData(
    () => fetchWallStandings(projectId),
    // No Realtime here: a display can't read responses, so scores only reach the wall through the database.
    // (`subscribeToGames` already owns the `tv-games-*` channel; a second `.on()` on it after subscribe() throws.)
    null,
    GAME_POLL_MS * 2,
    [projectId],
    (error) => {
      if (error instanceof DisplayInactiveError) onInactive();
    },
  );
  return live.data ?? null;
}

function useTick(ms: number): number {
  const [step, setStep] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setStep((s) => s + 1), ms);
    return () => window.clearInterval(id);
  }, [ms]);
  return step;
}

export function TvWall({ project, onInactive }: { project: WallProject; onInactive: () => void }) {
  const { events, totals, wishes } = useWallData(project.id, onInactive);
  const games = useWallGames(project.id, onInactive);
  const photos = useWallPhotos(project.id, onInactive);
  const { proofs, proofGames } = useWallProofs(project.id, onInactive);
  const standings = useWallStandings(project.id, onInactive);
  const step = useTick(SLIDE_MS);
  const now = new Date();
  // An open question takes over the whole wall until HQ closes it. Once HQ declares the winner, the finale
  // banner takes over too, but never ahead of a question that is open.
  const takeover = wallTakeover(games, standings, now.getTime());
  const slide = takeover ?? slideAt(buildSlides(events, totals, now, games, photos, proofs, proofGames, standings), step) ?? { kind: 'welcome' as const };
  const brand = parseBrandConfig(project.brand_config);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-baseline justify-between gap-8">
        <p className="font-display text-4xl">{brand.coupleNames ?? project.name}</p>
        <Clock timezone={project.timezone} />
      </header>
      <div className={`mt-8 grid min-h-0 flex-1 gap-8 ${wishes.length > 0 ? 'grid-cols-[3fr_2fr]' : 'grid-cols-1'}`}>
        <section
          aria-live="off"
          className="flex min-h-0 items-center justify-center overflow-hidden rounded-card border border-line bg-panel p-12"
        >
          <div key={takeover ? (takeover.kind === 'game_question' ? `game-${takeover.question.id}` : 'finale') : step} className="wall-slide w-full text-center">
            <SlideView slide={slide} project={project} />
          </div>
        </section>
        {wishes.length > 0 ? (
          <aside aria-label="Wishes" className="flex min-h-0 flex-col gap-6 overflow-hidden">
            <h2 className="font-display text-4xl">With love from all of you</h2>
            <ul className="space-y-6">
              {wishes.map((wish) => (
                <li key={wish.id} className="rounded-card border border-line bg-panel p-6 text-2xl [overflow-wrap:anywhere]">
                  {wish.body}
                </li>
              ))}
            </ul>
          </aside>
        ) : null}
      </div>
    </div>
  );
}

function Clock({ timezone }: { timezone: string }) {
  useTick(15_000);
  return <p className="text-4xl text-muted tabular-nums">{formatTime(new Date().toISOString(), timezone)}</p>;
}

function SlideView({ slide, project }: { slide: Slide<WallEventRow>; project: WallProject }) {
  const brand = parseBrandConfig(project.brand_config);
  switch (slide.kind) {
    case 'welcome': {
      const dates = formatDateRange(project.starts_on, project.ends_on);
      return (
        <>
          <div className="mx-auto flex size-56 items-center justify-center rounded-full border-4 border-sindoor">
            <span className="font-display text-6xl">{monogramFor(brand, project.name)}</span>
          </div>
          <p className="mt-10 font-display text-7xl leading-tight text-balance">{brand.coupleNames ?? project.name}</p>
          {dates ? <p className="mt-6 text-3xl text-muted">{dates}</p> : null}
          {brand.hashtag ? <p className="mt-6 text-5xl text-accent [overflow-wrap:anywhere]">{brand.hashtag}</p> : null}
        </>
      );
    }
    case 'event': {
      const day = groupByDay([{ ...slide.event, sort: 0 }], project.timezone)[0];
      return (
        <>
          <p className="text-4xl text-accent">{slide.live ? 'Happening now' : 'Coming up'}</p>
          <p className="mt-6 font-display text-8xl leading-tight text-balance">{slide.event.name}</p>
          <p className="mt-8 text-4xl">
            {day?.label}, {formatTimeRange(slide.event.starts_at, slide.event.ends_at, project.timezone)}
          </p>
          {slide.event.venue ? <p className="mt-4 text-4xl text-muted">{slide.event.venue.name}</p> : null}
          {slide.event.dress_code ? <p className="mt-4 text-3xl text-muted">To wear: {slide.event.dress_code}</p> : null}
        </>
      );
    }
    case 'photo':
      return (
        <div className="mx-auto w-[26em] max-w-full">
          <InstaxFrame src={slide.photo.url} caption={slide.photo.caption} alt={slide.photo.caption ?? `Photo by ${slide.photo.name}`} developing />
          <p className="mt-6 text-3xl text-muted">{slide.photo.name}</p>
        </div>
      );
    case 'proof':
      return <ProofPhotoView proof={slide.proof} />;
    case 'battle':
      return <BattleView standings={slide.standings} finale={slide.finale} />;
    case 'proof_board':
      return <ProofBoardView game={slide.game} final={slide.final} />;
    case 'game_question':
      return <GameQuestionView game={slide.game} question={slide.question} result={slide.result} />;
    case 'game_reveal':
      return <GameRevealView game={slide.game} question={slide.question} result={slide.result} />;
    case 'game_board':
      return <GameBoardView game={slide.game} rows={slide.rows} final={slide.final} />;
    case 'counts':
      return (
        <>
          <p className="font-display text-6xl">Celebrating with us</p>
          <ul className="mt-12 space-y-8">
            {slide.rows.map((row) => (
              <li key={row.event.id} className="text-4xl">
                <span className="font-display text-7xl text-accent tabular-nums">{row.total}</span>
                <span className="ml-6">
                  {row.total === 1 ? 'guest' : 'guests'} at {row.event.name}
                </span>
              </li>
            ))}
          </ul>
        </>
      );
  }
}
