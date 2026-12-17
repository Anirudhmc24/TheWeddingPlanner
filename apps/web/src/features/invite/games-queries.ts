import { getSupabase } from '@/lib/supabase';
import type { MyAnswer } from './lib/games';

/** The guest's own answers across the given games. Correctness is null until each question closes. */
export async function fetchMyAnswers(gameIds: readonly string[]): Promise<Map<string, MyAnswer>> {
  const supabase = getSupabase('guest');
  const answers = new Map<string, MyAnswer>();
  const lists = await Promise.all(
    gameIds.map(async (gameId) => {
      const { data, error } = await supabase.rpc('my_game_answers', { p_game: gameId });
      if (error) throw error;
      return data;
    }),
  );
  for (const row of lists.flat()) {
    // The generated types call these non-null; the database returns null while the question is open.
    const isCorrect: boolean | null = row.is_correct;
    const points: number | null = row.points_awarded;
    answers.set(row.question_id, { questionId: row.question_id, chosen: row.chosen_option, isCorrect, points });
  }
  return answers;
}

/**
 * Sends one answer. The database computes correctness and points; the guest can't read
 * the row back (no SELECT policy), so nothing is selected here.
 */
export async function submitAnswer(input: { projectId: string; gameId: string; questionId: string; guestId: string; option: number }): Promise<void> {
  const { error } = await getSupabase('guest').from('game_responses').insert({
    project_id: input.projectId,
    game_id: input.gameId,
    question_id: input.questionId,
    guest_id: input.guestId,
    answer: { option: input.option },
  });
  if (error) throw error;
}

/** True when at least one game is live for this guest (Home shows a nudge). */
export async function hasLiveGame(projectId: string): Promise<boolean> {
  const { data, error } = await getSupabase('guest').from('games').select('id').eq('project_id', projectId).eq('status', 'live').limit(1);
  if (error) throw error;
  return data.length > 0;
}
