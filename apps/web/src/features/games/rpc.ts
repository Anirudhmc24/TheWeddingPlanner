import { getSupabase, type Surface } from '@/lib/supabase';
import { parseSideScope } from './lib/battle';
import { groupResults, isPlayableKind, parseOptions, toLeaderRows, type LeaderRow, type QuestionResult } from './lib/games';
import type { VisibleGame, WallGame } from './lib/wall';

/**
 * The read RPCs are shared by HQ, guests and the TV. Each surface passes its own isolated
 * client, and the database decides what that identity may see (trivia answers stay hidden
 * until a question closes; the leaderboard has wall-safe names and no ids).
 */
export async function fetchGameResults(surface: Surface, gameId: string): Promise<Map<string, QuestionResult>> {
  const { data, error } = await getSupabase(surface).rpc('game_question_results', { p_game: gameId });
  if (error) throw error;
  return groupResults(data);
}

export async function fetchGameLeaderboard(surface: Surface, gameId: string, limit = 10): Promise<LeaderRow[]> {
  const { data, error } = await getSupabase(surface).rpc('game_leaderboard', { p_game: gameId, p_limit: limit });
  if (error) throw error;
  return toLeaderRows(data);
}

/** Calls `onChange` when a game or question this surface may read changes. Returns the unsubscribe function. */
export function subscribeToGames(surface: Surface, projectId: string, onChange: () => void): () => void {
  const supabase = getSupabase(surface);
  const filter = `project_id=eq.${projectId}`;
  const channel = supabase
    .channel(`${surface}-games-${projectId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'games', filter }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'game_questions', filter }, onChange)
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}

/**
 * The games this identity may read (RLS: non-draft, scoped to events it can see, and for the
 * wall only `show_on_wall`), each with the questions that have been opened so far.
 */
export async function fetchVisibleGames(surface: Surface, projectId: string): Promise<VisibleGame[]> {
  const supabase = getSupabase(surface);
  const games = await supabase
    .from('games')
    .select('id, title, kind, status, current_question_id, updated_at, side_scope')
    .eq('project_id', projectId)
    .order('created_at');
  if (games.error) throw games.error;
  const playable = games.data.filter((g) => isPlayableKind(g.kind));
  if (playable.length === 0) return [];
  const questions = await supabase
    .from('game_questions')
    .select('id, game_id, prompt, options, points, sort, opens_at, closes_at')
    .in('game_id', playable.map((g) => g.id))
    .order('sort')
    .order('id');
  if (questions.error) throw questions.error;
  return playable.flatMap((g) =>
    isPlayableKind(g.kind)
      ? [{
          id: g.id,
          title: g.title,
          kind: g.kind,
          status: g.status,
          currentQuestionId: g.current_question_id,
          updatedAt: g.updated_at,
          sideScope: parseSideScope(g.side_scope),
          questions: questions.data.flatMap((q) =>
            q.game_id === g.id && q.opens_at
              ? [{ id: q.id, prompt: q.prompt, options: parseOptions(q.options), points: q.points, sort: q.sort, opens_at: q.opens_at, closes_at: q.closes_at }]
              : [],
          ),
        }]
      : [],
  );
}

/** Visible games plus what the database lets this identity know about them (results, standings). */
export async function fetchGameBundle(surface: Surface, projectId: string): Promise<WallGame[]> {
  const games = await fetchVisibleGames(surface, projectId);
  return Promise.all(
    games.map(async (game) => {
      const [results, leaderboard] = await Promise.all([
        game.questions.length > 0 ? fetchGameResults(surface, game.id) : Promise.resolve(new Map<string, QuestionResult>()),
        game.kind === 'trivia' && game.questions.some((q) => q.closes_at) ? fetchGameLeaderboard(surface, game.id, 10) : Promise.resolve<LeaderRow[]>([]),
      ]);
      return { ...game, results, leaderboard };
    }),
  );
}
