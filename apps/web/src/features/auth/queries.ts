import type { Session } from '@supabase/supabase-js';
import { getSupabase } from '@/lib/supabase';
import { paths } from '@/app/paths';
import type { Database } from '@/types/database';

type OrgRole = Database['public']['Enums']['org_role'];
type ProjectRole = Database['public']['Enums']['project_role'];

export interface Memberships {
  orgs: Array<{ orgId: string; role: OrgRole }>;
  projects: Array<{ projectId: string; role: ProjectRole }>;
}

/** Where Supabase sends the browser after Google / the email link. */
function loginReturnUrl(next?: string): string {
  return `${window.location.origin}${paths.hqLogin(next)}`;
}

export async function getHqSession(): Promise<Session | null> {
  const { data, error } = await getSupabase('hq').auth.getSession();
  if (error) throw error;
  return data.session;
}

export async function sendEmailOtp(email: string, next?: string): Promise<void> {
  const { error } = await getSupabase('hq').auth.signInWithOtp({
    email,
    options: { emailRedirectTo: loginReturnUrl(next), shouldCreateUser: true },
  });
  if (error) throw error;
}

export async function verifyEmailCode(email: string, token: string): Promise<void> {
  const { error } = await getSupabase('hq').auth.verifyOtp({ email, token, type: 'email' });
  if (error) throw error;
}

export async function signInWithGoogle(next?: string): Promise<void> {
  const { error } = await getSupabase('hq').auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: loginReturnUrl(next) },
  });
  if (error) throw error;
}

export async function signOutHq(): Promise<void> {
  const { error } = await getSupabase('hq').auth.signOut();
  if (error) throw error;
}

/** The caller's own org / project memberships (RLS already scopes both tables). */
export async function fetchMyMemberships(userId: string): Promise<Memberships> {
  const supabase = getSupabase('hq');
  const [orgs, projects] = await Promise.all([
    supabase.from('organization_members').select('org_id, role').eq('user_id', userId),
    supabase.from('project_members').select('project_id, role').eq('user_id', userId),
  ]);
  if (orgs.error) throw orgs.error;
  if (projects.error) throw projects.error;
  return {
    orgs: orgs.data.map((r) => ({ orgId: r.org_id, role: r.role })),
    projects: projects.data.map((r) => ({ projectId: r.project_id, role: r.role })),
  };
}
