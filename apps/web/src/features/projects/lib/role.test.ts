import { describe, expect, it } from 'vitest';
import { effectiveRole } from './role';

describe('effectiveRole', () => {
  it('returns null for someone with no role', () => {
    expect(effectiveRole(null, null)).toBeNull();
  });

  it('labels internal org roles', () => {
    expect(effectiveRole('owner', null)).toMatchObject({ kind: 'internal', label: 'Owner', canEdit: true });
    expect(effectiveRole('planner', null)).toMatchObject({ kind: 'internal', label: 'Planner' });
    expect(effectiveRole('staff', null)).toMatchObject({ kind: 'internal', label: 'Staff' });
  });

  it('internal outranks client when both exist', () => {
    expect(effectiveRole('staff', 'viewer')).toMatchObject({ kind: 'internal', role: 'staff', canEdit: true });
  });

  it('client roles: viewer is read-only, family and client_admin can edit', () => {
    expect(effectiveRole(null, 'client_admin')).toMatchObject({ kind: 'client', label: 'Client admin', canEdit: true });
    expect(effectiveRole(null, 'family')).toMatchObject({ kind: 'client', canEdit: true });
    expect(effectiveRole(null, 'viewer')).toMatchObject({ kind: 'client', label: 'Viewer', canEdit: false });
  });
});
