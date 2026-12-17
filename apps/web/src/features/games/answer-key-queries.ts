import { getSupabase } from '@/lib/supabase';

/**
 * 🔒 Correct answers live in game_answer_keys, an INTERNAL-tier table. Family and client
 * admins can build questions but never read or write keys, so every function here takes
 * `enabled` (= canSeeCosts(role), i.e. internal staff) and returns or throws BEFORE creating
 * a request when it is false. RLS is the real gate; this keeps the UI from asking at all.
 */
export async function loadAnswerKeys(enabled: boolean, projectId: string): Promise<Map<string, number>> {
  if (!enabled) return new Map();
  const { data, error } = await getSupabase('hq').from('game_answer_keys').select('question_id, correct_option').eq('project_id', projectId);
  if (error) throw error;
  const keys = new Map<string, number>();
  for (const row of data) if (row.correct_option !== null) keys.set(row.question_id, row.correct_option);
  return keys;
}

/** `correct` null clears the key (the question then scores nothing). */
export async function saveAnswerKey(enabled: boolean, projectId: string, questionId: string, correct: number | null): Promise<void> {
  if (!enabled) throw new Error('Not allowed');
  const { error } = await getSupabase('hq')
    .from('game_answer_keys')
    .upsert({ question_id: questionId, project_id: projectId, correct_option: correct }, { onConflict: 'question_id' });
  if (error) throw error;
}
