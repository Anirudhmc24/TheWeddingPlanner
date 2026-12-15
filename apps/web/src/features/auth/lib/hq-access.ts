/**
 * Pure decision for the /hq guard. The database is the real enforcement (every HQ
 * policy requires a non-anonymous session); this keeps the UI honest about it.
 */
export type SessionStatus = 'loading' | 'signed-out' | 'signed-in';

export interface MembershipCounts {
  orgCount: number;
  projectCount: number;
}

export interface HqAccessInput {
  sessionStatus: SessionStatus;
  isAnonymous: boolean;
  /** null until the memberships query has resolved. */
  memberships: MembershipCounts | null;
}

export type HqAccess = 'loading' | 'login' | 'anonymous' | 'no-access' | 'ok';

export function decideHqAccess({ sessionStatus, isAnonymous, memberships }: HqAccessInput): HqAccess {
  if (sessionStatus === 'loading') return 'loading';
  if (sessionStatus === 'signed-out') return 'login';
  // Guests and TV walls are anonymous users with the `authenticated` role: never HQ.
  if (isAnonymous) return 'anonymous';
  if (memberships === null) return 'loading';
  if (memberships.orgCount === 0 && memberships.projectCount === 0) return 'no-access';
  return 'ok';
}
