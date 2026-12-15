import type { Database } from '@/types/database';

type OrgRole = Database['public']['Enums']['org_role'];
type ProjectRole = Database['public']['Enums']['project_role'];

export interface EffectiveRole {
  /** internal = agency staff (sees confidential margins); client = the couple / family. */
  kind: 'internal' | 'client';
  role: OrgRole | ProjectRole;
  label: string;
  canEdit: boolean;
}

const LABELS: Record<OrgRole | ProjectRole, string> = {
  owner: 'Owner',
  planner: 'Planner',
  staff: 'Staff',
  client_admin: 'Client admin',
  family: 'Family',
  viewer: 'Viewer',
};

/**
 * The role shown in the header. Internal (organization) roles outrank client
 * (project) roles, mirroring `private.can_edit_project`: internal, client_admin
 * and family can edit; viewer is read-only.
 */
export function effectiveRole(orgRole: OrgRole | null, projectRole: ProjectRole | null): EffectiveRole | null {
  if (orgRole) return { kind: 'internal', role: orgRole, label: LABELS[orgRole], canEdit: true };
  if (projectRole) {
    return { kind: 'client', role: projectRole, label: LABELS[projectRole], canEdit: projectRole !== 'viewer' };
  }
  return null;
}
