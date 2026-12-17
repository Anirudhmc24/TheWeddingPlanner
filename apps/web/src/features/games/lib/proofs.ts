import type { CaptureExt } from '@/features/camera/lib/capture';
import type { Database } from '@/types/database';

/** Pure rules for hunt and bingo photo proofs: storage path, attempts, what a database error means, review math. */

export type ProofStatus = Database['public']['Enums']['proof_status'];

/** One photo, plus two replacements after a rejection (the database allows attempt 1..3). */
export const MAX_ATTEMPTS = 3;

/**
 * `{project}/{event}/proof/{guest}/{response}-{attempt}.{ext}`: the contract 022 and 023 enforce.
 * A replacement is a NEW object name (Storage has no overwrite), so the attempt is part of it.
 */
export function proofPath(projectId: string, eventId: string, guestId: string, responseId: string, attempt: number, ext: CaptureExt): string {
  return `${projectId}/${eventId}/proof/${guestId}/${responseId}-${attempt}.${ext}`;
}

export function attemptsLeft(attempt: number): number {
  return Math.max(0, MAX_ATTEMPTS - attempt);
}

/** Only a rejected proof can be replaced, and only while attempts remain. */
export function canResubmit(status: ProofStatus, attempt: number): boolean {
  return status === 'rejected' && attempt < MAX_ATTEMPTS;
}

/** One row of my_game_proofs(). The database sends null points / note where the generated types say otherwise. */
export interface MyProof {
  questionId: string;
  responseId: string;
  path: string;
  attempt: number;
  status: ProofStatus;
  /** null until approved. */
  points: number | null;
  /** The reviewer's note once decided. */
  note: string | null;
  shared: boolean;
  /** The file has arrived in storage. */
  uploaded: boolean;
}

export type PromptState = 'empty' | 'sending' | 'with_hosts' | 'approved' | 'rejected' | 'out_of_tries';

/** What one prompt looks like to the guest: what is still waiting on the phone first, then the server row. */
export function promptState(proof: MyProof | null, waitingOnPhone: boolean): PromptState {
  if (waitingOnPhone) return 'sending';
  if (!proof) return 'empty';
  if (proof.status === 'approved') return 'approved';
  if (proof.status === 'rejected') return canResubmit(proof.status, proof.attempt) ? 'rejected' : 'out_of_tries';
  // pending: the row may exist while the file is still travelling
  return proof.uploaded ? 'with_hosts' : 'sending';
}

export interface StateView {
  label: string;
  tone: 'muted' | 'ok' | 'warn';
}

/** Warm, non-transactional copy for the guest's phone. */
export function stateView(state: PromptState, proof: MyProof | null): StateView {
  switch (state) {
    case 'empty':
      return { label: 'Not found yet', tone: 'muted' };
    case 'sending':
      return { label: 'Sending…', tone: 'muted' };
    case 'with_hosts':
      return { label: 'With the family', tone: 'muted' };
    case 'approved':
      return { label: proof?.points ? `Found it · +${proof.points}` : 'Found it', tone: 'ok' };
    case 'rejected':
      return { label: 'Not quite', tone: 'warn' };
    case 'out_of_tries':
      return { label: 'Not this time', tone: 'warn' };
  }
}

export function retryLine(attempt: number): string {
  const left = attemptsLeft(attempt);
  return left === 1 ? 'Try again (1 more go)' : `Try again (${left} more goes)`;
}

export type ProofFailure = 'already_sent' | 'not_open' | 'cannot_replace' | 'invalid' | 'not_allowed' | 'other';

/** Maps a PostgREST error from sending or replacing a proof row. */
export function classifyProofError(error: { code?: string | undefined; message: string }): ProofFailure {
  if (error.code === '23505') return 'already_sent';
  if (error.code === 'P0001') return /replaced/i.test(error.message) ? 'cannot_replace' : 'not_open';
  if (error.code === '22023') return 'invalid';
  if (error.code === '42501') return 'not_allowed';
  return 'other';
}

export function proofFailureMessage(failure: ProofFailure): string {
  switch (failure) {
    case 'already_sent':
      return 'You’ve already sent a photo for this one.';
    case 'not_open':
      return 'This one isn’t open any more.';
    case 'cannot_replace':
      return 'That photo can’t be swapped now.';
    case 'invalid':
      return 'That photo couldn’t be used. Please try another.';
    case 'not_allowed':
      return 'This game isn’t open to you.';
    case 'other':
      return 'That didn’t send. Check your connection and try again.';
  }
}

/** A failure that retrying the same shot can never fix: drop it from the phone's queue. */
export function isFinalFailure(failure: ProofFailure): boolean {
  return failure !== 'other';
}

// ---- HQ review -------------------------------------------------------------------------------

export type ReviewTab = 'pending' | 'approved' | 'rejected';
export const REVIEW_TABS: ReadonlyArray<{ id: ReviewTab; label: string }> = [
  { id: 'pending', label: 'Waiting' },
  { id: 'approved', label: 'Approved' },
  { id: 'rejected', label: 'Not accepted' },
];

export type ReviewAction = 'approve' | 'reject' | 'feature' | 'unfeature' | 'back';

/** What a review row offers. Viewers get nothing; an upload that never arrived cannot be approved. */
export function reviewActions(input: { status: ProofStatus; canEdit: boolean; uploaded: boolean; shared: boolean; featured: boolean }): ReviewAction[] {
  if (!input.canEdit) return [];
  switch (input.status) {
    case 'pending':
      return input.uploaded ? ['approve', 'reject'] : ['reject'];
    case 'approved': {
      const wall: ReviewAction[] = input.shared ? [input.featured ? 'unfeature' : 'feature'] : [];
      return [...wall, 'back'];
    }
    case 'rejected':
      return input.uploaded ? ['approve', 'back'] : ['back'];
  }
}

export type PointsCheck = { ok: true; value: number } | { ok: false; error: string };

/** Typed points: blank or 0 means "the prompt's full points" (the database defaults it); otherwise 1..max. */
export function parseAwardPoints(text: string, max: number): PointsCheck {
  const raw = text.trim() === '' ? '0' : text.trim();
  if (!/^\d{1,4}$/.test(raw)) return { ok: false, error: 'Points must be a whole number.' };
  const value = Number(raw);
  if (value > max) return { ok: false, error: `At most ${max} points for this prompt.` };
  return { ok: true, value };
}

/** The label HQ sees next to the points box. */
export function pointsHint(typed: string, promptPoints: number): string {
  const check = parseAwardPoints(typed, promptPoints);
  if (!check.ok) return check.error;
  if (check.value === 0) return `Leave at 0 to award the prompt’s full ${promptPoints} ${promptPoints === 1 ? 'point' : 'points'}.`;
  return `Awards ${check.value} of ${promptPoints}.`;
}

/** The columns the database lets HQ change. Feature / unfeature touch only the flag. */
export interface ReviewPatch {
  proof_status?: ProofStatus;
  points_awarded?: number;
  featured?: boolean;
  review_note?: string | null;
}

export function cleanNote(raw: string): string | null {
  const trimmed = raw.trim().slice(0, 140);
  return trimmed === '' ? null : trimmed;
}

/** The patch for one action, or null when the typed points are invalid. */
export function reviewPatch(action: ReviewAction, input: { pointsText: string; note: string; promptPoints: number }): ReviewPatch | null {
  switch (action) {
    case 'approve': {
      const points = parseAwardPoints(input.pointsText, input.promptPoints);
      return points.ok ? { proof_status: 'approved', points_awarded: points.value, featured: false, review_note: cleanNote(input.note) } : null;
    }
    case 'reject':
      return { proof_status: 'rejected', points_awarded: 0, featured: false, review_note: cleanNote(input.note) };
    case 'back':
      return { proof_status: 'pending', points_awarded: 0, featured: false, review_note: null };
    case 'feature':
      return { featured: true };
    case 'unfeature':
      return { featured: false };
  }
}

export function tabCounts(rows: ReadonlyArray<{ status: ProofStatus }>): Record<ReviewTab, number> {
  const totals: Record<ReviewTab, number> = { pending: 0, approved: 0, rejected: 0 };
  for (const row of rows) totals[row.status] += 1;
  return totals;
}
