import { isAlreadyUploaded } from '@/features/camera/lib/capture';
import { getSupabase } from '@/lib/supabase';
import { classifyProofError, proofFailureMessage, type ProofFailure, type ProofStatus, type ReviewPatch } from './lib/proofs';
import { fetchMyProofs } from './proof-rpc';
import type { PendingProof } from './proof-pending-store';

const BUCKET = 'event-media';
/** HQ gets signed links for 15 minutes, like every other private image (ARCHITECTURE 4.5). */
const SIGNED_SECONDS = 900;

export class ProofError extends Error {
  readonly failure: ProofFailure;
  constructor(failure: ProofFailure) {
    super(proofFailureMessage(failure));
    this.name = 'ProofError';
    this.failure = failure;
  }
}

/**
 * Sends one proof: the row first (the database checks the path, the size, that the prompt is open
 * and that this really is the guest), then the file. Safe to repeat on a bad connection:
 *  - no row yet            → insert it (a 23505 means it arrived on an earlier try)
 *  - our row, same path    → skip straight to the upload
 *  - our rejected row      → replace it with the next attempt (same row id, new object name)
 *  - any other row         → another phone already sent one for this prompt
 * An object that already arrived (409) counts as sent.
 */
export async function sendProof(proof: PendingProof): Promise<void> {
  const supabase = getSupabase('guest');
  const mine = (await fetchMyProofs([proof.gameId])).get(proof.questionId) ?? null;

  if (mine === null) {
    const { error } = await supabase.from('game_responses').insert({
      id: proof.id,
      project_id: proof.projectId,
      game_id: proof.gameId,
      question_id: proof.questionId,
      guest_id: proof.guestId,
      answer: {},
      proof_path: proof.path,
      proof_bytes: proof.bytes,
      share_on_wall: proof.share,
    });
    if (error) {
      const failure = classifyProofError(error);
      if (failure !== 'already_sent') throw new ProofError(failure);
    }
  } else if (mine.responseId === proof.id && mine.path === proof.path) {
    // already saved: only the upload is left
  } else if (mine.responseId === proof.id && mine.status === 'rejected' && mine.attempt === proof.attempt - 1) {
    const { error } = await supabase
      .from('game_responses')
      .update({ proof_path: proof.path, proof_bytes: proof.bytes, share_on_wall: proof.share })
      .eq('id', proof.id);
    if (error) throw new ProofError(classifyProofError(error));
  } else {
    throw new ProofError('already_sent');
  }

  const { error: uploadError } = await supabase.storage.from(BUCKET).upload(proof.path, proof.blob, { contentType: proof.mime, upsert: false });
  if (uploadError && !isAlreadyUploaded(uploadError)) throw uploadError;
}

export async function setProofShared(responseId: string, shared: boolean): Promise<void> {
  const { error } = await getSupabase('guest').from('game_responses').update({ share_on_wall: shared }).eq('id', responseId);
  if (error) throw new ProofError(classifyProofError(error));
}

// ---- HQ ---------------------------------------------------------------------------------------

export interface ReviewRow {
  id: string;
  gameId: string;
  questionId: string;
  prompt: string;
  promptPoints: number;
  guestName: string;
  status: ProofStatus;
  attempt: number;
  points: number;
  shared: boolean;
  featured: boolean;
  note: string | null;
  path: string;
  createdAt: string;
  reviewedAt: string | null;
}

/** The game's proofs, newest first. HQ already reads `guests`, so this is the full name. */
export async function fetchReviewRows(gameId: string): Promise<ReviewRow[]> {
  const { data, error } = await getSupabase('hq')
    .from('game_responses')
    .select(
      'id, game_id, question_id, proof_status, proof_attempt, proof_path, points_awarded, share_on_wall, featured, review_note, created_at, game_questions!game_responses_question_id_project_id_fkey(prompt, points), guests!game_responses_guest_id_project_id_fkey(full_name), game_proof_moderation(reviewed_at)',
    )
    .eq('game_id', gameId)
    .not('proof_status', 'is', null)
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) throw error;
  return data.flatMap((row) => {
    if (!row.proof_status || !row.proof_path || row.proof_attempt === null) return [];
    const moderation = Array.isArray(row.game_proof_moderation) ? row.game_proof_moderation[0] : row.game_proof_moderation;
    return [{
      id: row.id,
      gameId: row.game_id,
      questionId: row.question_id,
      prompt: row.game_questions?.prompt ?? 'Prompt',
      promptPoints: row.game_questions?.points ?? 0,
      guestName: row.guests?.full_name ?? 'Guest',
      status: row.proof_status,
      attempt: row.proof_attempt,
      points: row.points_awarded,
      shared: row.share_on_wall,
      featured: row.featured,
      note: row.review_note,
      path: row.proof_path,
      createdAt: row.created_at,
      reviewedAt: moderation?.reviewed_at ?? null,
    }];
  });
}

/** Waiting proofs per game, for the badge in the games list. */
export async function fetchWaitingCounts(projectId: string): Promise<Map<string, number>> {
  const { data, error } = await getSupabase('hq')
    .from('v_proof_queue_counts')
    .select('game_id, proofs')
    .eq('project_id', projectId)
    .eq('proof_status', 'pending');
  if (error) throw error;
  const counts = new Map<string, number>();
  for (const row of data) if (row.game_id && row.proofs !== null) counts.set(row.game_id, row.proofs);
  return counts;
}

/** path → signed URL; `null` means the file isn't in storage (the guest's upload never finished). */
export async function signProofs(paths: readonly string[]): Promise<Map<string, string | null>> {
  const result = new Map<string, string | null>();
  if (paths.length === 0) return result;
  const { data, error } = await getSupabase('hq').storage.from(BUCKET).createSignedUrls([...paths], SIGNED_SECONDS);
  if (error) throw error;
  for (const item of data) {
    if (item.path) result.set(item.path, item.error ? null : item.signedUrl);
  }
  return result;
}

/** The database stamps the reviewer and time, refuses an approval with no uploaded file, and caps points. */
export async function reviewProof(id: string, patch: ReviewPatch): Promise<void> {
  const { error } = await getSupabase('hq').from('game_responses').update(patch).eq('id', id).select('id').single();
  if (error) throw error;
}

/** Opens every prompt that hasn't been opened yet. Returns how many opened. */
export async function openAllPrompts(gameId: string): Promise<number> {
  const { data, error } = await getSupabase('hq').rpc('open_all_game_questions', { p_game: gameId });
  if (error) throw error;
  return data;
}

/** Calls `onChange` when any proof of the project is sent, replaced, reviewed or shared. HQ only: RLS keeps everyone else out. */
export function subscribeToProofs(projectId: string, onChange: () => void): () => void {
  const supabase = getSupabase('hq');
  const channel = supabase
    .channel(`hq-proofs-${projectId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'game_responses', filter: `project_id=eq.${projectId}` }, onChange)
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}
