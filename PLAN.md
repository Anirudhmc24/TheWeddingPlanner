# Wedding HQ — Execution Plan

Do one phase per session, then `npm run verify`, commit, and `/clear`. Every phase ends with a **gate**, and the phase isn't done until the gate is green. Each phase adds new SQL as a new migration (next free number), regenerates types (`npm run db:types`), and adds RLS cases to **both** `supabase/tests/pglite/rls-check.mjs` and pgTAP.

**Standard gate (every phase):** `npm run typecheck` ✔ · `npm test` ✔ · `npm run test:db` ✔ · `npm run build` ✔ · `npx supabase test db` ✔ (when Docker is available) · manual smoke test listed in the phase.

---

## Phase 0: Foundation ✅
- [x] `ARCHITECTURE.md`, `CLAUDE.md`, `PLAN.md`
- [x] `supabase/migrations/001_initial_schema.sql`: full schema, pgvector, RLS tiers, storage buckets and policies, claim/issue/match/withdraw/purge RPCs, pg_cron job
- [x] `supabase/migrations/002_v1_seed.sql`: Nandanam Events org, primary wedding project, categories, owner bootstrap
- [x] `supabase/seed.sql`: local demo events, guests and invite token
- [x] `supabase/config.jsonc`: anonymous sign-ins on, venue-scale anon rate limit
- [x] `supabase/tests/pglite/rls-check.mjs` (51 checks) and `supabase/tests/database/001_rls_invariants.test.sql` (pgTAP)
- [x] `apps/web` scaffold: Vite 8 + React 19 + TS 7 + Tailwind 4 + vite-plugin-pwa (injectManifest, share_target POST), route shells, theme tokens, `paths.ts` + tests
- [x] `supabase/functions/*` stubs with contracts
- [x] `services/media-worker` skeleton: config + tests, Dockerfile, `.env.example`
- **Gate:** typecheck ✔ · vitest 6/6 ✔ · test:db 51/51 ✔ · build ✔ (sw.js + manifest share_target verified) · worker pytest 6/6 ✔ · pgTAP ⏳ (needs Docker)

**Before Phase 1:** ~~owner email~~ ✔ · ~~Supabase project (Mumbai, `fjontfqusdhfksboiglb`)~~ ✔ · ~~anonymous sign-ins + rate limit~~ ✔ · ~~`db push`~~ · install Docker Desktop for `supabase start` / pgTAP.

## Phase 1: HQ auth, tenancy shell, default project ✅
- [x] `src/features/auth/`: email link + 6-digit code and Google sign-in page, session provider, `RequireHqSession` guard that **rejects anonymous sessions**
- [x] `/hq` index → `rpc('get_default_project')` → redirect; empty state if none
- [x] Project switcher (org → projects) in `HqLayout` (renders only with 2+ projects); `settings` page (project dates, UPI ID, guest branding, members list)
- [x] SW update prompt (`virtual:pwa-register` `onNeedRefresh`), offline navigation fallback, `clients.claim()`
- [x] `npm run db:types:remote` → `database.ts` regenerated after migration 003
- [x] Tests: guard logic (anonymous session → redirected), `paths` additions, role/nav/brand/date/claim/tab logic
- [x] Pulled forward from Phase 5: `/invite/:token` bootstrap (`signInAnonymously()` → `claim_invite` → `projects.brand_config`, invalid-token fallback), invite shell with bottom tabs + announcement slot, `/e/:slug/tv` shell
- [x] Migration `003_project_brand_config.sql` (guest-readable, content-only branding) + RLS cases in pglite and pgTAP
- **Gate:** standard + browser checks (mocked Supabase, 43/43) ✔ · owner email sign-in on the real project lands on `/hq/p/<id>/overview` with the Owner badge ✔ (2026-12-16).
- **Auth setup (done):** custom SMTP via Resend (test sender `onboarding@resend.dev`, which only delivers to the Resend account email), redirect URL `http://localhost:5173/**`, both email templates carry `{{ .Token }}` + link, anonymous sign-ins on. **Before the client/family sign in (Phase 2 gate):** verify a sending domain in Resend and change the Sender email; add the Vercel origin to the redirect URLs at deploy. Google provider intentionally skipped (the button errors until configured).

## Phase 2: Vendors and quotations (margin isolation) ✅ (manual gate pending)
- [x] `src/lib/money.ts` (decimal-safe INR parse/format/sum, GST) + tests
- [x] Vendor directory (org-wide): list/filter by category, detail with contacts, portfolio (hq-files `_org/vendors/`), Maps link, internal price history
- [x] Quotes: CRUD with items, terms (inclusion/exclusion/term) and payment schedule; internal cost panel (only for internal roles; the hook must not even fetch for clients)
- [x] `quotes/compare`: side-by-side by category, client_total; margin column only when `v_quote_margins` returns rows
- [x] Migration `004_quote_helpers.sql` (applied to production 2026-12-16): `duplicate_quotation_version()`, subtotal rollup triggers, price history on accept
- [x] RLS cases: family/viewer read quotes but no costs; client can't see a vendor not linked to their project
- **Gate:** typecheck ✔ · vitest 76/76 ✔ · test:db ✔ (incl. client_admin/family/viewer cost isolation + catalog guards) · build ✔ · browser check with mocked Supabase ✔ (client_admin requests no cost table and sees no cost UI; owner does) · pgTAP ⏳ (no Docker; `003_quote_margin_isolation.test.sql` written, not run) · **manual client_admin network-tab check ⏳** (blocked until a Resend sending domain is verified, so no client account can sign in yet).

## Phase 3: WhatsApp AI intake + share target (built and deployed; Android share-sheet gate pending)
- [x] Migration `006_approve_intake.sql` (applied to production 2026-12-16): `approve_intake(intake_id, payload jsonb)` + `reject_intake`, transactional, security invoker, internal-only, links created ids
- [x] (deployed to production 2026-12-16; live smoke test passed: pasted quote extracted by `claude-haiku-5-5` and approved into a vendor + lump-sum quote, line-item path not yet seen on live data) `intake-extract` Edge Function: `@anthropic-ai/sdk`, `claude-haiku-5-5`, structured outputs JSON schema (vendor, contacts, items[], taxes, dates, terms, payment schedule, confidence notes), image + PDF document blocks, `stop_reason` check, retries with `attempts`. Load the **anthropic-api-guide skill** before writing it.
- [x] `/hq/intake`: paste box, file upload (hq-files `internal/intake/`), share-inbox drain (`?shared=1`), queue list with Realtime status, review/edit form beside the raw evidence, approve/reject
- [x] Tests: schema → form mapping, share-inbox `payloadFromFormData`, fixture-based extraction parsing (no live API calls in CI)
- **Gate:** typecheck ✔ · vitest 147/147 ✔ · test:db ✔ (40 new intake checks) · build ✔ · pgTAP ⏳ (no Docker; `005_approve_intake.test.sql` written, not run). Live extraction + approve ✔ (2026-12-16, pasted text; production rows verified). **Still to do:** the manual Android check: WhatsApp → Share → Wedding HQ → intake row → approve → vendor + quote created.

## Phase 4: Payments, budget, tasks, decisions ✅
- [x] Migration `005_payment_progress.sql` (applied to production 2026-12-16): `v_payment_schedule_progress`, composite same-project FKs on `decisions`, server-stamped `created_by`/`created_at`
- [x] Payments (receipts to hq-files `receipts/`), schedule progress per quote (paid vs due), internal vendor payouts view
- [x] Budget: categories, lines linked to quotes, `v_budget_lines` rollup (planned / committed / paid)
- [x] Tasks with assignees (users or names), due dates, filters; decisions log (append-only, "supersedes")
- [x] Overview dashboard: due-soon payments, overdue tasks, headcount snapshot
- **Gate:** typecheck ✔ · vitest 103/103 ✔ (money math, progress, rollup, filters, decision chains, inert payout loaders) · test:db ✔ (family/viewer write rights, progress view, decisions append-only + no cross-project supersede + spoof-proof author) · build ✔ · browser check with mocked Supabase ✔ (all 11 HQ screens render for owner and client_admin; client requests no cost table and sees no payouts; decisions UI has no edit/delete) · pgTAP ⏳ (no Docker; `004_ops.test.sql` written, not run).

## Phase 5: Guest portal, RSVP, travel, UPI blessings, TV wall ✅
- [x] Migrations `007`–`010` (RSVP guard, guest read hardening, `guest_travel`, display wall RPCs), applied to production 2026-12-16
- [x] HQ: events/venues CRUD, guests/households + CSV import, invitations per event, invite-link export (shown once), travel requests, `/hq/rsvp` headcount
- [x] `/invite/:token/*`: home, schedule (venues + Maps), RSVP per household member with dietary, travel & stay, menu
- [x] Pulled forward from Phase 11: UPI QR + `upi://pay` card, wish form, HQ wish moderation
- [x] Pulled forward from Phase 6: `/e/:slug/tv` with `claim_display` (schedule, RSVP counts, approved wishes)
- **Gate:** vitest 222/222 ✔ · test:db ✔ · browser check with mocked Supabase ✔ (7 guest pages at 360px, TV at 1920×1080, 4 HQ pages) · typecheck ✔ · build ✔ · pgTAP ⏳ (no Docker; `006_guest_portal.test.sql` written, not run) · manual check of invite, RSVP headcount in HQ and TV wall ✔ (verified by the owner, 2026-12-16) · UPI card in a real UPI app ⏳.

## Phase 5b: Announcements and push ✅ (iPhone check pending)
- [x] Announcements: HQ compose/publish; guest Realtime banner; `push-send` (VAPID) + subscribe flow; **"Copy for WhatsApp Broadcast"** formatter (`src/lib/whatsapp.ts` + tests)
- [x] WhatsApp invitation and RSVP reminder messages (English / Hinglish); reminders mint an additional invite link
- [x] Migrations `014`–`016` (announcement scoping incl. TV, additional invite links, push), applied to production 2026-12-16; types regenerated
- [x] Push deployed 2026-12-17: VAPID secrets, `push-send` (v4), `VITE_VAPID_PUBLIC_KEY` in Vercel
- **Gate:** vitest 306/306 ✔ · test:db ✔ · typecheck ✔ · build ✔ · pgTAP ⏳ (no Docker; `010_announcements_links_push.test.sql` written, not run) · production checks by the owner ✔ (2026-12-17): announcement appears on a second device, private-event announcement hidden from an uninvited guest, WhatsApp messages, push received on Android with the app installed · push on an installed iPhone web app ⏳.

## Phase 6: Games ✅ (trivia and live polls; hunt and bingo deferred past Phase 7)
- [x] Migrations `017`–`019` (applied to production 2026-12-18; types regenerated): game/question/response visibility scoped to events the reader can see, hardened scoring guard, `open_game_question`/`close_game_question`, `game_question_results`, `game_leaderboard` (`Priya S.`, closed questions only, no ids), `my_game_answers`, venue and wall-photo scope
- [x] HQ builder and live controls at `/hq/p/:id/games` (trivia/poll, open/close with `o`/`c`, live result bars, leaderboard; answer keys for internal staff only)
- [x] Guest play at `/invite/:token/games` (waiting → answering → saved → revealed, live poll bars, leaderboard) plus a "game is live" card on Home
- [x] TV wall: an open question takes over; reveal and standings join the rotation; read-only, first name + initial only
- [x] Scavenger hunt and bingo shipped in Phase 7b
- **Gate:** vitest 358/358 ✔ · test:db ✔ (446 checks incl. guests never read `game_answer_keys`, the TV can't write, private-event games hidden from displays and uninvited guests) · typecheck ✔ · build ✔ · browser check with mocked Supabase ✔ (HQ 1280×800, guest 360 px, TV 1920×1080; zero console errors, no horizontal overflow) · pgTAP ⏳ (no Docker; `011_games.test.sql`, 49 assertions, written, not run) · manual check on production ✔ (owner, 2026-12-18: built a game and question in HQ, went live, opened and closed it, answered from a guest phone and saw the reveal; a TV display link was created) · TV wall watched on a real screen ⏳.

## Phase 7: Disposable camera + Instax ✅ (partly verified: real-device items pending, see the gate)
- [x] Migrations `020_camera_guard.sql`, `021_wall_display.sql` (applied to production 2026-12-18; types regenerated): `events.camera_kind`, server-derived `kind`, row-first uploads with exact path equality and no overwrite, reveal lock (NULL `reveal_at` = locked), event-scoped wall bytes, `camera_status()`, `display_wall_captures()`, `v_wall_queue_counts`, and moderation metadata in the HQ-only `guest_capture_moderation` table
- [x] Guest `/invite/:token/camera`: getUserMedia camera (camera-app fallback), re-encode ≤ 1600 px (WebP, JPEG when `blob.type` isn't WebP) which drops EXIF/GPS, film counter on the server clock, developing countdown and locked tiles, Instax frame + 3 s develop animation + "Save the print", "Share on the live wall" toggle, and a pending-shot queue in IndexedDB whose retries reuse the same capture id (no extra frame)
- [x] HQ `/hq/p/:id/wall`: waiting / on the wall / hidden tabs with counts, event filter, approve / reject / unpin / restore (A, R, U keys), pre-reveal approval warning, "Upload incomplete" rows (approve disabled), read-only for viewers; `events` form controls for camera kind, frames per guest and reveal time
- [x] TV: approved photos join the rotation (Instax frame, `First L.` label, 5-minute signed links, 30 s poll)
- **Gate:** vitest 398/398 ✔ · test:db ✔ (incl. spoofing, quota, reveal, moderation, TV/uninvited scope, moderation-table isolation) · typecheck ✔ · build ✔ · `npm run verify` ✔ · browser check with mocked Supabase ✔ (guest 360 px, HQ owner and viewer at 1280×800, TV at 1920×1080: zero console errors, no horizontal overflow; a GPS-EXIF JPEG leaves with no EXIF) · pgTAP ⏳ (no Docker; `012_camera_wall.test.sql`, 36 assertions, written, not run) · manual checks on production ✔ (owner, 2026-12-18, Vercel deploys of `6b5f337` and `57dd089`): guest phone camera, upload and server-enforced quota (23 of 24 frames left after the phone shot, 22 of 24 after the MIME script); the shot reached `/hq/p/:id/wall` and was approved onto the live wall; the live wall displayed the approved photo, and unpin/hide removed it · hosted Storage MIME check ✔ on `fjontfqusdhfksboiglb` (4 of 4): a `text/html` body named `.webp` is rejected by the bucket's MIME limit, a `.webp` name sent as `image/jpeg` by the upload policy, a real WebP is accepted, and an upsert over the uploaded object is refused (no UPDATE permission); known limit: Storage checks the declared content type, not the bytes, so HTML bytes claiming `image/webp` are untested (low risk: private bucket, short-lived signed links). A 1×1 unpinned test shot remains in Engagement Trial. **Still pending (real devices, not tested):** disposable `reveal_at` lock and unlock timing on a phone, including the 15 s reveal-boundary signing retry ⏳ · Instax 3 s develop animation and no pre-reveal warning on a phone ⏳ · iPhone Safari `.jpg` canvas fallback ⏳ (no iPhone on hand) · pgTAP `011_games` and `012_camera_wall` ⏳ (awaiting Docker) · installed-iPhone Web Push ⏳ (Phase 5b) · real-app UPI payment ⏳ (Phase 5).

## Phase 7b: Scavenger hunt photo proofs and bingo ✅ (live-verified by the owner; pgTAP Docker run, iPhone Safari/push and real-app UPI still pending)
- [x] Migrations `022_proof_games.sql`, `023_proof_storage.sql`, `024_proof_rpcs.sql` (applied to production 2026-12-18; types regenerated): proof columns and a two-trigger guard on `game_responses` (a guest can only send a proof for their own pending row at `{project}/{event}/proof/{guest}/{id}-{attempt}`, never set status, points or featured), row-first exact-path storage, HQ-only `game_proof_moderation`, `my_game_proofs`, approved-only `game_leaderboard` for hunt and bingo, `game_bingo_lines`, `display_game_proofs`, `open_all_game_questions`, `v_proof_queue_counts`
- [x] HQ `/hq/p/:id/games`: builder offers all four kinds (hunt/bingo need a celebration; bingo size 3/4/5 and line bonus), prompt editor, "Open the card" / "Open all prompts", proof review queue (Waiting / Approved / Not accepted, A / R / F keys, points box labelled "leave at 0 to award the prompt's full points", kind note, feature on the wall, "Upload incomplete" rows can't be approved, read-only for viewers), to-review badges
- [x] Guest `/invite/:token/games` at 360 px: hunt prompt list and 3×3/4×4/5×5 bingo card with lines highlighted, camera-only capture, share-on-the-wall toggle (off by default), pending proofs kept in IndexedDB and re-sent with the same response id, resubmit after a rejection (up to 3 photos), status copy ("With the family", "Found it · +10", "Not quite" + the note), standings
- [x] TV: featured proof photos, hunt standings and bingo lines join the rotation (read-only, wall-safe names, 24px+ type); an open hunt prompt never takes over the wall
- **Gate:** vitest 460/460 ✔ · test:db ✔ (658 checks incl. spoofed `proof_path`, self-scoring, replacement rules, viewer and uninvited guest, private-event and TV leaks, bingo lines from approved squares only, moderation-table isolation) · typecheck ✔ · build ✔ · `npm run verify` ✔ · `rls-privacy-audit` ✔ · browser check with mocked Supabase ✔ (guest 360 px 26/26, HQ owner and viewer at 1280×800 23/23, TV 1920×1080 9/9: zero console errors, no horizontal overflow; a GPS-EXIF JPEG leaves with no EXIF; same-id retry sends attempt 2 to the same row) · pgTAP ⏳ (no Docker; `013_proof_games.test.sql`, 30 assertions, written, not run) · manual check on production ✔ (owner, 2026-12-18, `bf566bd` + migrations 022–024 on `fjontfqusdhfksboiglb`: end-to-end hunt and bingo flow checked and working) · **Still pending:** pgTAP `013_proof_games` and the earlier `011`/`012` runs ⏳ (awaiting Docker) · iPhone Safari `.jpg` canvas fallback and installed-iPhone Web Push ⏳ · real-app UPI payment ⏳ (Phase 5) · known gap: old attempt objects of rejected proofs stay in Storage (see ARCHITECTURE §12).

## Phase 7c: Direct Games tab and Bride Side vs Groom Side ✅ (verified on a real phone and TV wall; pgTAP pending)
- [x] Migrations `025_guest_side.sql`, `026_game_side_scope.sql`, `027_side_standings.sql` (applied to production 2026-12-18; types regenerated): `guests.side` with an effective side (guest, else household) and a one-time guest pick, `games.side_scope`, `projects.side_battle_*`, hard-gated side rounds, `set_my_guest_side`, `my_game_side`, `set_side_battle`, `side_standings`, and a `side` label on `game_leaderboard` / `game_bingo_lines` (same arguments, one extra column)
- [x] Guest `/invite/:token`: five tabs (`Itinerary · Games · Camera · Photos · Wishes`); `/games` has the side picker, tug-of-war bar with totals and averages, finale winner card, All / Bride Side / Groom Side sections and `Bride` / `Groom` text badges
- [x] HQ: per-guest side override with counts (`/guests`); `side_scope` picker with a battle-off warning and a Team Battle panel with Declare winner / End the finale (`/games`; viewers read only)
- [x] TV: read-only battle slide, finale banner that never outranks an open question, side badges on standings
- **Gate:** vitest 496/496 ✔ · test:db ✔ (737 checks incl. the one-time pick, locked sides, trigger past RLS, hard gate on answers and proof replacement, HQ review and share toggles never blocked, unchanged-side saves keep `side_chosen_at`, `side_standings` exact totals per scope with no ids, bingo bonus counted once, finale kept or cleared, cross-project and anonymous denial) · typecheck ✔ · build ✔ · `npm run verify` ✔ · `rls-privacy-audit` ✔ · browser check with mocked Supabase ✔ (84 checks: guest 360 px, HQ owner and viewer 1280×800, TV 1920×1080; zero console errors, no overflow, tabs ≥ 44 px with no wrapping) · pgTAP ⏳ (no Docker; `014_side_battle.test.sql`, 24 assertions, written, not run) · real phone and real TV wall ✔ (checked by the owner, 2026-12-18) · **Still pending:**  the earlier iPhone Safari, installed-iPhone push, real-app UPI and pgTAP `011`–`013` items.

## Phase 7d: Walk-in join for unlisted guests ✅ (mocked-browser verified; real phone and pgTAP pending)
Why: a guest session needs a personal invite link, so someone not on the list couldn't play. HQ can still add people by hand; this lets walk-ins join themselves from one venue QR.
- [x] Migration `028_walk_in_join.sql` (applied to production 2026-12-18; types regenerated): `guests.self_joined_at`, table `project_join_links` (code stored as sha256, HQ-read only, no client write), `set_walk_in_join` (HQ editors: on/off, cap 0–500, mint or rotate), `join_as_walk_in` (anonymous devices: first name + one letter, cap, 10-per-minute throttle, one guest per device, returns a personal invite token), `my_guest_access`, and restrictive policies so a walk-in cannot write `rsvps`, `guest_travel`, `gift_pledges` or `biometric_consents`
- [x] Guest: `/join/:code` form (name + initial, friendly errors for a closed, full or busy door), lands on the personal invitation; a walk-in's bar is `Games · Camera · Wishes` and every other section redirects to Games; scanning again on the same phone returns to the invitation
- [x] HQ Guests: Walk-in joining card (on/off, limit, create or replace the join link with a QR and copy button, shown once), a `Walk-in` badge, and `Make full guest`; viewers read only
- **Decisions:** games, camera and wishes only (no RSVP, gifts, travel or the photo vault); first name + one letter only, no phone; one code per project with an HQ cap (default 50); a walk-in picks a side once and counts in the battle like anyone else.
- **Gate:** vitest 507/507 ✔ · test:db ✔ (809 checks incl. HQ-editor-only code management, wrong/rotated/off codes, name attacks, one join per device, personal token recovery on a second device, the four blocked tables, wishes/camera/games still allowed, cap and throttle, promotion, hash never readable, anon privileges, `search_path`) · typecheck ✔ · build ✔ · `npm run verify` ✔ · `rls-privacy-audit` ✔ · browser check with mocked Supabase ✔ (51 checks: join form and errors at 360 px, three-tab bar ≥ 44 px with no clipping, redirects, rejoin, HQ owner and viewer at 1280×800, QR renders light-on-dark, zero console errors) · pgTAP ⏳ (`015_walk_in_join.test.sql`, 23 assertions, written, not run) · **Still pending:** a real phone scan of the printed QR ⏳

## Phase 8: Media worker ingest
- [ ] `ftp_server.py` (TLS_FTPHandler, credential authorizer with argon2, per-credential jail, passive range), CLI `worker.cli create-credential`
- [ ] `pipeline.py` stages + pytest fixtures (good JPEG, truncated JPEG, duplicate, blurred, eyes-closed, `.cube` identity LUT)
- [ ] Upload + insert + face embedding; Docker image; Fly.io/VPS deploy notes
- **Gate:** pytest ✔ · `ruff` ✔ · `mypy --strict` ✔ · manual: `lftp`/camera upload, then a row appears in `photos`.

## Phase 9: HQ photo review
- [ ] `/hq/photos`: Realtime grid grouped by event → shooter; cull filters; bulk publish/hide; signed thumbnails for HQ
- **Gate:** standard + unpublished photos never reach `match_my_photos`.

## Phase 10: Photo Vault (DPDP)
- [ ] Consent screen (versioned notice, separate opt-in, guardian fields for minors), `vault-enroll`, worker `/embed`, `vault-photos` (signed 900 s), solo/group toggle
- [ ] Withdraw button, enrollment status RPC, HQ "data requests" panel (staff-initiated withdrawal), purge job verification
- **Gate:** standard + RLS/RPC: no consent → no matches; withdrawal leaves nothing to match; signed URLs expire.

## Phase 11: Gifts and wishes
- [ ] Experiences with chip-in progress (the UPI card and basic wishes were built in Phase 5)
- [ ] "I've sent my gift" pledge flow; `/hq/gifts` reconciliation + thank-you tracker
- **Gate:** standard + guests can't set a pledge status other than `pledged`.

## Phase 12: Hardening and launch
- [ ] `/security-review`; Supabase advisors (security + performance lints) clean; index review (EXPLAIN on RLS-heavy queries)
- [ ] Playwright e2e: owner flow, client_admin margin check, guest invite → RSVP → camera → vault
- [ ] PNG icons, offline shell, Lighthouse PWA pass; production rate limits; pg_cron verified; backup/PITR on
- [ ] Deploy: Vercel (apps/web), `supabase db push` + functions deploy + secrets, worker on VPS/Fly
- **Gate:** all of the above green on production URLs.

## Phase 13 — Android APK Packaging (Capacitor)
> Depends on Phase 3 (`/hq/intake` and the share-inbox drain); it adds no database changes.

Goal: a sideloadable, signed Android `.apk` of **Wedding HQ for the planning team**, with the Android share sheet ("Share → Wedding HQ") feeding `/hq/intake`. Guests are **not** in the APK: `/invite/:token` and `/e/:slug/tv` stay on Vercel and open in the browser.

- [ ] **Init Capacitor in `apps/web`:** `npm i @capacitor/core @capacitor/android` and `npm i -D @capacitor/cli`; `capacitor.config.ts` (`appId`, `appName`, `webDir: 'dist'`, `server.androidScheme: 'https'`, `server.allowNavigation` limited to the Supabase host); `npx cap add android` creates `apps/web/android/`, which is committed (build outputs, `local.properties` and keystores are git-ignored). Script `cap:sync` = `npm run build` then `npx cap sync android`. **Context7 first:** re-check the current Capacitor 7+ config and `cap` commands before writing.
- [ ] **Native vs web runtime:** `src/lib/native.ts` (`isNativeApp()`, `publicWebUrl()`) with tests. In the APK: do **not** register the service worker (assets are bundled, so updates ship as a new APK, and SW `share_target` does not exist in a WebView); build every guest-facing link (invite, TV) from a new public `VITE_PUBLIC_WEB_URL` instead of `window.location.origin`, which is `https://localhost` inside the WebView; sign in with the **6-digit code** (the email-link redirect cannot return into the app).
- [ ] **Share intents → `/hq/intake`:** `MainActivity` becomes `launchMode="singleTask"` and gets `ACTION_SEND` / `ACTION_SEND_MULTIPLE` intent-filters for `text/plain`, `image/*` and `application/pdf`, mirroring the PWA `share_target` accept list. Capacitor's docs show no built-in handler for share intents, so write a small **in-repo** native plugin (no third-party share plugin on a path that handles client WhatsApp content): it reads `EXTRA_TEXT` / `EXTRA_SUBJECT` / `EXTRA_STREAM` at cold start and in `onNewIntent`, copies streams into the app cache, and emits `shareReceived`. A JS adapter (`src/lib/native-share.ts`, pure `payloadFromNativeShare()` + test) turns it into the **same payload the service worker writes** (`src/shared/share-inbox.ts`), stores it in the `share-inbox` IndexedDB, and navigates to `paths.hqIntakeShared()`. If nobody is signed in, the inbox persists and `paths.hqLogin('/hq/intake?shared=1')` returns the user to it. Enforce MIME allow-list and a size cap; delete cached files after the drain; never log shared content.
- [ ] **Permissions (least privilege):** `INTERNET`; `CAMERA` plus `<uses-feature android:name="android.hardware.camera" android:required="false"/>` for photographing quotes and receipts through `<input type="file" capture>`; **no broad storage permission**, using the system photo/file picker; a `FileProvider` for camera captures; **no** `POST_NOTIFICATIONS` (HQ push is out of scope for v1). `android:allowBackup="false"`, `usesCleartextTraffic="false"`. Verify the WebView file chooser and camera prompt on a real device (not covered by Context7).
- [ ] **Signed release APK via Gradle:** generate an upload keystore once with `keytool` (RSA 2048+, long validity), stored **outside the repo** and backed up (losing it means installs can never be updated); `app/build.gradle` `signingConfigs.release` reads `storeFile` / `storePassword` / `keyAlias` / `keyPassword` from `~/.gradle/gradle.properties` or environment variables, never from a committed file; `minifyEnabled true`; `versionCode` / `versionName` derived from `package.json`. Build with `cd apps/web/android && ./gradlew assembleRelease` → `app/build/outputs/apk/release/app-release.apk`; check with `apksigner verify --verbose`. Root script `android:release` wraps sync + build. (Gradle signing is standard Android, not Capacitor-specific: confirm against the current Android Gradle Plugin docs when implementing. A Play Store `.aab` is out of scope.)
- [ ] **Guests stay on Vercel:** no `VIEW` intent-filter or `autoVerify` App Link for the Vercel host, so invite links open in the browser, never in the APK; in the APK, any navigation to `/invite/*` or `/e/*` opens the external browser (`@capacitor/browser`) instead of rendering inside the WebView; `vercel.json` (including `Referrer-Policy: no-referrer`) is unchanged.
- [ ] **Tests:** unit tests for `payloadFromNativeShare`, `isNativeApp` and `publicWebUrl`; `npm run verify` must stay green and never depend on the `android/` folder.
- **Gate:** standard + manual on an Android phone: install the release APK → sign in with the code → WhatsApp → Share → Wedding HQ lands on `/hq/intake` with the payload → a copied invite link opens in Chrome, not the app → `apksigner verify` passes → no secret appears in the APK (`VITE_*` public values only).
