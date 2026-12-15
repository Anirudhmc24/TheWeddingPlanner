import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import { readPublicEnv } from './env';

export type TypedSupabaseClient = SupabaseClient<Database>;

let client: TypedSupabaseClient | null = null;

/**
 * Single browser client. HQ users sign in with email OTP / Google; guests and
 * TV walls use signInAnonymously() followed by claim_invite / claim_display.
 * Never import a service-role key into apps/web.
 */
export function getSupabase(): TypedSupabaseClient {
  if (!client) {
    const env = readPublicEnv();
    client = createClient<Database>(env.supabaseUrl, env.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
  }
  return client;
}
