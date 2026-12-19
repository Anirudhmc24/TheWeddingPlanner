/** Typed access to browser-safe env vars. Only VITE_* values are ever bundled. */
export interface PublicEnv {
  supabaseUrl: string;
  supabaseAnonKey: string;
  vapidPublicKey: string | null;
  /** The Photo Vault takes consent and selfies only once its backend is deployed (RUNBOOK section 6). */
  vaultOpen: boolean;
}

export function readPublicEnv(source: Record<string, string | undefined> = import.meta.env): PublicEnv {
  const supabaseUrl = source['VITE_SUPABASE_URL'];
  const supabaseAnonKey = source['VITE_SUPABASE_ANON_KEY'];
  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error('Missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY — copy apps/web/.env.example to .env.local');
  }
  return {
    supabaseUrl,
    supabaseAnonKey,
    vapidPublicKey: source['VITE_VAPID_PUBLIC_KEY'] || null,
    vaultOpen: source['VITE_VAULT_OPEN'] === 'true',
  };
}
