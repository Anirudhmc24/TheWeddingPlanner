import { useState } from 'react';
import { setMyGameSide } from '@/features/games/battle-rpc';
import { aheadLine, TugBar, WinnerCard } from '@/features/games/TugBar';
import { leader, SECTION_LABEL, SECTIONS, SIDE_LABEL, SIDES, sideLockState, type MySide, type Section, type Side, type Standings } from '@/features/games/lib/battle';
import { useAction } from '@/lib/useAsync';
import { Card } from './ui/kit';

/**
 * Bride Side vs Groom Side for a guest: choose a side once, watch the tug-of-war, see the winner.
 * Rendered only while HQ has the battle switched on. Copy stays warm: this is a friendly rivalry.
 */
export function SideBattle({ standings, mine, onChanged }: { standings: Standings; mine: MySide; onChanged: () => void }) {
  if (!standings.on) return null;
  const lock = sideLockState(mine, true);
  const winner = standings.finaleAt ? leader(standings, standings.rule) : null;
  return (
    <div className="space-y-4">
      {lock === 'pick' ? <SidePicker onPicked={onChanged} /> : <MySideLine mine={mine} lock={lock} />}
      <Card>
        <h3 className="text-center font-display text-xl leading-snug">Bride Side vs Groom Side</h3>
        <div className="mt-4">
          <TugBar standings={standings} rule={standings.rule} />
        </div>
        <div className="mt-4">
          {standings.finaleAt ? <WinnerCard who={winner} /> : <p className="text-center">{aheadLine(standings)}</p>}
        </div>
      </Card>
    </div>
  );
}

function SidePicker({ onPicked }: { onPicked: () => void }) {
  const { run, pending, error } = useAction();
  const [problem, setProblem] = useState<string | null>(null);

  async function pick(side: Side) {
    setProblem(null);
    const sent = await run(async () => {
      try {
        await setMyGameSide(side);
        return true;
      } catch (e) {
        setProblem(pickMessage(e));
        return false;
      }
    });
    // A refused pick (already placed) still means this card is out of date.
    if (sent !== undefined) onPicked();
  }

  return (
    <Card>
      <h3 className="text-center font-display text-xl leading-snug">Pick your side</h3>
      <p className="mt-2 text-center text-muted text-pretty">Whose side of the family are you cheering for? You choose once, and it stays that way for the whole celebration.</p>
      <div className="mt-4 grid grid-cols-2 gap-3">
        {SIDES.map((side) => (
          <button
            key={side}
            type="button"
            disabled={pending}
            onClick={() => void pick(side)}
            className={`min-h-14 rounded-card border-2 px-3 py-2 font-display text-lg font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60 ${side === 'bride' ? 'border-bride text-bride' : 'border-groom text-groom'}`}
          >
            {SIDE_LABEL[side]}
          </button>
        ))}
      </div>
      {problem ?? error ? (
        <p role="alert" className="mt-3 text-center text-sm text-danger">
          {problem ?? 'That didn’t send. Check your connection and try again.'}
        </p>
      ) : null}
    </Card>
  );
}

function pickMessage(error: unknown): string {
  const code = typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : '';
  if (code === 'P0001') return 'Your side is already settled, so it can’t be changed.';
  return 'That didn’t send. Check your connection and try again.';
}

function MySideLine({ mine, lock }: { mine: MySide; lock: ReturnType<typeof sideLockState> }) {
  if (!mine.side) return null;
  const name = SIDE_LABEL[mine.side];
  const text =
    lock === 'locked-household'
      ? `You’re playing for the ${name}, your family’s side.`
      : lock === 'locked-hq'
        ? `The family has placed you on the ${name}.`
        : `You’re on the ${name} for the whole celebration.`;
  return (
    <p role="status" className={`rounded-card border-2 px-4 py-3 text-center ${mine.side === 'bride' ? 'border-bride' : 'border-groom'}`}>
      {text}
    </p>
  );
}

/** All / Bride Side / Groom Side. Every control is at least 44px tall and the three share the width. */
export function SectionPicker({ value, counts, onChange }: { value: Section; counts: Readonly<Record<Section, number>>; onChange: (next: Section) => void }) {
  return (
    <div role="group" aria-label="Show games for" className="grid grid-cols-3 gap-2">
      {SECTIONS.map((section) => (
        <button
          key={section}
          type="button"
          aria-pressed={value === section}
          onClick={() => onChange(section)}
          className={`min-h-11 rounded-card border px-1 text-sm font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
            value === section ? 'border-fg bg-fg text-bg' : 'border-line bg-bg text-fg'
          }`}
        >
          {SECTION_LABEL[section]}
          <span className="ml-1 tabular-nums opacity-70">{counts[section]}</span>
        </button>
      ))}
    </div>
  );
}
