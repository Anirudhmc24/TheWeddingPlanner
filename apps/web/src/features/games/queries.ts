import { getSupabase } from '@/lib/supabase';
import type { Json, Tables, TablesInsert } from '@/types/database';
import type { SideScope } from './lib/battle';
import type { GameKind } from './lib/games';

export type GameRow = Tables<'games'>;
export type QuestionRow = Tables<'game_questions'>;

export async function listGames(projectId: string): Promise<GameRow[]> {
  const { data, error } = await getSupabase('hq')
    .from('games')
    .select('*')
    .eq('project_id', projectId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}

export interface GameForm {
  title: string;
  kind: GameKind;
  eventId: string | null;
  showOnWall: boolean;
  /** 'both' = head-to-head; a side tag makes the round playable by that side only. */
  sideScope: SideScope;
  /** Bingo's card size and line bonus; `{}` for every other kind. */
  config: { [key: string]: Json | undefined };
}

/** Inserts a draft when `id` is null, otherwise updates that row. Returns the row id. */
export async function saveGame(id: string | null, projectId: string, form: GameForm): Promise<string> {
  const table = getSupabase('hq').from('games');
  const fields = { title: form.title, event_id: form.eventId, show_on_wall: form.showOnWall, side_scope: form.sideScope, config: form.config };
  const { data, error } = id
    ? await table.update(fields).eq('id', id).select('id').single()
    : await table.insert({ ...fields, project_id: projectId, kind: form.kind }).select('id').single();
  if (error) throw error;
  return data.id;
}

export async function setGameStatus(id: string, status: GameRow['status']): Promise<void> {
  const { error } = await getSupabase('hq').from('games').update({ status, updated_at: new Date().toISOString() }).eq('id', id).select('id').single();
  if (error) throw error;
}

export async function deleteGame(id: string): Promise<void> {
  const { error } = await getSupabase('hq').from('games').delete().eq('id', id);
  if (error) throw error;
}

export async function listQuestions(gameId: string): Promise<QuestionRow[]> {
  const { data, error } = await getSupabase('hq').from('game_questions').select('*').eq('game_id', gameId).order('sort').order('id');
  if (error) throw error;
  return data;
}

export interface QuestionFields {
  prompt: string;
  options: string[];
  points: number;
}

/** Inserts when `id` is null (appended after `sort`), otherwise updates that row. Returns the row id. */
export async function saveQuestion(id: string | null, projectId: string, gameId: string, fields: QuestionFields, sort: number): Promise<string> {
  const table = getSupabase('hq').from('game_questions');
  const { data, error } = id
    ? await table.update(fields).eq('id', id).select('id').single()
    : await table.insert({ ...fields, project_id: projectId, game_id: gameId, sort } satisfies TablesInsert<'game_questions'>).select('id').single();
  if (error) throw error;
  return data.id;
}

export async function deleteQuestion(id: string): Promise<void> {
  const { error } = await getSupabase('hq').from('game_questions').delete().eq('id', id);
  if (error) throw error;
}

/** The database clock stamps opens_at/closes_at and closes any other open question of the game. */
export async function openQuestion(id: string): Promise<void> {
  const { error } = await getSupabase('hq').rpc('open_game_question', { p_question: id });
  if (error) throw error;
}

export async function closeQuestion(id: string): Promise<void> {
  const { error } = await getSupabase('hq').rpc('close_game_question', { p_question: id });
  if (error) throw error;
}

/** Calls `onChange` when a guest answer arrives. HQ is the only surface allowed to listen to responses. */
export function subscribeToResponses(projectId: string, onChange: () => void): () => void {
  const supabase = getSupabase('hq');
  const channel = supabase
    .channel(`hq-game-responses-${projectId}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'game_responses', filter: `project_id=eq.${projectId}` }, onChange)
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}
