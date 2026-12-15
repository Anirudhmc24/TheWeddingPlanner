/**
 * PLACEHOLDER — regenerate with `npm run db:types` (local) or
 * `npm run db:types:remote` once Supabase is running. Never hand-edit the
 * generated version; derive app types from it instead.
 */
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: Record<string, never>;
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
