---
name: rls-privacy-audit
description: Security checklist for Wedding HQ. Use whenever you create or edit anything in supabase/migrations/, supabase/functions/, supabase/tests/, or guest-facing code (apps/web/src/app/layouts/InviteLayout.tsx, apps/web/src/features/ for invite/guest/vault/camera/gifts, TV wall). Verifies RLS, margin isolation and biometric expiry before you finish.
---

# RLS & privacy audit

Run this over every changed file before reporting done. Report each item as PASS / FAIL / N/A with `file:line`. Fix FAILs, don't just list them. Full rules: CLAUDE.md "NON-NEGOTIABLE security invariants".

1. **Anonymous ≠ HQ.** Every policy for HQ data goes through `private.*` helpers (`is_org_internal`, `is_project_internal`, `can_read_project`, `can_edit_project`, `is_org_reader`, `can_read_vendor`), which enforce `is_anonymous = false`. FAIL on `using (true)`, a bare `to authenticated`, or a raw `exists (... organization_members/project_members ...)` that skips `private.is_hq_session()`.
2. **Guest/TV access** only via `private.current_guest_id()`, `current_guest_project()`, `current_display_project()`, `is_audience_of()`. Guest-writable columns (wall status, pledge status, scores) have a `BEFORE` guard trigger.
3. **vendor_cost isolation.** Cost lives only in `quotation_costs`, `quotation_item_costs`, `vendor_payouts`, `vendor_price_history` (internal tier). FAIL on any cost column in a client-readable table or on a view over cost tables that isn't `security_invoker`. Client UI hooks must not even request cost tables.
4. **Biometric expiry.** Every query, view or function touching `photo_faces` or `guest_face_enrollments` filters `expires_at > now()`, and enrollment also requires an active, unwithdrawn, unexpired `biometric_consents` row. Every inserted biometric row has non-null `expires_at`. (`media_assets` does not exist here; the pro-photo tables are `photos` + `photo_faces`; guest shots are `guest_captures`.)
5. **No client privilege on biometrics.** `photo_faces` / `guest_face_enrollments` have no client policy and no `grant` to `authenticated`/`anon`. Matching only via `match_my_photos()`; guests get pro photos only via 15-minute signed URLs from `vault-photos`.
6. **New table checklist.** RLS enabled; `project_id`/`org_id` with composite FK to its parent; placed in a tier; `revoke all ... from anon`; tests added to BOTH `supabase/tests/pglite/rls-check.mjs` and pgTAP.
7. **SECURITY DEFINER functions:** `set search_path = ''`, fully qualified names, auth check first, `revoke ... from public, anon`, minimal `grant`.
8. **Secrets & logging:** no service-role key, `ANTHROPIC_API_KEY`, VAPID private key or `EMBED_API_TOKEN` in `apps/web`/`VITE_*`; tokens stored only as sha256; never log tokens, selfies or embeddings.
9. **Applied migrations are immutable.** Changes go in a new `NNN_*.sql`. Then run `npm run test:db`; it must stay green.
