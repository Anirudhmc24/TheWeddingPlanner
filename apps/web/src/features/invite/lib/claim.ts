/** Raised when claim_invite returns no row (defensive; the RPC normally raises 22023 itself). */
export class InvalidInviteError extends Error {
  constructor() {
    super('invalid invite');
    this.name = 'InvalidInviteError';
  }
}

export type ClaimFailure = 'invalid' | 'retry';

/**
 * claim_invite raises SQLSTATE 22023 for a bad or revoked token. Anything else
 * (offline, rate limit, 5xx, anonymous sign-in refused) is worth retrying and
 * must not tell the guest their link is broken.
 */
export function classifyClaimError(error: unknown): ClaimFailure {
  if (error instanceof InvalidInviteError) return 'invalid';
  if (typeof error === 'object' && error !== null && 'code' in error && error.code === '22023') return 'invalid';
  return 'retry';
}
