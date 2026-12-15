import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import { readPublicEnv } from './env';

export type TypedSupabaseClient = SupabaseClient<Database>;

/**
 * One isolated auth session per surface (separate localStorage key each).
 *
 * claim_invite() binds `auth.uid()` to a guest. If HQ and guest pages shared a
 * session, a planner previewing an invite link would bind their HQ account into
 * guest_sessions. Keeping the sessions apart makes that impossible.
 */
export type Surface = 'hq' | 'guest' | 'tv';

const clients = new Map<Surface, TypedSupabaseClient>();

/**
 * Browser client for a surface. HQ users sign in with email OTP / Google; guests
 * and TV walls use signInAnonymously() followed by claim_invite / claim_display.
 * Never import a service-role key into apps/web.
 */
export function getSupabase(surface: Surface = 'hq'): TypedSupabaseClient {
  const existing = clients.get(surface);
  if (existing) return existing;

  const env = readPublicEnv();
  const created = createClient<Database>(env.supabaseUrl, env.supabaseAnonKey, {
    auth: {
      storageKey: `wh-auth-${surface}`,
      persistSession: true,
      autoRefreshToken: true,
      // Only HQ lands on a URL carrying an auth code (OAuth / magic link).
      detectSessionInUrl: surface === 'hq',
      flowType: surface === 'hq' ? 'pkce' : 'implicit',
    },
  });
  clients.set(surface, created);
  return created;
}
