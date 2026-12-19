import { useEffect } from 'react';
import { ErrorLine, Loading, Section } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { useAction, useAsync } from '@/lib/useAsync';
import { fetchSideStandings, setSideBattle } from './battle-rpc';
import { leader, parseRule, RULE_LABEL, SIDE_LABEL, SIDES, type SideRule } from './lib/battle';
import { TugBar, WinnerCard } from './TugBar';

const POLL_MS = 10_000;

/**
 * Bride Side vs Groom Side for HQ: switch the battle on, choose how a winner is decided, watch the numbers
 * and declare the winner for the guests' phones and the TV wall. Viewers see the numbers and no controls.
 */
export function TeamBattle({ onChanged }: { onChanged?: () => void }) {
  const { projectId, role } = useHqProject();
  const standings = useAsync(() => fetchSideStandings('hq', projectId), [projectId]);
  const { run, pending, error } = useAction();
  const { reload } = standings;

  useEffect(() => {
    const id = window.setInterval(reload, POLL_MS);
    return () => window.clearInterval(id);
  }, [reload]);

  const data = standings.data;

  async function save(next: { on: boolean; rule: SideRule; finale: boolean }) {
    const done = await run(async () => {
      await setSideBattle(projectId, next);
      return true;
    });
    if (done) {
      reload();
      onChanged?.();
    }
  }

  const ahead = data ? leader(data, data.rule) : null;
  const declared = data?.finaleAt != null;
  const players = data ? data.bride.players + data.groom.players : 0;

  return (
    <Section
      title="Team battle: Bride Side vs Groom Side"
      actions={
        data ? (
          <span className={data.on ? 'text-ok' : 'text-muted'}>{data.on ? (declared ? 'Winner declared' : 'On') : 'Off'}</span>
        ) : null
      }
    >
      <ErrorLine message={standings.error ?? error} />
      {!data ? (
        standings.loading ? <Loading what="the battle" /> : null
      ) : (
        <div className="space-y-3">
          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
            <div className="space-y-2">
              <p className="text-muted">
                Guests are placed by their household’s side, by you under Guests, or by their own one-time pick. Only closed trivia questions and proofs you approved score; polls never do.
              </p>
              {role.canEdit ? (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className={data.on ? hqButtonQuiet : hqButtonPrimary}
                    disabled={pending}
                    onClick={() => void save({ on: !data.on, rule: data.rule, finale: false })}
                  >
                    {data.on ? 'Turn the battle off' : 'Start the battle'}
                  </button>
                  <label className="flex items-center gap-1.5">
                    <span className="text-muted">Winner is decided by</span>
                    <select
                      className={`${hqInput} w-auto!`}
                      aria-label="Winner rule"
                      value={data.rule}
                      disabled={pending}
                      onChange={(e) => void save({ on: data.on, rule: parseRule(e.target.value), finale: declared })}
                    >
                      {(['total', 'average'] as const).map((rule) => <option key={rule} value={rule}>{RULE_LABEL[rule]}</option>)}
                    </select>
                  </label>
                </div>
              ) : (
                <p className="text-muted">
                  {data.on ? 'The battle is on.' : 'The battle is off.'} Winner decided by {RULE_LABEL[data.rule].toLowerCase()}. Only editors can change this.
                </p>
              )}
              {role.canEdit && data.on ? (
                <div className="flex flex-wrap items-center gap-2">
                  {declared ? (
                    <button type="button" className={hqButtonQuiet} disabled={pending} onClick={() => void save({ on: true, rule: data.rule, finale: false })}>
                      End the finale
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={hqButtonPrimary}
                      disabled={pending || ahead === null}
                      title={ahead === null ? 'Nobody has scored yet' : 'Shows the winner on guests’ phones and takes over the TV wall'}
                      onClick={() => void save({ on: true, rule: data.rule, finale: true })}
                    >
                      Declare winner
                    </button>
                  )}
                  <span className="text-muted">{declared ? 'Guests and the wall show the winner.' : 'Shows the winner to guests and on the wall.'}</span>
                </div>
              ) : null}
              {!data.on ? <p className="text-warn-text">While the battle is off, guests see no standings and can’t pick a side. Side rounds can still be played by guests already placed on that side.</p> : null}
            </div>

            <div className="space-y-2">
              <TugBar standings={data} rule={data.rule} size="hq" />
              <table className="w-full tabular-nums">
                <thead>
                  <tr className="text-left text-muted">
                    <th className="py-0.5 font-normal">Side</th>
                    <th className="py-0.5 text-right font-normal">Total</th>
                    <th className="py-0.5 text-right font-normal">Players</th>
                    <th className="py-0.5 text-right font-normal">Average</th>
                  </tr>
                </thead>
                <tbody>
                  {SIDES.map((side) => {
                    const row = data[side];
                    return (
                      <tr key={side} className="h-7 border-t border-line">
                        <td className={side === 'bride' ? 'text-bride' : 'text-groom'}>{SIDE_LABEL[side]}</td>
                        <td className="text-right">{row.total}</td>
                        <td className="text-right">{row.players}</td>
                        <td className="text-right">{row.average}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p>
                {players === 0 ? (
                  <span className="text-muted">Nobody has scored yet.</span>
                ) : declared ? (
                  <WinnerCard who={ahead} size="hq" />
                ) : (
                  <span>
                    Leading now: <strong>{ahead === 'draw' ? 'level, a draw' : ahead ? SIDE_LABEL[ahead] : '—'}</strong>
                    <span className="text-muted"> ({RULE_LABEL[data.rule].toLowerCase()})</span>
                  </span>
                )}
              </p>
            </div>
          </div>
        </div>
      )}
    </Section>
  );
}
