import { getSupabase } from '@/lib/supabase';
import type { Database } from '@/types/database';
import type { AccessScope } from './lib/roles';

export type AccessRequestRow = Database['public']['Tables']['access_requests']['Row'];
export type AccessStatus = AccessRequestRow['status'];

/** Ask the owner to let the signed-in account in. Resolves to 'member', 'pending', 'approved' or 'rejected'. */
export async function requestAccess(): Promise<string> {
  const { data, error } = await getSupabase('hq').rpc('request_access');
  if (error) throw error;
  return data;
}

/** The signed-in account's own request, if it made one. */
export async function fetchMyAccessRequest(userId: string): Promise<AccessRequestRow | null> {
  const { data, error } = await getSupabase('hq').from('access_requests').select('*').eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return data;
}

/** Requests waiting for a decision. Only the owner can read other people's; anyone else gets just their own row. */
export async function listPendingAccessRequests(orgId: string): Promise<AccessRequestRow[]> {
  const { data, error } = await getSupabase('hq')
    .from('access_requests')
    .select('*')
    .eq('org_id', orgId)
    .eq('status', 'pending')
    .order('requested_at', { ascending: true });
  if (error) throw error;
  return data;
}

export async function approveAccessRequest(requestId: string, scope: AccessScope, role: string): Promise<void> {
  const { error } = await getSupabase('hq').rpc('decide_access_request', { p_request: requestId, p_approve: true, p_scope: scope, p_role: role });
  if (error) throw error;
}

export async function declineAccessRequest(requestId: string): Promise<void> {
  const { error } = await getSupabase('hq').rpc('decide_access_request', { p_request: requestId, p_approve: false });
  if (error) throw error;
}

export interface TeamMember {
  userId: string;
  email: string;
  scope: AccessScope;
  role: string;
  isYou: boolean;
}

/** Everyone on the team, with their email. Owner only: anyone else is refused by the database. */
export async function listTeamMembers(): Promise<TeamMember[]> {
  const { data, error } = await getSupabase('hq').rpc('list_team_members');
  if (error) throw error;
  return data.map((m) => ({
    userId: m.user_id,
    email: m.email,
    scope: m.scope === 'org' ? 'org' : 'project',
    role: m.role,
    isYou: m.is_you,
  }));
}

export async function removeTeamMember(userId: string): Promise<void> {
  const { error } = await getSupabase('hq').rpc('remove_team_member', { p_user: userId });
  if (error) throw error;
}
