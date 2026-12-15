import { getSupabase } from '@/lib/supabase';
import type { Database, TablesUpdate } from '@/types/database';

export type ProjectRow = Database['public']['Tables']['projects']['Row'];
export type OrgMemberRow = Database['public']['Tables']['organization_members']['Row'];
export type ProjectMemberRow = Database['public']['Tables']['project_members']['Row'];

/** Fields an internal user may edit from the Settings page. */
export type ProjectSettingsPatch = Pick<
  TablesUpdate<'projects'>,
  'starts_on' | 'ends_on' | 'upi_id' | 'upi_payee_name' | 'brand_config'
>;

/** Projects the caller can read (RLS decides; clients see only their own). */
export async function listMyProjects(): Promise<ProjectRow[]> {
  const { data, error } = await getSupabase('hq').from('projects').select('*').order('created_at');
  if (error) throw error;
  return data;
}

/** Profile default → org primary project → most recent readable. Null if none. */
export async function getDefaultProjectId(): Promise<string | null> {
  const { data, error } = await getSupabase('hq').rpc('get_default_project');
  if (error) throw error;
  const id: string | null = data;
  return id;
}

export async function updateProjectSettings(projectId: string, patch: ProjectSettingsPatch): Promise<ProjectRow> {
  const { data, error } = await getSupabase('hq')
    .from('projects')
    .update(patch)
    .eq('id', projectId)
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export interface ProjectMembers {
  /** Only internal staff can read organization_members; clients get an empty list. */
  orgMembers: OrgMemberRow[];
  projectMembers: ProjectMemberRow[];
}

export async function listProjectMembers(orgId: string, projectId: string): Promise<ProjectMembers> {
  const supabase = getSupabase('hq');
  const [orgMembers, projectMembers] = await Promise.all([
    supabase.from('organization_members').select('*').eq('org_id', orgId).order('created_at'),
    supabase.from('project_members').select('*').eq('project_id', projectId).order('created_at'),
  ]);
  if (orgMembers.error) throw orgMembers.error;
  if (projectMembers.error) throw projectMembers.error;
  return { orgMembers: orgMembers.data, projectMembers: projectMembers.data };
}
