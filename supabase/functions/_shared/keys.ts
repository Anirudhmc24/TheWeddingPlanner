// Supabase API keys for Edge Functions. Supabase now injects named keys as JSON objects:
//   SUPABASE_SECRET_KEYS      {"edge_functions":"sb_secret_...","media_worker":"sb_secret_...","default":"sb_secret_..."}
//   SUPABASE_PUBLISHABLE_KEYS {"default":"sb_publishable_..."}
// This helper prefers the dedicated key and falls back to the legacy single-string variables, so a function keeps
// working through the migration. Never log a returned key. Dependency-free (no Deno globals), so it is unit-tested.

type Env = (name: string) => string | undefined;

/** The value stored under any of `names` in a JSON-object env var, or '' when absent or malformed. */
export function fromKeyObject(raw: string | undefined, names: readonly string[]): string {
  if (!raw) return '';
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return '';
    for (const name of names) {
      const value = (parsed as Record<string, unknown>)[name];
      if (typeof value === 'string' && value !== '') return value;
    }
  } catch {
    return '';
  }
  return '';
}

/** Key for the narrow service steps (signing URLs, writing enrolments): `edge_functions`, then `default`, then legacy. */
export function secretKey(env: Env): string {
  return fromKeyObject(env('SUPABASE_SECRET_KEYS'), ['edge_functions', 'default']) || (env('SUPABASE_SERVICE_ROLE_KEY') ?? '');
}

/** Key for acting as the caller (their JWT rides in Authorization): `default`, then legacy anon. */
export function publishableKey(env: Env): string {
  return fromKeyObject(env('SUPABASE_PUBLISHABLE_KEYS'), ['default']) || (env('SUPABASE_ANON_KEY') ?? '');
}
