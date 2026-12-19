# Wedding HQ — Architecture

> Status: Phase 9b (HQ guest memories) and Phase 9 (HQ photo review, on top of the Phase 8 camera-to-cloud FTPS ingest and games, camera, walk-in join, the guest portal, TV wall, announcements and push). Source of truth for *why* things are shaped the way they are.
> `CLAUDE.md` holds the rules; `PLAN.md` holds the build order.

## 1. Product in one paragraph

A multi-tenant event platform that V1 runs as a single wedding. **Wedding HQ** (`/hq`) is the authenticated planning cockpit: vendors, quotes with confidential margins, WhatsApp AI intake, payments, budget, tasks, decisions, guests, photos and gifts. The **Guest Portal** (`/invite/:token`) is a password-less concierge: itinerary, RSVP, live alerts, games, a disposable camera, the Photo Vault and a honeymoon registry. A **projector wall** (`/e/:slug/tv`) shows games and pinned moments. A **Python media worker** takes photos straight from the photographers' cameras over FTP(S). Everything is scoped `organization → project` from day 1, so an event agency can run many client events later without a rewrite.

## 2. Topology

```
               ┌──────────────────────── Vercel ─────────────────────────┐
 HQ users ───► │ apps/web  React 19 + TS + Vite 8 PWA (injectManifest SW) │
 Guests  ────► │ /hq/*   /invite/:token/*   /e/:slug/tv   /share-target   │
 TV wall ────► └───────────┬──────────────────────────────┬──────────────┘
                           │ supabase-js (anon key + JWT) │ fetch (JWT)
               ┌───────────▼──────────────────────────────▼──────────────┐
               │ Supabase                                                 │
               │  Postgres 17 · pgvector · pg_cron · RLS everywhere       │
               │  Auth: email OTP / Google (HQ) · anonymous (guests, TV)  │
               │  Realtime (postgres_changes, RLS-filtered)               │
               │  Storage (private): hq-files, event-media                │
               │  Edge Functions: intake-extract · vault-enroll ·         │
               │                  vault-photos · push-send                │
               └───────────▲───────────────────────────────▲─────────────┘
                           │ service role (REST/Storage)   │ HTTPS POST /embed (bearer)
               ┌───────────┴───────────────────────────────┴─────────────┐
 Camera ─────► │ services/media-worker (Docker, VPS / Fly dedicated IPv4) │
 FTPS :2121    │ pyftpdlib → verify → dedupe → cull → LUT → upload → row  │
 PASV 30000-20 └──────────────────────────────────────────────────────────┘
                           │
                 Anthropic API (claude-haiku-5-5) ◄── intake-extract
```

## 3. Route contracts

All URLs are built through `apps/web/src/app/paths.ts`. Never hand-write paths.

| Route | Identity | Purpose |
|---|---|---|
| `/` | — | → `/hq` |
| `/hq` | HQ user | `get_default_project()` → redirect to `/hq/p/:id/overview` |
| `/hq/vendors` | org staff (clients see linked vendors) | Org-wide vendor directory |
| `/hq/vendors/:vendorId` | same | Vendor detail: contacts, portfolio, Maps link, internal price history |
| `/hq/intake?shared=1\|error` | org staff | WhatsApp intake queue; landing page for shared payloads |
| `/hq/p/:projectId/:section` | project member | `overview vendors quotes intake payments budget tasks decisions guests rsvp events announcements games wall memories photos gifts settings` (`wall` = live-wall moderation, Phase 7; `photos` = pro photo review, Phase 9; `memories` = every guest shot, shared or not, Phase 9b) |
| `/hq/p/:projectId/quotes/:quoteId` | project member (edit: internal) | Quote editor; the internal cost panel renders only for org staff |
| `/hq/p/:projectId/quotes/compare?q=a,b` | project member | Side-by-side quote comparison (up to 6) |
| `/share-target` (POST) | — (SW) | Android share → IndexedDB `share-inbox` → 303 `/hq/intake?shared=1` |
| `/invite/:token[/section]` | guest (anonymous + `claim_invite`) | `home schedule rsvp menu games camera vault gifts wishes` |
| `/e/:projectSlug/tv?k=<displayKey>` | display (anonymous + `claim_display`) | Projector wall |

Invite tokens are base64url, 43 chars (two UUIDv4s = 244 random bits). Display keys are 22 chars (122 bits).

## 4. Identity and security model

### 4.1 Three kinds of identity, one `authenticated` role

| Identity | How | `is_anonymous` | Bound by |
|---|---|---|---|
| **HQ user** | Supabase Auth email OTP / Google | `false` | `organization_members` (owner/planner/staff = *internal*) and/or `project_members` (client_admin/family/viewer = *client*) |
| **Guest** | `signInAnonymously()` then `rpc('claim_invite', {p_token})` | `true` | `guest_sessions(auth_user_id → guest_id, project_id)` |
| **Display** | `signInAnonymously()` then `rpc('claim_display', {slug, key})` | `true` | `display_sessions` |

Supabase gives anonymous users the **`authenticated`** Postgres role. So:

- **Invariant 1:** every HQ policy goes through `private.*` helpers that require `private.is_hq_session()`, i.e. `auth.uid() is not null and (auth.jwt()->>'is_anonymous')::bool = false`. No policy is a bare `to authenticated using (true)`. The test suite plants an anonymous user in `organization_members` as `owner` and asserts it sees nothing.
- **Invariant 2:** guest and display access goes only through `private.current_guest_id()`, `current_guest_project()`, `current_display_project()` and `is_audience_of()`. These read the session tables, which only the `SECURITY DEFINER` claim RPCs can write.
- **Invariant 3:** the bare `anon` role (no session at all) has **no table privileges**.

**Deviation from the brief:** the brief named `guests.auth_user_id`. I used a separate `guest_sessions` table instead, so one guest can open the link on a phone *and* a tablet (one row per device), and so `issue_invite_token()` rotation can revoke every device at once. The binding semantics are the same.

### 4.2 Role tiers (generated in the migration, §15a)

| Tier | Read | Write | Tables |
|---|---|---|---|
| CLIENT_READ | any project member | internal | quotations, quotation_items/terms, payment_schedules, project_vendors, photos |
| EDITOR | any project member | internal + client_admin + family | events, venues, guests, households, invitations, rsvps, guest_travel, menus, announcements, payments, budget, tasks, games, captures, gifts, wishes |
| INTERNAL | internal | internal | **quotation_costs, quotation_item_costs, vendor_payouts, vendor_price_history**, whatsapp_intake_queue, camera_ingest_credentials, luts, game_answer_keys, display_*, guest_sessions, biometric_consents (HQ side), push_subscriptions |
| NONE | — | service role / definer RPCs | app_config, guest_invites, photo_faces, guest_face_enrollments |

`decisions` is append-only: no UPDATE/DELETE policy, and the privileges are revoked. `audit_log` is written only by the `private.audit_row()` trigger. Secrets (`token_hash`, `password_hash`, `key_hash`) and `embedding` are stripped before anything is written to it.

### 4.3 Confidential margin isolation

The brief allowed revoked columns or a separate table; I chose the **separate table**. `vendor_cost` never shares a row with `client_price`:

- `quotations.client_total` is generated from `client_subtotal + tax`. `quotation_costs.vendor_cost_total` lives in an internal-only table.
- `v_quote_margins` is `security_invoker` and **inner-joins** `quotation_costs`, so for client roles it returns zero rows even through direct PostgREST calls.
- Client roles reach `vendors` only through `project_vendors`/`quotations` on their project (`private.can_read_vendor`). `vendor_price_history` is internal-only.

### 4.4 Guest-side write guards

RLS decides *which rows* a guest may write. `BEFORE` triggers decide *which columns* they may set:

| Trigger | Guarantees |
|---|---|
| `guest_capture_guard` | (020) camera must be on; `kind` derived from `events.camera_kind`; path must be `{project}/{event}/guest/{guest}/{capture id}.webp\|jpg`; declared `bytes` ≤ 1.5 MB (required for guests); film quota (advisory-locked count, orphans included); wall status forced to `pending`/`none`, a caption edit sends an approved shot back to review, `hidden` is sticky for guests; identity and image facts immutable after insert; HQ editors change `wall_status` only; moderation metadata goes to `guest_capture_moderation` via an AFTER trigger; approval needs a pinned shot with an uploaded object |
| `guest_wish_guard` | wall moderation forced to `pending` |
| `guest_rsvp_guard` | only `attending`/`declined`; plus-ones capped at the guest's allowance; `responded_by`/`responded_at` server-set |
| `guest_travel_guard` | `travel_status`, `hq_hotel`, `hq_room` are HQ-only |
| `gift_pledge_guard` | status forced to `pledged`; reconciliation fields are HQ-only |
| `game_response_guard` | BEFORE INSERT. Trivia/poll: scoring computed server-side from `game_answer_keys` (never readable by guests). Rejects a question that isn't open (not opened, closed, game not live), a question that doesn't belong to the row's game and project, and any answer that isn't exactly `{"option": <integer in range>}` (`22023`). `is_correct`, `points_awarded` and `created_at` are server-set; polls never score. **Hunt/bingo (022):** the caller must be the row's own guest (`42501`, so an HQ editor cannot fabricate a proof), the game must have an `event_id`, `answer` must be exactly `{}`, `proof_path` must equal `{project}/{event}/proof/{guest}/{id}-1.webp\|jpg` (event taken from the game, never the client), `proof_bytes` is required and 1 to 1.5 MB. Status is forced to `pending`, attempt 1, points 0, not featured, no note |
| `game_response_update_guard` | (022) BEFORE UPDATE. Identity, question and answer are immutable; trivia/poll rows are frozen for guests. **Guest:** toggle `share_on_wall` (turning it off un-features), or replace a **rejected** proof (attempt < 3, game live, prompt open, path must be the next attempt's name; the server sets attempt+1, status `pending`, points 0, note cleared). A pending or approved proof can't be replaced (`P0001`). **HQ editor:** only `proof_status`, `points_awarded`, `featured`, `review_note`. Approval needs the object in `storage.objects`; approving with `points_awarded = 0` awards the prompt's full points; points must be within `0..prompt points`; featuring needs an approved, guest-shared proof; reject/pending force points 0 and un-feature. `game_proof_moderation_sync` (AFTER, definer) records reviewer and time off the guest-readable row |
| `photo_review_guard` | (030) BEFORE UPDATE on `photos`, after `photo_ingest_guard`. **HQ caller (`auth.uid()` set):** only `review_status` may change, and only `pending\|hidden → published`, `pending\|published → hidden`, `hidden → pending` (anything else, including `rejected`, is `22023`); cull verdict, sharpness, blink, faces, size, times, `reviewed_by` and `published_at` are locked (`22023`); publishing needs both objects in `storage.objects` (`P0001`). **Any caller:** the server stamps `published_at` (set on publish, cleared otherwise) and `reviewed_by` (`auth.uid()`, null when the photo goes back to waiting). The service role keeps its Phase 8 freedom over the other columns |
| `biometric_consent_guard` | explicit grant only; guardian fields required for minors; server-set timestamps and expiry |

### 4.5 Storage (both buckets private)

| Bucket | Path | Read | Write |
|---|---|---|---|
| `hq-files` | `{org}/_org/{area}/…` | org internal | org internal |
| | `{org}/{project}/internal/…` | project internal | project internal |
| | `{org}/{project}/{area}/…` (receipts, contracts, …) | project members | editors |
| `event-media` | `{project}/{event}/pro/{photo_id}/graded.jpg\|thumb.webp` | **Internal staff** (org members): always, any review state. **Client roles** (client_admin, family, viewer): `published` photos only (030, checked against `photos`). Guests, walk-ins and displays: never directly, **only via 15-min signed URLs** from `vault-photos` | service role (worker) |
| | *(029 guard)* a `photos` row must carry exactly the two paths above, always starts `pending`, and may cite only a credential of its own project and event | not widened | not widened |
| | `{project}/{event}/guest/{guest_id}/{capture_id}.webp` | owner after `reveal_at` (instax: immediately); audience if wall-approved | the owning guest only |
| | `{project}/{event}/proof/{guest_id}/{response_id}-{attempt}.webp\|jpg` (022/023) | HQ; the owning guest; a **display** only when the proof is approved, guest-shared and HQ-featured, in a `show_on_wall` game of an event it can see. **Other guests: no read** | the owning guest only, **row-first**: the object name must equal the guest's own `pending` row's `proof_path`. A resubmission after a rejection is a new attempt-numbered name (no overwrite) |

Path segments are parsed with `private.safe_uuid()`, so malformed paths are denied rather than raising errors.

### 4.6 Tokens and links

- `guest_invites.token_hash = sha256(token)`, and the plaintext is never stored. **`issue_invite_token()` returns the plaintext once.** HQ must export or send links at issue time, and issuing again rotates the token and logs out every bound device. Since 015 a guest can hold up to 10 links: `add_invite_token()` mints another without revoking anything.
- `vercel.json` sets `Referrer-Policy: no-referrer`, so tokens in `/invite/:token` URLs never leak to Google Maps or other outbound links.
- Brute force isn't a practical risk at 244 bits of entropy. Rate limiting comes from Supabase Auth's anonymous sign-in limit.

### 4.7 Venue Wi-Fi caveat

Supabase rate-limits anonymous sign-ins **per IP**, and a whole reception hall can share one NAT IP. Local config raises the limit to 600/hour. **Mirror that in the production dashboard** (Auth → Rate Limits) before the event.

## 5. Data model (migration `001_initial_schema.sql`)

| Module | Tables / views |
|---|---|
| Tenancy | organizations, organization_members, projects (`is_primary`, one per org; `brand_config` jsonb, guest-readable, content-only), project_members, profiles (`default_project_id`), app_config |
| Vendors | vendor_categories, vendors, vendor_contacts, vendor_portfolio, project_vendors, 🔒vendor_price_history |
| Quotes | quotations, quotation_items, quotation_terms (inclusion/exclusion/term), payment_schedules, 🔒quotation_costs, 🔒quotation_item_costs, `v_quote_margins` |
| Intake | whatsapp_intake_queue (raw evidence + `extracted` jsonb + approval trail) |
| Money/ops | payments, 🔒vendor_payouts, budget_categories, budget_lines, `v_budget_lines`, `v_payment_schedule_progress`, tasks, task_assignees, decisions, audit_log |
| Guests | venues, events (`film_quota`, `reveal_at`, `camera_kind`), households, guests (`is_minor`), guest_invites, guest_sessions, event_invitations, rsvps, guest_travel (009), menus, menu_items, announcements, push_subscriptions, `v_catering_headcount` |
| Games/TV | games, game_questions, 🔒game_answer_keys, game_responses, display_keys, display_sessions |
| Camera | guest_captures, guest_capture_moderation (HQ read only; written by the capture trigger) |
| Proofs | `game_responses` gains `proof_status`, `proof_attempt`, `proof_bytes`, `share_on_wall`, `featured`, `review_note` (022); `game_proof_moderation` (HQ read only; written by an AFTER trigger); `v_proof_queue_counts` (security invoker, HQ only) |
| Photos | luts, camera_ingest_credentials, photos (`UNIQUE(project_id, sha256_hash)`; since 030 client roles read published rows only), `v_photo_review_counts` (security invoker), photo_faces (`vector(512)`, HNSW cosine), biometric_consents, guest_face_enrollments |
| Gifts | gift_experiences (`pledged_amount` trigger-maintained), gift_pledges, guest_wishes |

Child tables carry `project_id` and use **composite foreign keys** `(parent_id, project_id)`, so a row can never point at another tenant's parent, and RLS checks stay single-column.

`002_v1_seed.sql` is a migration, so it also runs on `db push`. It creates *Nandanam Events* (org), *Chandana Aniruddh Wedding* (`chandana-aniruddh-2027`, primary, 2027-04-28 → 30, placeholder dates), 16 vendor categories, and `app_config.owner_email` (the HQ owner's login). The `on_auth_user_created` trigger makes that email the org owner on first sign-in. `supabase/seed.sql` holds local-only demo events and guests, with invite token `local-demo-token-0000000000`.

**RPCs:**

| RPC | Called by | Notes |
|---|---|---|
| `claim_invite(token)` | guest | |
| `claim_display(slug, key)` | TV wall | |
| `issue_invite_token(guest)` | HQ editor | rotates the token |
| `issue_display_key(project, label)` | internal staff | |
| `my_household()` | guest | definer; names, age group and plus-one allowance only (guests can't select `guests`) |
| `display_project()` | TV wall | definer; wall-safe project columns |
| `open_game_question(question)` | HQ editor | **invoker** (RLS gates the writes; 42501 otherwise). Needs a live game; closes any other open question; stamps `opens_at`/`closes_at` from the database clock and sets `games.current_question_id` |
| `close_game_question(question)` | HQ editor | invoker; stamps `closes_at` |
| `game_question_results(game)` | HQ, guest, TV | definer; per option: votes, `is_correct`, plus `total_answers`. Opened questions only. Trivia votes and `is_correct` stay `null` for guests and displays until the question closes, and for non-internal HQ roles until it closes too; poll votes are live |
| `game_leaderboard(game, limit)` | HQ, guest, TV | definer; trivia (**closed questions only**), plus hunt/bingo (022/024: **approved proofs only**, plus `config.line_bonus` per bingo line; polls return nothing); `(rank, display_name, points, is_me, side)` with names like `Priya S.` and no guest ids (`side` is `bride`/`groom`, or null while the battle is off or the player has no side; 027); limit clamped to 1–20; a guest outside the top N also gets their own row |
| `my_game_answers(game)` | guest | definer; the caller's own answers; correctness and points are `null` until that question closes |
| `my_game_proofs(game)` | guest | definer; the caller's own proofs: `question_id, response_id, proof_path, attempt, status, points, review_note, share_on_wall, uploaded`. `points` and `review_note` are null until a decision |
| `game_bingo_lines(game, limit)` | HQ, guest, TV | definer; `(rank, display_name, lines, first_line_at, is_me, side)`. Lines are full rows, columns or diagonals of **approved** squares; square number = position by `(sort, id)`, size from `games.config.size` (3, 4 or 5) |
| `set_my_guest_side(side)` | guest | definer (025); one-time pick of `bride` or `groom`; refused (`P0001`) while `projects.side_battle_on` is false and once an effective side exists (household, HQ or an earlier pick); `22023` for any other value; no guest session (HQ, display, anon) → `42501` |
| `my_game_side()` | guest | definer (025); `(side, source, can_choose)`; `source` is `household`, `hq` or `guest`; `can_choose` is true only while the battle is on and no side exists |
| `set_side_battle(project, on, rule, finale)` | HQ editor | definer (026); `can_edit_project` check first; the only writer of `projects.side_battle_*`; `finale` stamps `side_battle_finale_at` once and keeps it across rule changes; turning the battle off clears it |
| `side_standings(project)` | HQ, guest, TV | definer (027); two rows (`bride`, `groom`): `total_points, active_players, avg_points_per_player, battle_on, winner_rule, finale_at`. Aggregates only (no guest id, no name). Counts **closed** trivia and **approved** proofs plus each bingo's line bonus; polls never score. Scope: HQ all games of the project, a guest `guest_can_see_game`, the TV `display_can_see_game`; guests and displays get zeros and no finale while the battle is off; another project's id → `42501` |
| `set_walk_in_join(project, enabled, cap, rotate)` | HQ editor | definer (028); `can_edit_project` check first; cap 0–500; mints the project's join code on first use or when `rotate`, and **returns it only then** (stored as sha256 in `project_join_links`); otherwise returns null |
| `join_as_walk_in(code, first, initial)` | anonymous guest device | definer (028); refuses HQ sessions and devices that are already guests; a wrong, rotated or switched-off code gives one message (`22023`); name rules (`22023`); per-project cap and 10 joins a minute (`P0001`); creates a household-less guest with `self_joined_at`, a personal invite token (sha256 only) and the device's guest session; returns the token once |
| `my_guest_access()` | guest | definer (028); `(walk_in)`; the shell uses it to hide tabs, the policies below are the gate |
| `display_game_proofs(limit)` | TV wall | definer; approved + shared + featured proofs of `show_on_wall` games in events the display can see: `response_id, storage_path, prompt, game_title, display_name, approved_at`; limit 1–50 |
| `open_all_game_questions(game)` | HQ editor | invoker; hunt/bingo only, game must be live; opens every unopened prompt on the database clock |
| `camera_status()` | guest | definer; per camera-on event the guest can see: `kind`, `film_quota`, `shots_used`, `reveal_at`, `revealed`, `server_now` (the countdown uses the server clock) |
| `display_wall_captures(limit)` | TV wall | definer; approved pinned shots of public events with `private.wall_name()` labels, no guest ids; limit 1–50 |
| `display_wall_stats()` | TV wall | definer; attending counts for public events only |
| `get_default_project()` | HQ user | |
| `match_my_photos(solo_only, threshold, limit)` | guest | definer; needs an active consent and enrollment; returns **published** photos of the guest's own project in events the guest can see (030 added the project and event scope, so a published photo of an invitation-only event never reaches an uninvited guest); threshold floor 0.40 |
| `set_photo_review(project, ids[], status)` | internal staff | **invoker** (030); `is_project_internal` check first (`42501`); 1 to 500 ids (`22023`); targets `published`, `hidden` or `pending` only. **All or nothing:** the call raises (`22023` unknown id or impossible move, `P0001` upload unfinished) and changes nothing if any photo can't make the move; photos already in the target state are no-ops; returns how many moved |
| `withdraw_biometric_consent(guest?)` | guest, or internal staff on request | |
| `purge_expired_biometrics()` | service role / pg_cron | |
| `duplicate_quotation_version(quotation)` | internal staff | invoker; copies items, costs, terms and schedule as the next draft version |

## 6. Camera-to-cloud (C2C) ingest

```
Camera (RAW+JPEG to card; Medium JPEG over FTPS)
  │ USER <username> / PASS → authorizer: camera_ingest_credentials (argon2id,
  │                          valid_from..valid_until, revoked_at) — jailed dir per credential
  ▼ STOR → INGEST_ROOT/<credential_id>/<file>.jpg
on_file_received ─► thread pool
  1 verify_jpeg     SOI FFD8 + Pillow strict full decode (data after EOI is allowed); undecodable → quarantine 24 h
  2 sha256          UNIQUE(project_id, sha256_hash) ⇒ camera retries are idempotent no-ops
  3 cull            Laplacian variance (sharpness), MediaPipe eyelid-closure blendshape (blink) → cull_status keep|soft_reject|reject
  4 grade           pre-approved .cube 3D LUT (luts.approved_at not null) → graded JPEG + WebP thumb
  5 upload          event-media/{project}/{event}/pro/{photo_id}/graded.jpg|thumb.webp (service role)
  6 insert photos   review_status='pending' → Realtime → /hq/photos (grouped by event, shooter)
  7 (Phase 10)      face embeddings → photo_faces (expires_at = event end + 30 days, DB trigger). NOT built in Phase 8:
                    InsightFace pretrained models are non-commercial research only, and embeddings need the consent flow
  8 cleanup         delete local file; originals remain on the camera card
```

- **Hosting:** Docker on a small Ubuntu VPS or Fly.io with a **dedicated IPv4**. Railway is ruled out because its TCP proxy exposes a single port, and passive FTP needs `FTP_PORT=2121` plus `PASV_MIN_PORT..PASV_MAX_PORT=30000..30020`, with `PASV_ADDRESS` as the masquerade IP.
- **Transport:** explicit FTPS is required by default (`FTP_REQUIRE_TLS=true`). Turning it off is a per-deployment decision for bodies that lack FTPS, and it sends credentials in clear text.
- **Same-day review (Phase 9):** `/hq/p/:id/photos` shows photos grouped by event and shooter. The default cull filter hides `cull_status='reject'`. Staff publish, hide or restore singly or in bulk; only `published` photos can match in a guest's Vault, and client roles see only published photos.

## 7. Photo Vault and the DPDP Act 2023

*This is the design position, not legal advice. Validate it against the DPDP Rules 2025 commencement schedule before launch.*

| DPDP requirement | Design |
|---|---|
| Consent must be free, specific, informed, unambiguous, by clear affirmative action (§6) | Vault enrollment is opt-in, behind an unticked checkbox, and separate from RSVP and every other feature. The notice names: purpose (find *your* photos), data (one selfie-derived vector; the selfie is not stored), retention, how to withdraw, and a contact. `biometric_consents.policy_version` records which notice was shown. |
| Notice in clear language (§5), optionally in Eighth-Schedule languages | Notice copy is versioned in `app_config.biometric_policy_version`. Translations are planned for Phase 10. |
| Withdrawal as easy as giving consent (§6(4)) | One tap → `withdraw_biometric_consent()`. It deletes the enrollment vector **immediately**, stamps `withdrawn_at`, and writes an audit row. Staff can run the same RPC for a guest who asks over WhatsApp. |
| Children (§9): verifiable guardian consent | `guests.is_minor` (age_group ≠ adult). The consent trigger rejects a minor's consent without `guardian_name` and `guardian_relation`. Guests can't consent for anyone else (RLS: own `guest_id` only). |
| Purpose limitation and erasure when the purpose is served (§8(7)) | Every biometric row has a non-null `expires_at`: event end (or project end) **+ 30 days**. `purge_expired_biometrics()` runs daily at 03:00 IST via pg_cron and deletes expired `photo_faces` plus any enrollment whose consent was withdrawn or has expired. |
| Bystanders (people who never enrolled) | `photo_faces` vectors are **anonymous**: no guest link, never returned to any client, and no client privilege on the table. They are compared only against a consenting guest's own enrollment, inside `match_my_photos()`. |
| Security safeguards (§8(5)) | Private buckets; 15-minute signed URLs; similarity threshold floor of 0.40 (callers can't loosen matching to fish for strangers' photos); vectors stripped from the audit trail; the embed API sits behind a bearer token on a private network. |

**Vault flow:** consent row (guest) → `vault-enroll` (selfie → worker `/embed` → `guest_face_enrollments`, service role) → `vault-photos` calls `match_my_photos(solo_only)` **with the guest's JWT** → signs the returned paths for 900 s. *Solo-only* means `photos.face_count = 1`.

## 8. WhatsApp AI intake

1. **Input:** pasted text, uploaded images/PDFs, or Android share (SW → IndexedDB → `/hq/intake`). Files go to `hq-files/{org}/{project}/internal/intake/…`, and a `whatsapp_intake_queue` row (`pending`) keeps the raw text and file paths **unchanged as evidence**.
2. **Extraction:** the `intake-extract` Edge Function calls **Claude Haiku 5.5 (`claude-haiku-5-5`)** through the official `@anthropic-ai/sdk`. Messages API with **structured outputs** (`output_config.format` JSON schema); images as `image` blocks; PDFs as base64 `document` blocks. Output goes to `extracted` + `model`, status → `extracted` (or `failed` + `extraction_error`). Check `stop_reason` before parsing. `ANTHROPIC_API_KEY` is an Edge Function secret only.
3. **Human approval:** the planner edits the proposed vendor, quote, items, terms and payment schedule side by side with the evidence. `approve_intake(id, payload)` (Phase 3 migration) writes vendors, quotations and items in **one transaction** and links `created_vendor_id`/`created_quotation_id`. Nothing reaches `vendors` or `quotations` without that call.
4. **Margins:** extraction treats vendor-quoted prices as **`vendor_cost`** (internal). The planner sets `client_price` at approval. For the V1 own-wedding case, both can be equal.

## 9. Realtime, alerts, push

- The `supabase_realtime` publication covers announcements, games, game_questions, game_responses, guest_captures, guest_wishes, photos, rsvps, whatsapp_intake_queue and gift_pledges. Delivery is filtered by RLS, so guests only receive rows they can read.
- Live alerts: HQ publishes an `announcements` row, which reaches open guest pages instantly. `push-send` (VAPID Web Push) reaches installed PWAs; on iOS, push needs the home-screen install. The HQ "Copy for WhatsApp Broadcast" formatter is pure client code (Phase 5).

## 10. Gifts (UPI)

- No payment processing: these are pledges plus reconciliation. `qrcode.react` renders `upi://pay?pa={upi_id}&pn={payee}&am={amount}&cu=INR&tn=…`. On Android, the deep link opens a UPI app. On iOS, the fallback is "Copy UPI ID" with a note that some apps cap payments scanned from a gallery QR image at ₹2,000.
- "I've sent my gift" creates `gift_pledges(status='pledged')`. HQ reconciles to `received` or `unmatched` and tracks `thank_you_sent_at`. `gift_experiences.pledged_amount` drives the chip-in progress bars.
- Wishes (`guest_wishes`) are deliberately separate from money.

## 11. Environments and secrets

| Where | Secret | Never in |
|---|---|---|
| Vercel (`VITE_*`) | Supabase URL, anon/publishable key, VAPID **public** key | — |
| Supabase Edge secrets | `ANTHROPIC_API_KEY`, `VAPID_PRIVATE_KEY`, `EMBED_API_URL`, `EMBED_API_TOKEN` | apps/web |
| Worker `.env` | `SUPABASE_SERVICE_ROLE_KEY`, `EMBED_API_TOKEN`, TLS cert/key | git, apps/web |

Production database: Supabase project `fjontfqusdhfksboiglb` (**ap-south-1, Mumbai** — chosen for latency to Indian guests, venue and worker). Deploy with `supabase db push` (migrations 001–029 applied). Enable pg_cron in the dashboard if the migration's guarded `create extension` is refused.

## 12. Known gaps and decisions log

- **2026-12-16.** Production Supabase project recreated in Mumbai (ap-south-1); the empty Frankfurt project was discarded. Anonymous sign-ins enabled; anon rate limit raised for venue Wi-Fi.
- **2026-12-16, Phase 0.** No Docker on the dev machine, so `npx supabase test db` (pgTAP) hasn't run yet. The PGlite gate (`npm run test:db`, 51 checks) runs the real migrations on Postgres + pgvector, but against *stand-ins* for the auth and storage schemas. Run pgTAP before the first production push.
- **2026-12-16, Phase 1.** Auth state is isolated per surface: `getSupabase('hq'|'guest'|'tv')` uses a separate `storageKey` each. `claim_invite` has no anonymity check, so a shared session would let a planner who previews an invite link bind their HQ account into `guest_sessions`. The HQ client also uses PKCE; guests and TVs never parse auth codes from the URL.
- **2026-12-16, Phase 1.** `projects.brand_config` (migration 003) is **content only** (couple names, monogram, tagline, hashtag) and guest-readable through `projects_audience_read`. Never put secrets or colors/fonts in it; colors and fonts belong to the design tokens. Migration numbers shifted: quote helpers are now 004, `approve_intake` 006 (005 is the Phase 4 payment-progress migration).
- **2026-12-16, Phase 1.** The guest magic-link bootstrap (PLAN Phase 5, bullet 2) was pulled forward, plus the invite and TV shells. The guest RSVP/schedule pages are still Phase 5.
- **2026-12-16, Phase 1.** HQ sign-in is a magic link plus a 6-digit code (`signInWithOtp` + `verifyOtp`), and Google. `shouldCreateUser` stays true because the owner bootstrap trigger needs a first sign-in; anyone else who signs up lands on a "not on the wedding team" screen and has no database access.
- **2026-12-16, Phase 2.** Phases 2 and 4 are built in one session as two commits (user's call); Phase 3 (intake) stays next. Quote rollups (`quotation_items` → `client_subtotal`, `quotation_item_costs` → `vendor_subtotal`) and accept-time price history are **security invoker** triggers in `004_quote_helpers.sql`, so RLS still applies and no new SECURITY DEFINER exists. A quote with no line items keeps a manually entered lump-sum subtotal.
- **2026-12-16, Phase 2.** Cost isolation in the UI is defence in depth: cost loaders in `features/quotes/cost-queries.ts` take `enabled = canSeeCosts(role)` and return before creating a request, and the cost panel only mounts for internal roles. RLS remains the gate. The pglite and pgTAP suites also fail if a vendor-cost column appears outside the four internal tables or a public view loses `security_invoker`.
- **2026-12-16, Phase 2.** The generated types model `numeric` as `number`, not the string CLAUDE.md describes. `src/lib/money.ts` accepts both for reading (bigint paise, no float math) and `toDbNumber()` only serialises validated decimal text for writes.
- **2026-12-16, Phase 4.** `005_payment_progress.sql` adds `v_payment_schedule_progress` (security invoker, client prices only) and hardens `decisions`: composite same-project FKs for `supersedes_id` and `related_quotation_id`, plus a `BEFORE INSERT` trigger that stamps `created_by`/`created_at` so the append-only log can't carry a spoofed author. The client also exports no update/delete for decisions (unit-tested), and the UI offers only "Supersede".
- **2026-12-16, Phase 4.** Vendor payouts (the cost side of payments) follow the quote-cost pattern: `features/payments/payout-queries.ts` is inert unless `canSeeCosts(role)` and the panel mounts only for internal roles. Budget category `planned_amount` is a target; when it is 0 the category's planned figure is the sum of its lines. "Committed" is the client total of an *accepted* linked quotation (existing `v_budget_lines`).
- **2026-12-16, planning.** An Android APK (Capacitor) is planned as a team-only HQ wrapper; guests stay on Vercel. Design in §13; it was renumbered to Phase 13 (2026-12-16) so it no longer collides with Phase 7: Disposable camera.
- **2026-12-16, Phase 3.** `006_approve_intake.sql` adds `approve_intake` / `reject_intake` as **security invoker** (no new SECURITY DEFINER): RLS still gates every write and the explicit checks only produce a clear 42501. All amounts travel as decimal strings. `extracted` is never overwritten on approval; the approved values live in the business tables. The Edge Function is named `intake-extract` (the brief said `extract-quote`; the existing stub and this document keep the old name).
- **2026-12-16, Phase 3.** `intake-extract` runs **as the caller** (their Authorization header, anonymous sessions refused) and uses no service-role key; internal staff can already read `internal/intake/` files and update the queue. The extraction schema makes every field a required string with `""` for unknown, because structured outputs cap optional and union-typed fields. HEIC attachments are stored as evidence but skipped by the extractor, which reports it. Stored `extraction_error` is a short code, never content.
- **Known gaps (Phase 3).** (1) The Edge Function is deployed and passed a live paste-extract-approve smoke test, but was never typechecked locally (no Deno), and the live approval was a lump-sum quote, so the itemised path has not been seen on live data. (2) pgTAP `005_approve_intake.test.sql` has not run (no Docker). (3) The review form has no event picker, so quotes are created without `event_id`; the extracted event hint goes into the notes. (4) The Android share-sheet flow is unverified on a device.
- **Known gaps (Phase 4).** (1) pgTAP `004_ops.test.sql` has not run (no Docker). (2) Task assignees list members as role + short id until `profiles` becomes readable to teammates (the Phase 1 gap). (3) Payment receipts are shown through 15-minute signed URLs; there is no inline preview. (4) The overview headcount reads `v_catering_headcount` and stays empty until Phase 5 RSVPs exist.
- **Known gaps (Phase 2).** (1) The one-time `/legacy-starter` importer was skipped: that folder does not exist in the repo. (2) The manual client_admin network-tab check is pending until a Resend sending domain is verified. (3) pgTAP (`003_quote_margin_isolation.test.sql`) has not run: no Docker. (4) Vendor portfolio files are signed only for internal staff, because they live in the org-internal `_org/` area; clients see captions only.
- **Known gaps (Phase 1).** (1) `profiles` is own-row-only RLS, so Settings shows other members as role + short id, not names; a later policy is needed. (2) Fraunces is named in the `invite` and `tv` themes but not bundled, so those headings fall back to Georgia until the font is self-hosted (needed for offline anyway). (3) The TV wall never prompts for a service-worker update; it picks one up on the next manual reload. (4) Owner sign-in is verified on the real project (email link + code via Resend). Custom SMTP currently uses Resend's test sender, which only emails the Resend account owner; a verified domain is required before any other HQ user (client_admin, family) can sign in. The Google provider is not configured.
- **2026-12-16, Phase 5.** Scope: announcements, push and the WhatsApp formatter moved to Phase 5b; the UPI card, basic wishes and the TV wall were pulled forward. `008` drops `guest_read` on `guests` and `households` (both exposed contact details or HQ notes) in favour of `my_household()`, and scopes guest reads of `menu_items` to events the guest can see. `guest_travel` has no internal-notes column on purpose: the household can read its whole row. The wall gets RSVP counts from a definer RPC and polls every 30 s, because RLS hides `rsvps` from displays and Realtime doesn't announce a wish that becomes unreadable.
- **Known gaps (Phase 5).** (1) pgTAP `006_guest_portal.test.sql` has not run (no Docker). (2) Browser checks ran against mocked Supabase only. (3) A display session can still read invitation-only events and their menus, plus `projects.upi_id`, through PostgREST; the wall UI doesn't show them, but RLS doesn't stop a holder of the display link. (4) `venues.notes` is readable by guests and displays. (5) The UPI URI parameters were not checked against the NPCI linking spec or tried in a real UPI app.
- **2026-12-16, TV RLS.** `011_tv_rls_tighten.sql` closes Phase 5 gap (3): displays read only `is_public` events and their menus, and lose their `projects` row entirely (column privileges can't separate displays from guests or HQ, which share the `authenticated` role). The wall header comes from `display_project()`; guests keep the row for `upi_id`.
- **Known gaps (TV RLS).** (1) pgTAP `007_tv_rls_tighten.test.sql` has not run (no Docker). (2) `venues`, published `announcements`, non-draft `games` and approved wall `guest_captures` are still project-wide for displays, including rows tied to invitation-only events. *(Closed since: announcements by 014, games by 017, venues and wall captures by 019; `venues.notes` stays readable, see Phase 6.)*
- **2026-12-16, UPI constraint.** The `projects.upi_id` check from 001 used `{2,256}`, above Postgres' 255 regex repetition limit, so every non-null write failed. `012_fix_upi_id_constraint.sql` recreates it with `{2,255}`. pgTAP `008_upi_id_constraint.test.sql` has not run (no Docker).
- **2026-12-16, Phase 5 manual gate.** The owner verified the invite flow, the RSVP headcount and the TV wall by hand, closing Phase 5 gap (2) for those paths. Still open: gap (5), the UPI card in a real UPI app, and the pgTAP runs.
- **2026-12-16, private grants.** 001's blanket `grant execute on all functions in schema private to authenticated` covered `private.grant_bootstrap_owner(uuid)`, a definer function with no auth check, so any session that could call it (including anonymous ones) could become org owner. `013_revoke_bootstrap_owner.sql` revokes it. New definer functions in `private` must revoke from `public, anon` and, unless a policy or invoker function needs them, from `authenticated` too. pgTAP `009_revoke_bootstrap_owner.test.sql` has not run (no Docker).
- 2026-12-16, Phase 5b (announcements, WhatsApp messages, Web Push; 014-016):
  - Announcements are readable by guests and TVs only when live and either global or tied to an event that reader can see. `published_at` is stamped by a trigger. Guests treat Realtime as a refetch signal, with focus refetch and a 60 s poll, because an unpublish produces no event they are allowed to receive.
  - A guest may hold several invite links, because only hashes are stored and an RSVP reminder needs a link without signing the family out. Reissuing still deletes all of them and revokes all sessions.
  - A push subscription belongs to a guest session and stops receiving when that session is revoked. Clients write only through definer RPCs; endpoints are limited to known push services in both the table and the function. Sending is once per announcement, claimed with the caller's JWT before the service role is used.
  - The server has no plaintext token, so the invite page stores its own path in IndexedDB on the guest's device at opt-in and the service worker opens that on tap. This is the one place the app itself persists a plaintext invite token, and it is client-side only.
  - Invite routes swap in `invite.webmanifest` (no `start_url`), since the app manifest starts at `/hq`.
  - Unverified: pgTAP 010 not run (no Docker); no run against hosted Realtime, the Edge runtime (incl. `npm:web-push`), a push service or an iPhone home-screen install. 014-016 were applied to production on 2026-12-16 and `database.ts` regenerated from it.
  - A browser push subscription is bound to the VAPID public key it was created with, and the push service answers 410 when the server signs with another. The key in `VITE_VAPID_PUBLIC_KEY` and the `VAPID_PUBLIC_KEY` secret must be the same; compare them by SHA-256, since `supabase secrets list` shows digests. The invite page replaces a subscription whose key differs, and `push-send` logs the push service's status (never endpoints or keys).
  - Deploy order matters: 014 before the announcements UI goes live, otherwise the old project-wide read policy shows private-event announcements to every guest and the TV.
- 2026-12-18, Phase 6 (games: trivia and live polls; 017–019):
  - **Scope.** Trivia and poll are playable. `scavenger_hunt` and `bingo` stay in the schema but the builder only offers trivia and poll and `game_response_guard` rejects the other kinds; they wait for Phase 7 guest uploads. HQ builder, guest play and the TV takeover/reveal/standings are built.
  - **Visibility (017).** Guests and displays read a game only when it is non-draft and global or tied to an event they can see; displays also need `show_on_wall`. A question is readable only after it has been opened, so nobody can look ahead. Guests lost direct SELECT on `game_responses` (they could read their own `is_correct` while a question was still open); they read `my_game_answers()` instead. Displays have no policy on responses at all.
  - **Play and RPCs (018).** The guard, live controls and read RPCs are in the §4.4 and §5 tables. `games.current_question_id` is now a composite FK, so it always points at a question of the same game. The leaderboard counts closed questions only, so it can't leak who is right while a question is open. `game_answer_keys` stays INTERNAL: family and client admins can build questions, the planner sets the answers, and the UI loader is inert for other roles (unit-tested).
  - **TV names.** The wall and the guest leaderboard show **first name + last initial** (`Priya S.`), top 10, with no ids; a one-word name stays as is (`Priya`). The wall gets results by polling every 5 s while it runs (displays can't read responses), with Realtime on `games`/`game_questions` as a refetch signal. An open question takes over the whole wall; the answer reveal (10 min) and standings (ended games for 2 h) join the rotation.
  - **Wall scope (019).** Closes TV RLS gap (2): venues and approved wall `guest_captures` are now readable only through events the reader can see.
  - **Known gaps (Phase 6).** (1) `venues.notes` is still readable by anyone who can read the venue, guests and displays included; column privileges can't tell them apart from HQ, so keep venue notes guest-safe. (2) pgTAP `011_games.test.sql` (49 assertions) has not run: no Docker on this machine. (3) Browser checks ran against a mocked Supabase (HQ at 1280×800, guest at 360 px, TV at 1920×1080: zero console errors, no horizontal overflow). The owner then ran HQ → guest phone on production (2026-12-18); the TV wall has not been watched on a real screen yet. (4) The two-guest-same-name case is not disambiguated on the leaderboard (`Priya S.` twice). (5) Hunt and bingo are deferred past Phase 7.
- 2026-12-18, update prompt (fix `e197e9f`). The "A new version is ready" Reload button never worked, because of a Phase 1 bug: `sw.ts` activated a waiting service worker only for the bare string `'SKIP_WAITING'`, while workbox-window (behind `registerSW`) posts `{ type: 'SKIP_WAITING' }`. The new worker stayed waiting, so Reload did nothing and the page kept the old build until every tab was closed. It surfaced when the owner opened an invite link after the Phase 6 deploy. `src/shared/sw-messages.ts` (`isSkipWaitingMessage`, unit-tested) now accepts both forms. The message goes to the *waiting* worker, so a stuck device recovers once the fixed build is the waiting one; until then, closing every tab and window of the site lets the waiting worker take over. Lesson: the earlier mocked-browser gates never exercised a real service-worker update, so any change to the PWA lifecycle needs a manual two-build test (deploy A, open, deploy B, tap Reload). The invite link was never at fault: do not reissue it for this, because reissuing signs out every bound device.
- 2026-12-18, Phase 7 (disposable camera, Instax, live wall; 020, 021, applied to production the same day):
  - **Holes closed.** The Phase 0 camera backend let a guest insert `kind = 'instax'` (skipping the reveal lock), point a row at another guest's path, upload objects with no row (bypassing the film counter), and keep editing a shot after approval; the storage wall branch still exposed private-event approved bytes after 019 scoped the rows. See the 020 header.
  - **Decisions.** `events.camera_kind` (null = camera off, default `disposable`) drives `kind`. Uploads are row-first, so objects are capped by the quota. `event-media` stays at 25 MB and WebP/JPEG (pro photos share the bucket); the 1.5 MB cap is the guest's *declared* `bytes`, so the worst case is quota × 25 MB per guest. Safari cannot encode WebP from a canvas (verify on a real iPhone), so the client checks the encoded `blob.type` and falls back to JPEG, and the path allows `.jpg`. HQ moderation lives at `/hq/p/:id/wall`; `photos` stays Phase 9. A NULL `reveal_at` now means locked, not revealed. Hunt photo proofs and bingo moved to Phase 7b.
  - **Moderation identity.** `moderated_by`/`moderated_at` are not on `guest_captures` (guests and the TV read those rows). An AFTER trigger on `guest_captures` writes `guest_capture_moderation` (HQ project members read it, no client write privilege) and deletes the record when a guest's caption edit or unpin sends a shot back, or HQ restores it to pending.
  - **Retries never spend a frame.** The client makes the capture id, saves the shot in IndexedDB, then sends the row and the file. A retry first checks whether the row exists and skips the insert: re-inserting would fail on the last frame, because the quota trigger counts the existing row against itself before the unique violation is reached.
  - **Privacy.** The client redraws every picture onto a canvas and re-encodes it, so EXIF and GPS never leave the phone (browser-checked with a GPS-tagged JPEG). Guests get 15-minute signed links for their own shots; the TV gets 5-minute links, reused until 90 s before they end and dropped as soon as a photo leaves the wall's list. A photo with no object in storage is skipped on the wall and shown as "Upload incomplete" in HQ, and the database refuses to approve it.
  - **Known gaps (Phase 7).** (1) HQ can approve before `reveal_at`, and approved wall bytes ignore the lock by design; HQ gets a warning for disposable rolls. (2) pgTAP `011_games` and `012_camera_wall.test.sql` have not run (no Docker). PGlite cannot model bucket limits or Storage's real metadata, so `scripts/check-storage-mime.mjs` ran against production (2026-12-18, 4 of 4): `text/html` named `.webp` is rejected by the bucket's MIME limit, a `.webp` name with an `image/jpeg` type by the upload policy, a real WebP is accepted, and an upsert is refused (no UPDATE policy). Storage checks the *declared* content type and does not sniff bytes, so HTML bytes claiming `image/webp` are untested; the bucket is private and links are short-lived. (3) Browser checks used a mocked Supabase and Chromium's fake camera. The owner then ran production (2026-12-18, deploys `6b5f337` and `57dd089`): phone camera, upload and server quota (23 of 24, then 22 of 24 frames left), HQ queue and approval, the live wall showing the approved photo, and unpin/hide removing it all worked. **Still unchecked on real devices:** the disposable reveal lock and unlock timing on a phone (including the 15 s reveal-boundary signing retry), the Instax develop animation and absence of the pre-reveal warning on a phone, and iPhone Safari (the `.jpg` canvas fallback and the `capture` input). A 1×1 unpinned test shot from the MIME script remains in Engagement Trial. (4) Signed links already handed to the TV stay valid until they expire (up to 5 minutes after an unpin). (5) The pending-shot queue holds the picture in the guest's IndexedDB until it is sent; a shot whose row was refused for good (roll finished, camera off) is discarded with a message. (6) A guest who clears site data with an unsent shot loses it, and its frame stays spent. (7) Signing retries: a missing link is re-checked every 15 s while the shot only just became viewable (within 5 minutes of the reveal, or of being taken for Instax) and every 10 minutes otherwise, so a reveal that lands a moment before the page's clock agrees doesn't leave "didn't finish sending" on screen, while old orphans don't make Storage work hard (`features/camera/lib/signing.ts`, unit-tested).
- 2026-12-18, Phase 7 note: HQ client-role members (client_admin, family, viewer) can read `guest_capture_moderation`, so they see which planner decided a shot. Guests and displays can't.
- 2026-12-18, Phase 7b (hunt and bingo photo proofs; 022–024, applied to production `fjontfqusdhfksboiglb` the same day; `game_proof_moderation` and the three migrations are logged here):
  - **Decisions.** Proofs are **separate from `film_quota`**: a proof never spends a camera frame and works with the camera off; it is bounded by one response per prompt per guest and at most 3 attempts. Editors (`can_edit_project`) review; viewers are read-only. Capture is **camera only** (`<input capture="environment">` into the existing canvas re-encode, so EXIF and GPS never leave the phone). Hunt and bingo games **must have an `event_id`** (enforced in the builder and the guard). Bingo squares are a game's prompts in `(sort, id)` order; lines count **approved** squares only and are computed in `private.bingo_lines`. Wall consent is two-sided like the camera: the guest's `share_on_wall` and HQ's `featured`.
  - **Approving with 0 points awards the prompt's full points** (the database defaults it; HQ may also give a smaller number, never more). The review UI says so next to the points box, and typing an over-max number is refused before any request.
  - **Stricter than the brief.** (1) An **approved proof cannot be replaced at all** (`P0001`), rather than resetting to pending: approved bytes are what the wall and the score rest on. Toggling `share_on_wall` does not reset approval, but turning it off un-features. (2) **Other guests get no read of proof bytes**, shared or not; only the owner, HQ, and a display for an approved + shared + featured proof. (3) `guest_proof_read` is a narrow own-rows SELECT policy on `game_responses` (only rows with `proof_status`), added because `UPDATE ... WHERE` needs SELECT; trivia and poll answers stay unreadable to guests.
  - **Moderation metadata** (reviewer, time) lives only in `game_proof_moderation`, so no planner id is on a row a guest or the TV can read; `first_line_at` for bingo ties comes from it inside a definer function and is never returned as an id.
  - **Known gap: orphaned objects.** A rejected proof's old attempt object stays in `event-media` after the guest resubmits (there is no guest delete or overwrite policy and the new attempt needs a new name), so a guest can leave up to 3 objects per prompt (about 4.5 MB at the 1.5 MB client cap). Deleting a game or prompt removes the rows, not the objects. A janitor job that removes `proof/` objects with no matching `proof_path` is not built. Storage does not enforce the 1.5 MB size (the bucket cap is 25 MB shared with pro photos), only the declared `proof_bytes` check on the row, so the worst case is prompts × 3 × 25 MB.
  - **Live verification.** The owner verified Phase 7b end to end on production (`bf566bd` with 022–024 applied) and reported it working. Still pending: pgTAP runs (no Docker), iPhone Safari and installed-iPhone Web Push, and real-app UPI.
  - **Known gaps.** (1) pgTAP `013_proof_games.test.sql` (30 assertions) is written and has not run (no Docker). (2) The scripted browser check used a mocked Supabase; the live check above covers the real upload, signed-link and RLS path, but not an iPhone. (3) A bingo card appears on a guest's phone only when all size² squares are open, because a guest can't read unopened prompts and a square's number is its place among all of them; HQ opens the whole card at once. (4) `my_game_proofs` returns no timestamp, so the phone's short signing retry is keyed to when it first saw the proof. (5) `scripts/check-storage-mime.mjs` was not extended to proof paths.
- 2026-12-18, Phase 7c (Games tab and Bride Side vs Groom Side; 025–027, applied to production `fjontfqusdhfksboiglb` the same day):
  - **Tabs.** The guest bar is now five one-word tabs: `Itinerary · Games · Camera · Photos · Wishes` (`grid-cols-5`, 72 px each at 360 px, 64 px tall). `games` left the Itinerary tab's `covers` and has its own trophy tab.
  - **Side model (025).** `guests.side` (`bride|groom`) is an HQ override or the guest's own one-time pick (`side_chosen_at` marks a pick). The **effective** side is `guests.side`, else the household's side when it is `bride` or `groom`; `both` or unset households let the guest pick once. Guests have no UPDATE policy on `guests`: they call `set_my_guest_side`, and a `BEFORE UPDATE` trigger (`guest_side_guard`) enforces the same rule for any other path (a guest may only go empty → side on their own row; HQ editors and system callers may set or clear; an unchanged `side` keeps `side_chosen_at`). A pick needs the battle switched on first.
  - **Hard-gated side rounds (026).** `games.side_scope` is `both|bride|groom`. Everyone can see and browse a side round; `game_response_guard` (new answer) and `game_response_update_guard` (replacing a rejected proof) refuse a guest session whose effective side differs (`42501`). The gate keys on `current_guest_id()`, not `auth.uid()`, so HQ review, an HQ move of a guest, and a guest turning `share_on_wall` off are never blocked.
  - **Battle switches.** `projects.side_battle_on`, `side_battle_rule` (`total|average`) and `side_battle_finale_at` are written only by `set_side_battle`. The finale time survives a rule switch and is cleared when the battle is turned off, so re-enabling never flashes a stale winner. Winner: `total` compares totals; `average` compares by cross-multiplying whole numbers in `bigint` (no float), an exact tie is a **draw**, and a side with players leads a side with none.
  - **Standings (027).** Points are computed live from the response rows, not stored per side, so one source of truth feeds the leaderboards and the battle; the bingo line bonus comes from `private.bingo_lines`, which returns one row per guest per game, so it is counted once. The cost: a guest who picks late brings earlier points with them, and an HQ move shifts that guest's history to the other side. `game_leaderboard` and `game_bingo_lines` were dropped and recreated with the **same arguments** and one extra trailing `side` column, so the previously deployed client keeps working.
  - **UI.** Guest `/games`: one-tap side picker with the "choose once" copy before the tap, tug-of-war bar drawn from the deciding figure (both totals and averages always written out), `All / Bride Side / Groom Side` sections (All = every round; sections appear only once a round is tagged), other-side rounds visible but not playable, `Bride`/`Groom` text badges on leaderboard rows. HQ: a per-guest side select with counts on Guests; a side picker in the game builder that warns when a side round exists while the battle is off; a Team Battle panel (on/off, rule, totals, players, average, leader, Declare winner / End the finale; viewers read only). TV: a read-only battle slide (≥24 px, no controls) at the end of the rotation once someone has scored, and a declared finale takes over the wall but **never ahead of an open question** (`wallTakeover`, unit-tested). `--wh-bride` / `--wh-groom` are tokens per theme; a side is always also spelled out in words.
  - **Lesson.** The TV standings hook first subscribed to the same `tv-games-<project>` Realtime channel as the games hook; supabase-js returns the existing channel for a name and `.on()` after `subscribe()` throws, which blanked the whole wall. Only the browser check caught it. A second hook on a shared channel must pass no subscription and rely on its poll.
  - **Known gaps (Phase 7c).** (1) pgTAP `014_side_battle.test.sql` (24 assertions) is written and has not run (no Docker). (2) The browser check used a mocked Supabase (84 checks: guest 360 px, HQ owner and viewer at 1280×800, TV at 1920×1080, zero console errors, no overflow); the owner has since checked it on a real phone and a real TV wall (2026-12-18). (3) A side pick is one tap with the warning shown above the buttons, not a second confirm step. (4) Standings refresh on a 15 s poll on phones and 10 s on the wall, since scores can't be announced to those roles over Realtime. (5) A guest the household does not place and who never picks stays out of the totals. (6) A side round left active while the battle is off stays playable by guests already placed by household or HQ; HQ is warned in the builder and the games list.
- 2026-12-18, Phase 7d (walk-in join; 028, applied to production the same day):
  - **Shape.** A walk-in is an ordinary `guests` row with no household and `self_joined_at` set. Joining also mints a personal invite token, so the existing `/invite/<token>` shell, `claim_invite` and second-device recovery work unchanged; no parallel guest system.
  - **Limits are server-side.** Restrictive policies (`walk_in_block_insert/update`) stop a walk-in writing `rsvps`, `guest_travel`, `gift_pledges` and `biometric_consents`. The last one also keeps them out of face matching, since `match_my_photos` needs consent. Games, camera and wishes are untouched (wall posts still wait for HQ). `private.is_walk_in()` is false for every non-guest caller, so HQ is unaffected. HQ clears `self_joined_at` to promote someone. The UI hides the other tabs and redirects their sections to Games, but that is only convenience.
  - **The code.** One per project in `project_join_links`, stored only as sha256 like invite tokens, with no client write path and column-level read (never the hash). HQ sees the code once at creation or rotation; losing it means rotating. Rotating stops the old QR but never signs walk-ins out, because each has their own token.
  - **Bounded door.** A per-project cap (HQ-set, default 50, max 500), a 10-joins-per-minute throttle, a device that already has a guest session cannot join, joining can be switched off, and join attempts reveal nothing about why a code failed. Names are one first name (≤ 30 characters) and one letter with no digits, markup or control characters, matching the wall's "Priya S." style; the check is locale-independent on purpose (Devanagari and accented names pass).
  - **Lesson.** The first QR in the HQ card was a solid black square: `--color-*` tokens are `@theme inline` and don't exist as runtime variables, so an SVG attribute `var(--color-fg)` fell back to black. The runtime variables are `--wh-*` (as the UPI QR already uses). The assertions passed; only looking at the screenshot caught it, so the browser check now reads the QR's computed colours.
  - **Known gaps (Phase 7d).** (1) pgTAP `015_walk_in_join.test.sql` (23 assertions) is written and has not run (no Docker). (2) The browser check used a mocked Supabase; a real phone scan of the printed QR has not been done. (3) Anonymous sign-ups are only limited by Supabase's own rate limits plus the per-project cap and throttle; a determined person with the code could fill the cap, so HQ can lower it, rotate the code or switch joining off. (4) Someone who clears their browser data loses the saved link and can only get back in through an HQ-issued link or by joining again as a new walk-in. (5) A walk-in's name is self-declared and unverified; HQ can see and remove them in Guests.
- 2026-12-19, Phase 8 (media worker ingest; 029, applied to production the same day):
  - **Scope change: no face embeddings.** InsightFace's pretrained models (buffalo_l) are licensed for non-commercial research only (InsightFace docs, checked through Context7), the org is an agency, and storing vectors for everyone photographed before a consent screen exists is a DPDP problem. Phase 8 detects faces only to count them and to score blinks (MediaPipe Face Landmarker, in memory, nothing but two numbers stored). Embeddings, a licensed model and a backfill for published photos are in Phase 10.
  - **Guards (029).** The worker is the service role, which skips RLS but not triggers or foreign keys, so the rules live there: credentials need an argon2id hash, a same-org LUT and at most 14 days, and are immutable apart from rename, LUT, shortening and revoking; `photos` cite a credential only of their own project and event (composite FK), carry the exact `pro/{id}/` paths, start `pending`, and keep hash and paths fixed; `photo_faces.expires_at` can only be shortened and `event_id` is taken from the photo. No new table, view or definer function.
  - **Worker rules.** Login is argon2id with an equal-cost check for unknown users and a per-IP lockout; the jail is `INGEST_ROOT/<credential id>/` with permissions `elmw` (no read, delete, rename or append). TLS is required on both control and data. Revoking a credential discards anything it uploads afterwards. Dedupe is checked before any grading or upload, objects are uploaded before the row, and a failed or raced insert deletes the objects it wrote. Graded and thumbnail files carry no EXIF, GPS or serial numbers; only the ICC profile is kept.
  - **Library notes.** `pyftpdlib` enforces `tls_data_required` at `PASV`/`PORT`, not at login (login succeeds after `AUTH TLS` alone; any transfer without `PROT P` is refused with 550). The installed supabase-py 2.x takes storage options as `file_options={"content-type": …, "upsert": "false"}`; the docs for the newer main branch use keyword arguments, so `supabase<3` is pinned. The MediaPipe `face_landmarker.task` model is operator-supplied and not in git: its licence could not be confirmed through Context7, so read the model card before commercial use.
  - **Lesson.** The gate caught what the tests could not: a complete 5.4 MB phone JPEG was quarantined because verification required the file to end with `FF D9`, and no fixture had data after the end marker. Truncation is now decided by Pillow's strict decode. Test fixtures should be shaped like real device output, not only like what our own code writes.
  - **Verification.** Local run on `127.0.0.1` with a self-signed certificate against production (Engagement Trial, 2026-12-19): one `pending` row and two objects, a duplicate made no second row, a truncated file was quarantined, a revoked login got 530; the test rows, credentials and objects were then deleted.
  - **Known gaps (Phase 8).** (1) pgTAP `016_media_ingest.test.sql` (20 assertions) is written and has not run (no Docker). (2) `MediaPipeDetector` has no automated test (it needs the model file), and `face_count` / `blink_score` have not been checked on a real face. (3) No real camera body or phone FTPS client has been tried, and nothing is deployed (a VPS or Fly with a dedicated IPv4 is Phase 12). (4) No retention period for pro photos is defined yet; decide before Phase 10. (5) A crash between uploading the objects and inserting the row leaves orphaned objects; the restart sweep re-ingests the file, which creates a new photo id. (6) The graded JPEG is re-encoded at quality 90, so it is not the camera original (originals stay on the camera card). (7) The service-role key was pasted into a chat during the gate and should be rotated.
- 2026-12-19, Phase 9 (HQ photo review; 030, applied to production the same day):
  - **Decisions.** Only internal staff (owner, planner, staff) review; client_admin, family and viewer read. Client roles see **published photos only**, rows and `pro` bytes, so a blink or a reject is never shown to the family by accident. Actions are Publish, Hide and Restore; `rejected` stays in the enum but HQ cannot set it. No camera-credentials screen (credentials stay CLI-only).
  - **Bulk is all or nothing.** `set_photo_review` raises if any chosen photo is unknown, can't make the move, or is still uploading, rather than skipping some and reporting a count (a silent partial result is worse for a reviewer). The page offers an action only when every selected photo allows it, and caps a selection at 500, the database limit, so one click is one atomic call. Already-in-target photos are no-ops.
  - **`reviewed_by` stays on `photos`.** Client roles can read it on published rows (a staff user id); guests, walk-ins and TVs can't read `photos` at all, and the page never selects the column. The full trail is in `audit_log` (`photos_review_audit`). If clients shouldn't see staff ids, move it into an HQ-only table like `guest_capture_moderation`; not done because the id is low-sensitivity and one table keeps the guard simple. Restoring to waiting clears `reviewed_by` and `published_at`.
  - **Vault gate hardened.** `match_my_photos` now also requires `p.project_id` to be the guest's project and `guest_can_see_event`. Tested: waiting, hidden and restored photos never match; neither does a published photo of an event the guest isn't invited to; walk-ins and displays get nothing.
  - **Frontend.** `features/photos`: filters run in the query (cull, faces, blink), tab counts come from `v_photo_review_counts` (they ignore the face and blink filters). Thumbnail links are cached (`sign-cache.ts`) and re-signed only when new or two minutes from expiry; a missing object is "Upload incomplete" and can't be published from the UI. Realtime topic `hq-photos-{project}` is only a refetch signal, debounced 1.5 s so a worker burst is one refetch, plus a 30 s poll (clients get no Realtime events for waiting photos, because RLS filters them).
  - **Verification.** `npm run verify` green: Vitest 527/527, `test:db` 1024 checks (110 new: transitions, spoofed columns, atomic bulk, every non-staff caller refused, client and guest visibility of rows and bytes, the vault gate, view and grants). Mocked-browser check at 1280×800 for owner, viewer and client_admin (a Python Playwright run in a venv outside the repo; zero overflow, no console errors beyond one injected 400): grouping, cull filter, bulk publish, refused publish changes nothing, keyboard selection, viewers see no controls and only ever request published rows. `rls-privacy-audit` passed on the migration and on the frontend.
  - **Known gaps (Phase 9).** (1) pgTAP `017_photo_review.test.sql` (23 assertions) is written and has not run (no Docker). (2) Not yet checked on production with a real ingested photo (worker, then publish, then a client login). (3) The `storage.objects` existence checks run against a PGlite stand-in; the hosted Storage behaviour for them is untested. (4) The UI decides "upload finished" from the thumbnail only; the database checks both objects and refuses otherwise. (5) No retention period for pro photos is defined yet (still to decide before Phase 10). (6) The earlier open items are unchanged: pgTAP `011` to `016`, iPhone Safari and installed-iPhone push, real-app UPI, the MediaPipe face check, real camera and worker deploy (Phase 12).
- 2026-12-19, Phase 9b (HQ guest memories; no migration):
  - **What.** `/hq/p/:id/memories` lists every `guest_captures` row, shared on the wall or not, so the hosts can collect memories from all guests. Open to all HQ members (internal and client roles), read-only; single-photo and zip-part downloads. Nothing in the database changed: HQ members already read every capture row and its `guest/` bytes (`can_read_event_media`), and other guests, walk-ins, the TV and other organisations still do not. The wall badge comes from `pin_to_wall` and `wall_status` on `guest_captures` itself (no moderation table), so every HQ role gets the same label; checked in `rls-check.mjs`.
  - **Decisions.** Disposable shots are visible straight away. **No notice to guests** that their photos are kept: the guests chose to use the app's camera; revisit as a UX and DPDP item before real client weddings and an agency launch.
  - **Downloads.** A single photo is fetched as a Blob and saved through an object URL, because a cross-origin `<a download>` ignores the file name. A zip part holds at most 100 photos; "download all" covers every matching row across pages (cap 5,000), and first reports "N ready, M still uploading" (an unfinished upload is left out, not an error). Links are signed per part, right before that part downloads, fetched six at a time into a stored (uncompressed) streaming zip (`fflate`, loaded on demand). File names carry the project-time-zone timestamp to the second plus the first four hex digits of the photo id, so burst shots never collide; Unicode is kept, Windows-reserved characters, control characters and trailing dots or spaces are removed. Guest-name search runs in PostgREST (`!inner` join + `ilike`).
  - **Realtime.** `guest_captures` is in `supabase_realtime` (001), so `hq-memories-{project}` gets pushes (debounced 1.5 s) with the 30 s poll as backup.
  - **Shared code.** `sign-cache` moved to `src/lib` and `signEventMedia` added in `src/lib/signed-urls.ts`; Photos uses both and its tests are unchanged and green.
  - **Known gaps (Phase 9b).** (1) Guest shots are re-encoded at most 1600 px with EXIF stripped: fine for sharing and albums, not for large prints. (2) No thumbnails for guest shots (the grid loads the full image, lazily). (3) No retention period for guest or pro photos yet; settle with the pro-photo retention before Phase 10. (4) Guest-photo face matching stays out of Phase 10. (5) `client_admin` and `family` could delete a guest capture row through the API (the Phase 7 tier policy was `for all`); fixed by 031 (see the next entry). (6) Not yet spot-checked on production with real guest photos. (7) No pgTAP file, since there is no migration.
- 2026-12-19, 031 (guest capture write guard; applied to production the same day):
  - **Why.** The EDITOR tier gave `guest_captures` one `hq_write ... for all` policy on `can_edit_project`, which is also true for `client_admin` and `family`, so a client user could delete a guest's photo row or insert one on a guest's behalf. Checked and already fine: guests, walk-ins and displays have no DELETE policy; `guest_capture_moderation` is select-only; `event-media` DELETE on `storage.objects` is internal-only (001).
  - **What.** `hq_write` is split into `hq_insert` and `hq_delete` (both `is_project_internal` and `can_edit_project`) and `hq_update` (unchanged `can_edit_project`, so `family` and `client_admin` keep hiding and approving shots on the wall). Guests still upload through their own `guest_insert` policy. The app never inserts or deletes captures as HQ (hiding is an UPDATE of `wall_status`), so no flow changes. No schema or RPC change, so no type regeneration. Down-migration note is in the file header.
  - **Tests.** `rls-check.mjs` (1138 checks): family, client_admin, viewer, other guests, an uninvited guest, a walk-in, the TV, an anonymous "owner" and another organisation's owner insert and delete 0 rows; owner, planner and staff still insert and delete (rows and bytes); the guest still uploads their own shot and cannot insert as another guest; family and client_admin can still hide a shot. With 031 removed, the family and client_admin checks fail, so they are not vacuous. pgTAP `018_guest_capture_delete_guard.test.sql` is written and **unrun (no Docker)**.
- Before launch, replace the SVG PWA icons with 192/512 PNGs for wider Android install support.
- The vault status RPC lands as a later migration in its phase (`approve_intake`, `game_leaderboard` and the WhatsApp formatter have shipped).

## 13. Android APK packaging (Capacitor) — planned, "Phase 13"

*Design only; nothing here is built yet. See PLAN.md "Phase 13 — Android APK Packaging (Capacitor)".*

**Scope.** A signed, sideloadable `.apk` of **HQ for the planning team**. Guests and TV walls never use it: `/invite/:token` and `/e/:slug/tv` stay on Vercel and open in the browser, so guest access needs no install and no app-store review.

```
 Planner's phone                                   Vercel / Supabase
 ┌──────────────────────────────┐                  ┌───────────────────────────┐
 │ Wedding HQ .apk (Capacitor)  │  supabase-js     │ Supabase (unchanged)      │
 │  WebView @ https://localhost │ ───────────────► │ Auth · RLS · Storage      │
 │  bundled apps/web/dist       │                  └───────────────────────────┘
 │  native ShareTarget plugin   │
 └──────────────▲───────────────┘                  ┌───────────────────────────┐
   WhatsApp → Share → Wedding HQ                    │ Vercel: apps/web (PWA)    │
                                                    │  /invite/:token  /e/…/tv  │ ◄── guests, TV (browser)
                                                    └───────────────────────────┘
```

| Concern | Decision |
|---|---|
| Packaging | `@capacitor/core` + `@capacitor/android` in `apps/web`; `webDir: dist`; `server.androidScheme: 'https'`; `android/` is committed, build outputs and keystores are not. |
| Runtime differences | Inside the WebView `window.location.origin` is `https://localhost`. Guest-facing links must come from the public `VITE_PUBLIC_WEB_URL`, never from `origin`. The service worker is **not registered** in the APK: assets are bundled, updates ship as a new APK, and SW `share_target` does not exist in a WebView. |
| Auth | HQ signs in with the **6-digit email code**. The email-link and Google flows redirect to a browser origin and cannot return into the app. Auth stays isolated per surface (`getSupabase('hq')`); the APK only ever uses the HQ client, so a guest session can't be created inside it. |
| Share intents | Capacitor has no built-in `ACTION_SEND` handler. `MainActivity` (`singleTask`) declares `ACTION_SEND` / `ACTION_SEND_MULTIPLE` filters for `text/plain`, `image/*`, `application/pdf`; a small in-repo plugin reads `EXTRA_TEXT` / `EXTRA_SUBJECT` / `EXTRA_STREAM` at cold start and in `onNewIntent`, copies streams to app cache and emits `shareReceived`. A JS adapter writes the **same `share-inbox` record the service worker writes** and navigates to `/hq/intake?shared=1`, so the Phase 3 drain, queue and approval flow are reused unchanged. Not signed in → the inbox persists and login returns to `/hq/intake?shared=1` (`safeNext` allows it). |
| Permissions | `INTERNET`; `CAMERA` (+ camera `uses-feature required=false`) for `<input capture>`; no broad storage permission (system picker); `FileProvider` for captures; no `POST_NOTIFICATIONS`. `allowBackup=false`, cleartext off, `allowNavigation` limited to the Supabase host. |
| Signing | Upload keystore generated once with `keytool`, kept and backed up **outside the repo**; `signingConfigs.release` reads passwords from `~/.gradle/gradle.properties` or env; `./gradlew assembleRelease` → `app-release.apk`; `apksigner verify`. Losing the keystore means installed copies can never be updated. |
| Guests | No `VIEW` / `autoVerify` App Link for the Vercel host, so invite links open in the browser. Navigation to `/invite/*` or `/e/*` from inside the APK is handed to the external browser. |

**Security notes.** The APK contains only `VITE_*` public values (Supabase URL and anon key, VAPID public key); invariant 5 (no service-role key, `ANTHROPIC_API_KEY`, VAPID private key or `EMBED_API_TOKEN` in `apps/web`) holds for the bundle too. Shared WhatsApp content is client data: restrict MIME types and size, delete cached files after the drain, never log content. RLS is unchanged and remains the only gate; the APK adds no database privileges and no migrations.

**Open questions.** (1) Distribution is sideloading for the team; a Play Store `.aab` and in-app update prompts are out of scope. (2) The WebView file chooser and camera prompt must be verified on a real device.
