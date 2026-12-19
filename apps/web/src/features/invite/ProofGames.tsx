import { useEffect, useRef, useState } from 'react';
import { useSignedUrls } from '@/features/camera/useSignedUrls';
import { encodeFile } from '@/features/camera/encode';
import { cardSquares } from '@/features/games/lib/bingo';
import { canPlay, SIDE_LABEL, type Side } from '@/features/games/lib/battle';
import { SideBadge } from '@/features/games/SideBadge';
import {
  canResubmit,
  promptState,
  proofPath,
  retryLine,
  stateView,
  type MyProof,
  type PromptState,
} from '@/features/games/lib/proofs';
import { flushProofOutbox } from '@/features/games/proof-outbox';
import { putPendingProof, deletePendingProof, listPendingProofs, type PendingProof } from '@/features/games/proof-pending-store';
import { ProofError, sendProof } from '@/features/games/proof-queries';
import { fetchMyProofs, subscribeToMyProofs, type ProofGame, type ProofPrompt } from '@/features/games/proof-rpc';
import { useLiveData } from '@/features/games/useLiveData';
import { BingoCard } from './BingoCard';
import { useInvite } from './InviteContext';
import { Leaderboard } from './Leaderboard';
import { Card } from './ui/kit';
import { guestButton, guestButtonQuiet } from './ui/styles';

const POLL_MS = 15_000;

interface Draft {
  prompt: ProofPrompt;
  previous: MyProof | null;
  blob: Blob;
  previewUrl: string;
  mime: 'image/webp' | 'image/jpeg';
  ext: 'webp' | 'jpg';
}

function isClosed(prompt: ProofPrompt, now: number): boolean {
  return prompt.closesAt !== null && Date.parse(prompt.closesAt) <= now;
}

/** The guest's hunt and bingo cards: take a photo for each prompt; the family decides what counts. */
export function ProofGames({ games, mySide }: { games: readonly ProofGame[]; mySide: Side | null }) {
  const { claim, project } = useInvite();
  const ids = games.map((g) => g.id);
  const [notice, setNotice] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [sending, setSending] = useState(false);
  const [share, setShare] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const firstSeen = useRef(new Map<string, number>());

  const live = useLiveData(
    async () => {
      // Anything still on this phone goes first, so the list below already reflects it.
      const message = await flushProofOutbox(claim.guestId);
      if (message) setNotice(message);
      const [proofs, waiting] = await Promise.all([fetchMyProofs(ids), listPendingProofs(claim.guestId)]);
      return { proofs, waiting: new Set(waiting.map((w) => w.questionId)) };
    },
    (onChange) => subscribeToMyProofs(claim.guestId, onChange),
    POLL_MS,
    [claim.guestId, ids.join(',')],
  );

  const proofs = live.data?.proofs ?? new Map<string, MyProof>();
  const waiting = live.data?.waiting ?? new Set<string>();
  const now = Date.now();
  // my_game_proofs has no timestamp, so "when did we first see it" stands in for the short-retry window.
  const items = [...proofs.values()].map((p) => {
    if (!firstSeen.current.has(p.path)) firstSeen.current.set(p.path, Date.now());
    return { path: p.path, viewableAtMs: firstSeen.current.get(p.path) ?? Date.now() };
  });
  const urls = useSignedUrls(items);

  useEffect(() => {
    return () => {
      if (draft) URL.revokeObjectURL(draft.previewUrl);
    };
  }, [draft]);

  async function picked(prompt: ProofPrompt, file: File) {
    setProblem(null);
    try {
      // Redrawing on a canvas keeps only the pixels: EXIF and GPS never leave the phone.
      const shot = await encodeFile(file);
      setShare(false);
      setDraft({ prompt, previous: proofs.get(prompt.id) ?? null, blob: shot.blob, previewUrl: URL.createObjectURL(shot.blob), mime: shot.type.mime, ext: shot.type.ext });
    } catch {
      setProblem('We couldn’t read that photo. Please try another.');
    }
  }

  async function keep(game: ProofGame) {
    if (!draft || !game.eventId) return;
    const previous = draft.previous;
    const id = previous?.responseId ?? crypto.randomUUID();
    const attempt = previous ? previous.attempt + 1 : 1;
    const item: PendingProof = {
      id,
      guestId: claim.guestId,
      projectId: project.id,
      eventId: game.eventId,
      gameId: game.id,
      questionId: draft.prompt.id,
      attempt,
      path: proofPath(project.id, game.eventId, claim.guestId, id, attempt, draft.ext),
      mime: draft.mime,
      bytes: draft.blob.size,
      share,
      blob: draft.blob,
      createdAt: new Date().toISOString(),
    };
    setSending(true);
    setProblem(null);
    try {
      // Saved on the phone first: if the connection drops, the same id is sent again later.
      await putPendingProof(item);
      setDraft(null);
      try {
        await sendProof(item);
        await deletePendingProof(id);
        setNotice('Sent to the family. We’ll tell you when they’ve had a look.');
      } catch (error) {
        if (error instanceof ProofError && error.failure !== 'other') {
          await deletePendingProof(id);
          setNotice(error.message);
        } else {
          setNotice('Saved on your phone. We’ll send it as soon as the connection is back.');
        }
      }
    } catch {
      setProblem('We couldn’t save that on your phone. Please try again.');
    } finally {
      setSending(false);
      live.refresh();
    }
  }

  const draftGame = draft ? games.find((g) => g.prompts.some((p) => p.id === draft.prompt.id)) : undefined;

  return (
    <>
      {notice ? (
        <p role="status" className="rounded-card border border-line bg-panel px-4 py-3 text-center">{notice}</p>
      ) : null}
      {games.map((game) => (
        <ProofGameCard key={game.id} game={game} mySide={mySide} proofs={proofs} waiting={waiting} urls={urls} now={now} onPick={picked} />
      ))}
      {draft && draftGame ? (
        <div role="dialog" aria-modal="true" aria-label="Send your photo" className="fixed inset-0 z-50 flex items-end bg-fg/40">
          <div className="max-h-full w-full space-y-4 overflow-y-auto rounded-t-card bg-panel p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            <p className="font-display text-xl leading-snug">{draft.prompt.prompt}</p>
            <img src={draft.previewUrl} alt="Your photo" className="max-h-[50vh] w-full rounded-card object-contain" />
            <label className="flex items-start gap-3">
              <input type="checkbox" className="mt-1 size-5" checked={share} onChange={(e) => setShare(e.target.checked)} />
              <span>Happy for this to appear on the big screen if the family picks it.</span>
            </label>
            {problem ? <p role="alert" className="text-danger">{problem}</p> : null}
            <div className="flex gap-3">
              <button type="button" className={`${guestButton} flex-1`} disabled={sending} onClick={() => void keep(draftGame)}>
                {sending ? 'Sending…' : 'Send it'}
              </button>
              <button type="button" className={guestButtonQuiet} disabled={sending} onClick={() => setDraft(null)}>Retake</button>
            </div>
          </div>
        </div>
      ) : null}
      {problem && !draft ? <p role="alert" className="text-center text-danger">{problem}</p> : null}
    </>
  );
}

function ProofGameCard({ game, mySide, proofs, waiting, urls, now, onPick }: {
  game: ProofGame;
  mySide: Side | null;
  proofs: ReadonlyMap<string, MyProof>;
  waiting: ReadonlySet<string>;
  urls: ReadonlyMap<string, string | null>;
  now: number;
  onPick: (prompt: ProofPrompt, file: File) => void;
}) {
  const bingo = game.kind === 'bingo';
  const mayPlay = canPlay(game.sideScope, mySide);
  const playable = game.status === 'live' && mayPlay;
  const states = new Map<string, PromptState>(game.prompts.map((p) => [p.id, promptState(proofs.get(p.id) ?? null, waiting.has(p.id))]));
  const inputRef = useRef<HTMLInputElement>(null);
  const [target, setTarget] = useState<ProofPrompt | null>(null);

  function choose(prompt: ProofPrompt) {
    if (!playable || isClosed(prompt, now)) return;
    setTarget(prompt);
    inputRef.current?.click();
  }

  const squares = bingo ? cardSquares(game.prompts, game.size) : null;
  const total = bingo ? (squares?.length ?? 0) : game.prompts.length;
  const found = [...states.entries()].filter(([id, s]) => s === 'approved' && (!squares || squares.some((q) => q.id === id))).length;

  return (
    <Card>
      <p className="text-sm text-muted">
        {bingo ? 'Photo bingo' : 'Scavenger hunt'}
        {game.status === 'paused' ? ' · paused' : game.status === 'ended' ? ' · finished' : ''}
        {game.sideScope !== 'both' ? ` · ${SIDE_LABEL[game.sideScope]} round` : ''}
      </p>
      <h3 className="mt-1 font-display text-2xl leading-snug">{game.title}</h3>
      {!mayPlay && game.sideScope !== 'both' ? (
        <p role="note" className="mt-2 rounded-card border border-line bg-bg px-3 py-2 text-sm">
          This round is for the {SIDE_LABEL[game.sideScope]}. Cheer them on from here.
        </p>
      ) : null}
      {total > 0 ? <p className="mt-1 text-sm text-muted">Found {found} of {total}</p> : null}

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file && target) onPick(target, file);
        }}
      />

      {game.prompts.length === 0 ? (
        <p className="mt-4 text-muted">{game.status === 'ended' ? 'Thanks for playing!' : 'The family hasn’t opened the first one yet. Keep this page open.'}</p>
      ) : bingo ? (
        <BingoCard prompts={game.prompts} size={game.size} states={states} proofs={proofs} urls={urls} locked={!mayPlay} onPick={choose} />
      ) : (
        <ul className="mt-4 divide-y divide-line">
          {game.prompts.map((p) => (
            <PromptRow key={p.id} prompt={p} proof={proofs.get(p.id) ?? null} state={states.get(p.id) ?? 'empty'} url={urls.get(proofs.get(p.id)?.path ?? '') ?? null} canTry={playable && !isClosed(p, now)} onPick={() => choose(p)} />
          ))}
        </ul>
      )}

      {bingo && game.bingo.length > 0 ? (
        <div className="mt-6 border-t border-line pt-4">
          <h4 className="font-display text-lg">Lines so far</h4>
          <ol className="mt-2 divide-y divide-line">
            {game.bingo.map((row) => (
              <li key={`${row.rank}-${row.displayName}-${row.isMe ? 'me' : ''}`} className={`flex justify-between gap-3 py-2 ${row.isMe ? 'font-medium text-accent' : ''}`}>
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="[overflow-wrap:anywhere]">{row.rank}. {row.displayName}</span>
                  <SideBadge side={row.side} />
                </span>
                <span className="tabular-nums">{row.lines} {row.lines === 1 ? 'line' : 'lines'}</span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      {game.leaderboard.length > 0 ? <Leaderboard rows={game.leaderboard} /> : null}
    </Card>
  );
}

function PromptRow({ prompt, proof, state, url, canTry, onPick }: {
  prompt: ProofPrompt;
  proof: MyProof | null;
  state: PromptState;
  url: string | null;
  canTry: boolean;
  onPick: () => void;
}) {
  const view = stateView(state, proof);
  const tone = view.tone === 'ok' ? 'text-ok' : view.tone === 'warn' ? 'text-warn-text' : 'text-muted';
  const retry = state === 'rejected' && proof && canResubmit(proof.status, proof.attempt);
  return (
    <li className="flex gap-3 py-3">
      {url && state !== 'empty' ? <img src={url} alt="" className="size-16 shrink-0 rounded-card object-cover" loading="lazy" /> : null}
      <div className="min-w-0 flex-1">
        <p className="font-display text-lg leading-snug [overflow-wrap:anywhere]">{prompt.prompt}</p>
        <p className="text-sm">
          <span className={tone}>{view.label}</span>
          {prompt.points > 0 && state !== 'approved' ? <span className="text-muted"> · worth {prompt.points}</span> : null}
        </p>
        {proof?.note && (state === 'rejected' || state === 'out_of_tries') ? <p className="mt-1 text-sm [overflow-wrap:anywhere]">“{proof.note}”</p> : null}
        {canTry && (state === 'empty' || retry) ? (
          <button type="button" className={`${guestButtonQuiet} mt-2`} onClick={onPick}>
            {retry && proof ? retryLine(proof.attempt) : 'Take a photo'}
          </button>
        ) : null}
      </div>
    </li>
  );
}
