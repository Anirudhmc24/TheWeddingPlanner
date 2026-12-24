/** The roles an owner can give when approving a request. Mirrors decide_access_request(); the database re-checks it. */

export type AccessScope = 'org' | 'project';

export interface AccessRoleChoice {
  /** `<scope>:<role>`, the value of the dropdown. */
  value: string;
  scope: AccessScope;
  role: 'planner' | 'staff' | 'client_admin' | 'family' | 'viewer';
  label: string;
  detail: string;
}

export const ACCESS_ROLE_CHOICES: readonly AccessRoleChoice[] = [
  { value: 'org:planner', scope: 'org', role: 'planner', label: 'Planner', detail: 'Agency team. Sees and edits everything, including vendor costs and margins.' },
  { value: 'org:staff', scope: 'org', role: 'staff', label: 'Staff', detail: 'Agency team. Sees and edits everything, including vendor costs and margins.' },
  { value: 'project:client_admin', scope: 'project', role: 'client_admin', label: 'Couple or client admin', detail: 'Can edit the wedding. Never sees vendor costs.' },
  { value: 'project:family', scope: 'project', role: 'family', label: 'Family helper', detail: 'Can edit the wedding. Never sees vendor costs.' },
  { value: 'project:viewer', scope: 'project', role: 'viewer', label: 'Viewer', detail: 'Can look but not change anything. Never sees vendor costs.' },
];

export function roleChoice(value: string): AccessRoleChoice | null {
  return ACCESS_ROLE_CHOICES.find((choice) => choice.value === value) ?? null;
}

const ROLE_WORDS: Readonly<Record<string, string>> = {
  owner: 'Owner',
  planner: 'Planner',
  staff: 'Staff',
  client_admin: 'Couple or client admin',
  family: 'Family helper',
  viewer: 'Viewer',
};

export function roleWords(role: string): string {
  return ROLE_WORDS[role] ?? role;
}

/** Owners can't be removed from the screen, and nobody can remove themselves. The database enforces both. */
export function canRemove(member: { role: string; isYou: boolean }): boolean {
  return member.role !== 'owner' && !member.isYou;
}
