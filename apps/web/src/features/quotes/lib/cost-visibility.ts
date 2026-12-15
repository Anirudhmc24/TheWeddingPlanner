import type { EffectiveRole } from '@/features/projects/lib/role';

/**
 * The single switch for confidential vendor costs. Only internal (agency) roles
 * may see or even request them; clients never hit the cost tables. RLS is the
 * real gate (see ARCHITECTURE §4.3), this keeps the UI from asking at all.
 */
export function canSeeCosts(role: Pick<EffectiveRole, 'kind'> | null | undefined): boolean {
  return role?.kind === 'internal';
}
