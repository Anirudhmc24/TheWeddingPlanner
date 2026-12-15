import { describe, expect, it } from 'vitest';
import { decideHqAccess } from './hq-access';

const member = { orgCount: 1, projectCount: 0 };

describe('decideHqAccess', () => {
  it('waits while the session is loading', () => {
    expect(decideHqAccess({ sessionStatus: 'loading', isAnonymous: false, memberships: null })).toBe('loading');
  });

  it('sends signed-out visitors to login', () => {
    expect(decideHqAccess({ sessionStatus: 'signed-out', isAnonymous: false, memberships: null })).toBe('login');
  });

  it('blocks anonymous (guest / TV) sessions even if they somehow have memberships', () => {
    expect(decideHqAccess({ sessionStatus: 'signed-in', isAnonymous: true, memberships: null })).toBe('anonymous');
    expect(decideHqAccess({ sessionStatus: 'signed-in', isAnonymous: true, memberships: member })).toBe('anonymous');
  });

  it('waits for memberships before deciding on a real user', () => {
    expect(decideHqAccess({ sessionStatus: 'signed-in', isAnonymous: false, memberships: null })).toBe('loading');
  });

  it('rejects signed-in users who belong to nothing', () => {
    expect(
      decideHqAccess({ sessionStatus: 'signed-in', isAnonymous: false, memberships: { orgCount: 0, projectCount: 0 } }),
    ).toBe('no-access');
  });

  it('admits org members and project members', () => {
    expect(decideHqAccess({ sessionStatus: 'signed-in', isAnonymous: false, memberships: member })).toBe('ok');
    expect(
      decideHqAccess({ sessionStatus: 'signed-in', isAnonymous: false, memberships: { orgCount: 0, projectCount: 2 } }),
    ).toBe('ok');
  });
});
