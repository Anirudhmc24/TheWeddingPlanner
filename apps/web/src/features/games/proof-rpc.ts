import { getSupabase, type Surface } from '@/lib/supabase';
import { parseSide, parseSideScope, type Side, type SideScope } from './lib/battle';
import { fetchGameLeaderboard } from './rpc';
import { bingoSize, isProofKind, lineBonus, type BingoSize, type GameStatus, type LeaderRow, type ProofKind } from './lib/games';
import type { MyProof } from './lib/proofs';

/**
 * Hunt and bingo reads shared by the guest's phone and the TV. Each surface passes its own isolated
 * client and the database decides what that identity may see: a prompt only once HQ opened it, a
 * game only for an event the reader can see, standings with wall-safe names and no ids, and
 * standings that count APPROVED proofs only.
 */

export interface ProofPrompt {
  id: string;
  prompt: string;
  points: number;
  sort: number;
  opensAt: string;
  closesAt: string | null;
}

export interface BingoRow {
  rank: number;
  displayName: string;
  lines: number;
  isMe: boolean;
  side: Side | null;
}

export interface ProofGame {
  id: string;
  title: string;
  kind: ProofKind;
  status: GameStatus;
  eventId: string | null;
  size: BingoSize;
  lineBonus: number;
  updatedAt: string;
  sideScope: SideScope;
  prompts: ProofPrompt[];
  leaderboard: LeaderRow[];
  bingo: BingoRow[];
}

export async function fetchBingoLines(surface: Surface, gameId: string, limit = 10): Promise<BingoRow[]> {
  const { data, error } = await getSupabase(surface).rpc('game_bingo_lines', { p_game: gameId, p_limit: limit });
  if (error) throw error;
  return data.map((r) => ({ rank: Number(r.rank), displayName: r.display_name, lines: Number(r.lines), isMe: r.is_me, side: parseSide(r.side) }));
}

/** Every hunt and bingo game this identity may read, with its opened prompts and standings. */
export async function fetchProofGames(surface: Surface, projectId: string): Promise<ProofGame[]> {
  const supabase = getSupabase(surface);
  const games = await supabase
    .from('games')
    .select('id, title, kind, status, event_id, config, updated_at, side_scope')
    .eq('project_id', projectId)
    .in('kind', ['scavenger_hunt', 'bingo'])
    .order('created_at');
  if (games.error) throw games.error;
  if (games.data.length === 0) return [];
  const questions = await supabase
    .from('game_questions')
    .select('id, game_id, prompt, points, sort, opens_at, closes_at')
    .in('game_id', games.data.map((g) => g.id))
    .order('sort')
    .order('id');
  if (questions.error) throw questions.error;
  return Promise.all(
    games.data.flatMap((g) => {
      if (!isProofKind(g.kind)) return [];
      const kind = g.kind;
      const prompts = questions.data
        .filter((q) => q.game_id === g.id)
        .flatMap((q) => (q.opens_at ? [{ id: q.id, prompt: q.prompt, points: q.points, sort: q.sort, opensAt: q.opens_at, closesAt: q.closes_at }] : []));
      return [
        (async (): Promise<ProofGame> => {
          const [leaderboard, bingo] = await Promise.all([
            prompts.length > 0 ? fetchGameLeaderboard(surface, g.id, 10) : Promise.resolve<LeaderRow[]>([]),
            kind === 'bingo' && prompts.length > 0 ? fetchBingoLines(surface, g.id, 10) : Promise.resolve<BingoRow[]>([]),
          ]);
          return {
            id: g.id,
            title: g.title,
            kind,
            status: g.status,
            eventId: g.event_id,
            size: bingoSize(g.config),
            lineBonus: lineBonus(g.config),
            updatedAt: g.updated_at,
            sideScope: parseSideScope(g.side_scope),
            prompts,
            leaderboard,
            bingo,
          };
        })(),
      ];
    }),
  );
}

/** The guest's own proofs across the given games, keyed by prompt. Points and notes are null until decided. */
export async function fetchMyProofs(gameIds: readonly string[]): Promise<Map<string, MyProof>> {
  const supabase = getSupabase('guest');
  const lists = await Promise.all(
    gameIds.map(async (gameId) => {
      const { data, error } = await supabase.rpc('my_game_proofs', { p_game: gameId });
      if (error) throw error;
      return data;
    }),
  );
  const proofs = new Map<string, MyProof>();
  for (const row of lists.flat()) {
    // The generated types call these non-null; the database returns null until a proof is decided.
    const points: number | null = row.points;
    const note: string | null = row.review_note;
    proofs.set(row.question_id, {
      questionId: row.question_id,
      responseId: row.response_id,
      path: row.proof_path,
      attempt: row.attempt,
      status: row.status,
      points,
      note,
      shared: row.share_on_wall,
      uploaded: row.uploaded,
    });
  }
  return proofs;
}

/**
 * Calls `onChange` when one of the guest's own proof rows changes (the guest_proof_read policy lets
 * Realtime deliver exactly those). Only a signal to refetch; the 15 s poll covers a missed event.
 */
export function subscribeToMyProofs(guestId: string, onChange: () => void): () => void {
  const supabase = getSupabase('guest');
  const channel = supabase
    .channel(`guest-proofs-${guestId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'game_responses', filter: `guest_id=eq.${guestId}` }, onChange)
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}
