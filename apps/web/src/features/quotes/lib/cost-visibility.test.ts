import { describe, expect, it } from 'vitest';
import { effectiveRole } from '@/features/projects/lib/role';
import { canSeeCosts } from './cost-visibility';

describe('canSeeCosts', () => {
  it('is true only for internal org roles', () => {
    expect(canSeeCosts(effectiveRole('owner', null))).toBe(true);
    expect(canSeeCosts(effectiveRole('planner', null))).toBe(true);
    expect(canSeeCosts(effectiveRole('staff', null))).toBe(true);
  });
  it('is false for every client role and for no role', () => {
    expect(canSeeCosts(effectiveRole(null, 'client_admin'))).toBe(false);
    expect(canSeeCosts(effectiveRole(null, 'family'))).toBe(false);
    expect(canSeeCosts(effectiveRole(null, 'viewer'))).toBe(false);
    expect(canSeeCosts(null)).toBe(false);
    expect(canSeeCosts(undefined)).toBe(false);
  });
});
