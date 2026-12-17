import { describe, expect, it } from 'vitest';
import {
  attemptsLeft,
  canResubmit,
  classifyProofError,
  isFinalFailure,
  MAX_ATTEMPTS,
  parseAwardPoints,
  pointsHint,
  promptState,
  proofFailureMessage,
  proofPath,
  retryLine,
  reviewActions,
  reviewPatch,
  stateView,
  tabCounts,
  type MyProof,
} from './proofs';

const proof = (over: Partial<MyProof> = {}): MyProof => ({
  questionId: 'q', responseId: 'r', path: 'p', attempt: 1, status: 'pending', points: null, note: null, shared: false, uploaded: true, ...over,
});

describe('proofPath', () => {
  it('follows {project}/{event}/proof/{guest}/{response}-{attempt}.{ext}', () => {
    expect(proofPath('P', 'E', 'G', 'R', 1, 'webp')).toBe('P/E/proof/G/R-1.webp');
    expect(proofPath('P', 'E', 'G', 'R', 3, 'jpg')).toBe('P/E/proof/G/R-3.jpg');
  });
  it('keeps proofs out of the camera folder', () => {
    expect(proofPath('P', 'E', 'G', 'R', 1, 'webp')).not.toContain('/guest/');
  });
});

describe('attempts', () => {
  it('allows two replacements after the first photo', () => {
    expect(MAX_ATTEMPTS).toBe(3);
    expect([1, 2, 3, 4].map(attemptsLeft)).toEqual([2, 1, 0, 0]);
  });
  it('only a rejected proof with attempts left can be replaced', () => {
    expect(canResubmit('rejected', 1)).toBe(true);
    expect(canResubmit('rejected', 2)).toBe(true);
    expect(canResubmit('rejected', 3)).toBe(false);
    expect(canResubmit('pending', 1)).toBe(false);
    expect(canResubmit('approved', 1)).toBe(false);
  });
  it('words the retries', () => {
    expect(retryLine(1)).toBe('Try again (2 more goes)');
    expect(retryLine(2)).toBe('Try again (1 more go)');
  });
});

describe('promptState / stateView', () => {
  it('a shot still on the phone is "sending", whatever the server says', () => {
    expect(promptState(null, true)).toBe('sending');
    expect(promptState(proof({ status: 'rejected' }), true)).toBe('sending');
  });
  it('maps server rows', () => {
    expect(promptState(null, false)).toBe('empty');
    expect(promptState(proof({ uploaded: false }), false)).toBe('sending');
    expect(promptState(proof(), false)).toBe('with_hosts');
    expect(promptState(proof({ status: 'approved', points: 10 }), false)).toBe('approved');
    expect(promptState(proof({ status: 'rejected', attempt: 2 }), false)).toBe('rejected');
    expect(promptState(proof({ status: 'rejected', attempt: 3 }), false)).toBe('out_of_tries');
  });
  it('shows points only once approved', () => {
    expect(stateView('approved', proof({ status: 'approved', points: 10 })).label).toBe('Found it · +10');
    expect(stateView('approved', proof({ status: 'approved', points: 0 })).label).toBe('Found it');
    expect(stateView('with_hosts', proof()).label).not.toMatch(/\d/);
  });
  it('never uses payment language', () => {
    for (const s of ['empty', 'sending', 'with_hosts', 'approved', 'rejected', 'out_of_tries'] as const) {
      expect(stateView(s, null).label).not.toMatch(/pay|paid|price/i);
    }
  });
});

describe('classifyProofError', () => {
  it('maps database codes', () => {
    expect(classifyProofError({ code: '23505', message: 'x' })).toBe('already_sent');
    expect(classifyProofError({ code: 'P0001', message: 'question is not open' })).toBe('not_open');
    expect(classifyProofError({ code: 'P0001', message: 'this proof cannot be replaced' })).toBe('cannot_replace');
    expect(classifyProofError({ code: '22023', message: 'x' })).toBe('invalid');
    expect(classifyProofError({ code: '42501', message: 'x' })).toBe('not_allowed');
    expect(classifyProofError({ message: 'network' })).toBe('other');
  });
  it('only a network-style failure is worth retrying', () => {
    expect(isFinalFailure('other')).toBe(false);
    expect(isFinalFailure('not_open')).toBe(true);
    expect(isFinalFailure('already_sent')).toBe(true);
  });
  it('has a message for every failure', () => {
    for (const f of ['already_sent', 'not_open', 'cannot_replace', 'invalid', 'not_allowed', 'other'] as const) {
      expect(proofFailureMessage(f).length).toBeGreaterThan(5);
    }
  });
});

describe('reviewActions', () => {
  const base = { canEdit: true, uploaded: true, shared: false, featured: false };
  it('viewers get nothing', () => {
    expect(reviewActions({ ...base, canEdit: false, status: 'pending' })).toEqual([]);
  });
  it('a proof whose upload never arrived cannot be approved', () => {
    expect(reviewActions({ ...base, status: 'pending', uploaded: false })).toEqual(['reject']);
    expect(reviewActions({ ...base, status: 'pending' })).toEqual(['approve', 'reject']);
  });
  it('only a shared, approved proof can be featured', () => {
    expect(reviewActions({ ...base, status: 'approved' })).toEqual(['back']);
    expect(reviewActions({ ...base, status: 'approved', shared: true })).toEqual(['feature', 'back']);
    expect(reviewActions({ ...base, status: 'approved', shared: true, featured: true })).toEqual(['unfeature', 'back']);
  });
  it('a rejection can be reversed', () => {
    expect(reviewActions({ ...base, status: 'rejected' })).toEqual(['approve', 'back']);
  });
});

describe('points', () => {
  it('blank and 0 mean the full prompt points', () => {
    expect(parseAwardPoints('', 10)).toEqual({ ok: true, value: 0 });
    expect(pointsHint('', 10)).toBe('Leave at 0 to award the prompt’s full 10 points.');
    expect(pointsHint('0', 1)).toBe('Leave at 0 to award the prompt’s full 1 point.');
  });
  it('a smaller number is partial credit', () => {
    expect(parseAwardPoints('4', 10)).toEqual({ ok: true, value: 4 });
    expect(pointsHint('4', 10)).toBe('Awards 4 of 10.');
  });
  it('rejects too many points and non-numbers', () => {
    expect(parseAwardPoints('11', 10).ok).toBe(false);
    expect(parseAwardPoints('-1', 10).ok).toBe(false);
    expect(parseAwardPoints('2.5', 10).ok).toBe(false);
    expect(parseAwardPoints('abc', 10).ok).toBe(false);
  });
});

describe('reviewPatch', () => {
  const input = { pointsText: '', note: '  Lovely  ', promptPoints: 10 };
  it('approve carries points and a trimmed note, never the featured flag', () => {
    expect(reviewPatch('approve', input)).toEqual({ proof_status: 'approved', points_awarded: 0, featured: false, review_note: 'Lovely' });
  });
  it('approve with bad points is refused before any request', () => {
    expect(reviewPatch('approve', { ...input, pointsText: '99' })).toBeNull();
  });
  it('reject scores nothing and keeps the reason for the guest', () => {
    expect(reviewPatch('reject', { ...input, note: 'Too blurry' })).toEqual({ proof_status: 'rejected', points_awarded: 0, featured: false, review_note: 'Too blurry' });
  });
  it('back to waiting clears points, flag and note', () => {
    expect(reviewPatch('back', input)).toEqual({ proof_status: 'pending', points_awarded: 0, featured: false, review_note: null });
  });
  it('feature and unfeature touch only the flag', () => {
    expect(reviewPatch('feature', input)).toEqual({ featured: true });
    expect(reviewPatch('unfeature', input)).toEqual({ featured: false });
  });
  it('caps the note at 140 characters', () => {
    expect(reviewPatch('reject', { ...input, note: 'x'.repeat(300) })?.review_note).toHaveLength(140);
  });
});

describe('tabCounts', () => {
  it('counts by status', () => {
    expect(tabCounts([{ status: 'pending' }, { status: 'pending' }, { status: 'approved' }])).toEqual({ pending: 2, approved: 1, rejected: 0 });
  });
});
