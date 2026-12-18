import { getSupabase, type Surface } from '@/lib/supabase';
import { parseSide, toStandings, type MySide, type Side, type SideRule, type Standings } from './lib/battle';

/**
 * Bride vs Groom reads and writes. Every call passes through a definer RPC that checks who is asking:
 * a guest may only read the standings of their own project and pick their own side once, a TV may only
 * read, and only an HQ editor may switch the battle on and off.
 */

export async function fetchSideStandings(surface: Surface, projectId: string): Promise<Standings> {
  const { data, error } = await getSupabase(surface).rpc('side_standings', { p_project: projectId });
  if (error) throw error;
  return toStandings(data);
}

/** The guest's own side: where it came from, and whether they may still choose it. */
export async function fetchMyGameSide(): Promise<MySide> {
  const { data, error } = await getSupabase('guest').rpc('my_game_side');
  if (error) throw error;
  const row = data[0];
  if (!row) return { side: null, source: null, canChoose: false };
  const source: MySide['source'] = row.source === 'household' || row.source === 'hq' || row.source === 'guest' ? row.source : null;
  return { side: parseSide(row.side), source, canChoose: row.can_choose };
}

/** One-time pick. The database refuses it once a side is set (household, HQ or an earlier pick). */
export async function setMyGameSide(side: Side): Promise<void> {
  const { error } = await getSupabase('guest').rpc('set_my_guest_side', { p_side: side });
  if (error) throw error;
}

export interface BattleSettings {
  on: boolean;
  rule: SideRule;
  /** true declares (or keeps) the winner; false ends the finale. */
  finale: boolean;
}

export async function setSideBattle(projectId: string, settings: BattleSettings): Promise<void> {
  const { error } = await getSupabase('hq').rpc('set_side_battle', {
    p_project: projectId,
    p_on: settings.on,
    p_rule: settings.rule,
    p_finale: settings.finale,
  });
  if (error) throw error;
}
