import { cardSquares, completedLines, highlighted } from '@/features/games/lib/bingo';
import type { BingoSize } from '@/features/games/lib/games';
import type { MyProof, PromptState } from '@/features/games/lib/proofs';
import type { ProofPrompt } from '@/features/games/proof-rpc';

/**
 * The guest's bingo card. A square's number is its place among ALL the game's prompts, and a guest
 * can only read prompts the family has opened, so the card appears once the whole card is open.
 * Squares light up from the guest's own approved proofs; the database decides the real standings.
 */
export function BingoCard({ prompts, size, states, proofs, urls, locked, onPick }: {
  prompts: readonly ProofPrompt[];
  size: BingoSize;
  states: ReadonlyMap<string, PromptState>;
  proofs: ReadonlyMap<string, MyProof>;
  urls: ReadonlyMap<string, string | null>;
  /** A round for the other side: the squares stay visible but can't be tapped. */
  locked: boolean;
  onPick: (prompt: ProofPrompt) => void;
}) {
  const squares = cardSquares(prompts, size);
  if (!squares) return <p className="mt-4 text-muted">Your card is being prepared. It will appear here when the family opens it.</p>;

  const approved = new Set<number>();
  squares.forEach((q, i) => {
    if (states.get(q.id) === 'approved') approved.add(i);
  });
  const lines = completedLines(size, approved);
  const lit = highlighted(size, approved);

  return (
    <div className="mt-4">
      {lines.length > 0 ? (
        <p role="status" className="mb-3 rounded-card bg-accent px-4 py-2 text-center font-display text-xl text-accent-fg">
          {lines.length === 1 ? 'Bingo! One line complete.' : `Bingo! ${lines.length} lines complete.`}
        </p>
      ) : null}
      <ul className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))` }}>
        {squares.map((q, i) => {
          const state = states.get(q.id) ?? 'empty';
          const proof = proofs.get(q.id);
          const url = proof ? (urls.get(proof.path) ?? null) : null;
          const canTry = state === 'empty' || state === 'rejected';
          return (
            <li key={q.id}>
              <button
                type="button"
                disabled={!canTry || locked}
                onClick={() => onPick(q)}
                aria-label={`${q.prompt}: ${stateWord(state)}${lit.has(i) ? ', part of a line' : ''}`}
                className={`relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-card border p-1 text-center leading-tight focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                  state === 'approved' ? (lit.has(i) ? 'border-accent bg-accent text-accent-fg' : 'border-ok bg-panel') : state === 'rejected' ? 'border-warn bg-bg' : state === 'empty' ? 'border-line bg-bg' : 'border-dashed border-line bg-panel'
                }`}
              >
                {url && state !== 'empty' ? <img src={url} alt="" className="absolute inset-0 size-full object-cover opacity-40" /> : null}
                <span className={`relative ${size === 5 ? 'text-xs' : 'text-sm'} [overflow-wrap:anywhere]`}>{q.prompt}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-sm text-muted">
        {locked ? 'You can watch this card fill up, but only its own side can take the photos.' : 'Tap a square to take its photo. A square counts once the family approves it.'}
      </p>
    </div>
  );
}

function stateWord(state: PromptState): string {
  switch (state) {
    case 'empty':
      return 'not found yet';
    case 'sending':
      return 'sending';
    case 'with_hosts':
      return 'with the family';
    case 'approved':
      return 'found';
    case 'rejected':
      return 'not quite, try again';
    case 'out_of_tries':
      return 'not this time';
  }
}
