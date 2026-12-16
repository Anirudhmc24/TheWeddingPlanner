-- 013: close a privilege escalation from 001.
--
-- 001 section 16 granted `authenticated` execute on every function in `private`.
-- That includes grant_bootstrap_owner(uuid), a SECURITY DEFINER function with no
-- auth check that makes its argument an org owner. Guests and TV walls are
-- anonymous users with the `authenticated` role, so any of them could become owner
-- wherever they could call it.
--
-- Its only callers are handle_new_user() (SECURITY DEFINER, so it runs as the
-- function owner) and migration 002, so no client role needs it.
--
-- Down-migration: none. Do not restore this grant.

revoke all on function private.grant_bootstrap_owner(uuid) from public, anon, authenticated;
