/**
 * TEMPORARY. Signatures for the RPCs added by migrations 015 and 016, until those are
 * applied and `npm run db:types:remote` regenerates database.ts. Then delete this file
 * and call `getSupabase(...).rpc(...)` directly.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { TypedSupabaseClient } from '@/lib/supabase';
import type { Database } from './database';

type PendingFunctions = {
  add_invite_token: { Args: { p_guest_id: string }; Returns: string };
  save_push_subscription: { Args: { p_endpoint: string; p_p256dh: string; p_auth: string }; Returns: undefined };
  delete_push_subscription: { Args: { p_endpoint: string }; Returns: undefined };
};

type PendingDatabase = Omit<Database, 'public'> & {
  public: Omit<Database['public'], 'Functions'> & { Functions: Database['public']['Functions'] & PendingFunctions };
};

export function withPendingRpcs(client: TypedSupabaseClient): SupabaseClient<PendingDatabase> {
  return client as unknown as SupabaseClient<PendingDatabase>;
}
