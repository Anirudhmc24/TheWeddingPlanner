# Wedding HQ — repository rules

This is a multi-tenant event platform; V1 is one wedding. Read `ARCHITECTURE.md` for the reasons behind these rules. `PLAN.md` says what to build next: do **one phase per session**, commit, then `/clear`.

## Layout
```
apps/web/                 React 19 + TS + Vite 8 PWA (Tailwind 4, react-router 8, vite-plugin-pwa injectManifest)
  src/app/paths.ts        route contract — ALL links go through `paths.*`
  src/app/router.tsx      routes; swap RouteShell → lazy() page when its phase lands
  src/app/layouts/        HqLayout (data-theme="hq"), InviteLayout ("invite"), TvLayout ("tv")
  src/features/<module>/  feature code (components, hooks, queries) — create per phase
  src/lib/                supabase client, env, pure utils (unit-tested)
  src/shared/             code shared with the service worker (no DOM types)
  src/sw.ts               service worker: precache, share-target POST, push
  src/types/database.ts   GENERATED — never hand-edit
supabase/migrations/      NNN_name.sql, append-only (never edit an applied migration)
supabase/functions/       Deno Edge Functions; _shared/ for helpers
supabase/tests/database/  pgTAP (authoritative, needs Docker)
supabase/tests/pglite/    Docker-free RLS gate (`npm run test:db`)
services/media-worker/    Python 3.12 FTP(S) ingest + embed API (Docker, VPS/Fly — not Railway)
```

## Commands (run from repo root)
| Command | What |
|---|---|
| `npm run dev` | Vite dev server (:5173) |
| `npm run typecheck` | tsc for app, service worker, node configs |
| `npm test` | Vitest (apps/web) |
| `npm run test:db` | Migrations + RLS attack scenarios on PGlite |
| `npm run build` | typecheck + production build (emits sw.js + manifest) |
| `npm run verify` | all of the above; **must pass before every commit** |
| `npx supabase start` / `db reset` / `test db` | local stack (Docker) / reapply migrations + seed / pgTAP |
| `npm run db:types` / `npm run db:types:remote` | regenerate `database.ts` (local stack / linked prod) after every migration |
| `npm run db:push` | apply pending migrations to the linked production project (CLI v3 defaults to local; never omit `--remote`) |
| `cd services/media-worker && .venv/Scripts/python -m pytest` | worker tests |

## TypeScript conventions
- `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`. No `any`, no `@ts-ignore`, no non-null `!` on data from the network.
- DB row types come from `Database['public']['Tables'][T]['Row']` in generated types. Never redeclare table shapes.
- Use `import type` for types. Use the `@/` alias for `src/`. Named exports only (except `lazy()` page modules).
- Data access goes through `getSupabase()` in `src/features/<module>/queries.ts`. No supabase calls inside JSX components.
- Always check `{ error }` from supabase-js. Throw or surface it; never ignore it.
- Pure logic (money math, UPI links, WhatsApp formatter, film quota UI, paths) lives in `src/lib` or `features/*/lib` with a colocated `*.test.ts`.
- Money: `numeric` in the DB and a string from PostgREST. Parse with a decimal helper (Phase 2); never do float math on rupees.
- Dates: store `timestamptz`; render in `projects.timezone` (Asia/Kolkata).

## UI design tokens (`src/styles/index.css`)
- Use semantic utilities only: `bg-bg bg-panel text-fg text-muted border-line bg-accent text-accent-fg text-ok text-warn text-danger rounded-card font-display`. **No raw hex values or Tailwind palette colors in components.**
- **`/hq` = dense operations cockpit:** 13px base, tabular numerals, compact tables (row height ≈ 28px), keyboard-first, stone canvas with white surfaces, forest accent, 6px radius. Five top-level areas with secondary tabs (`hq-nav.ts`). Show information density over decoration.
- **`/invite` = warm editorial concierge:** 17px base, serif display headings (Fraunces/Cormorant), South Indian silk palette (kumkum maroon, temple gold, marigold on ivory), thoranam and kolam ornament (`features/invite/ui/Decor.tsx`), 16px cards and 12px controls, generous spacing, mobile-first (360px), bottom tab bar (Home, RSVP, Camera, Vault, Gifts; Games live under Home), a centred column on wide screens. Copy is warm and non-transactional (gifts are "blessings", never "payments").
- **`/e/:slug/tv` = ambient wall:** dark, 24px+ type, no interactive controls, readable from 10m.
- The theme comes from `data-theme` on the layout root. Never set a theme inside a feature component.
- **Tokens beat the `frontend-design` skill.** `src/styles/index.css` tokens and the semantic utilities take precedence over that skill's palette, font and layout suggestions. Any visual customization for `/invite` or `/tv` (new colors, fonts, radii, spacing) goes through the tokens (add or change a `--wh-*` variable under its `data-theme`), never hard-coded in component styles. Use the skill for composition, hierarchy and motion, not to bypass the tokens.
- **`vercel-react-best-practices` is client-side only here.** This is a Vite SPA, not Next.js. Use its `async-*`, `bundle-*`, `client-*` and re-render rules. Ignore its RSC, Server Actions, `next/*` and server-side guidance (our server side is Supabase RLS + Edge Functions).
- **This file beats the `code-simplifier` skill.** Where its defaults differ (e.g. `function` over arrows, avoiding try/catch, explicit return types), follow this file. A simplification must never loosen `{ error }` handling, auth/RLS-related checks, security invariants or the design-token rules, and must keep behavior identical (`npm run verify` stays green).
- **`webapp-testing` is for ad-hoc browser checks only.** It uses *Python* Playwright (not a repo dependency; install into a throwaway venv outside the repo) to screenshot `/hq`, `/invite`, `/tv`, read console errors or confirm the service worker registers against `npm run dev`. Committed e2e tests (PLAN Phase 12) use `@playwright/test` in TypeScript, never Python. Write screenshots/logs to the scratchpad or an untracked dir, not the repo.

## Docs lookup: always use Context7
Always use the `context7` MCP server (resolve the library id, then query docs) **before configuring or writing code against Supabase, Tailwind, or PWA APIs** (`supabase-js`, Supabase Auth/Storage/Realtime/Edge Functions, Tailwind 4, `vite-plugin-pwa`, Workbox, Web Push, the Web App Manifest). These libraries are newer than model training data (Tailwind 4, `vite-plugin-pwa` 2, Vite 8), so don't rely on memory for their config or option names. If Context7 is unavailable, say so and fall back to the official docs.

## NON-NEGOTIABLE security invariants
1. **Anonymous ≠ HQ.** Guests and TV walls are anonymous users with the `authenticated` role. Every HQ policy must use the `private.*` helpers (`is_org_internal`, `is_project_internal`, `can_read_project`, `can_edit_project`, `is_org_reader`, `can_read_vendor`), which all enforce `is_anonymous = false`. Never write `using (true)` or a bare `to authenticated` policy.
2. **vendor_cost never reaches client roles.** It lives only in `quotation_costs`, `quotation_item_costs`, `vendor_payouts`, `vendor_price_history` (INTERNAL tier). Never add cost columns to client-readable tables, and never join them into a non-`security_invoker` view.
3. **Biometrics:** no client policy or privilege on `photo_faces` / `guest_face_enrollments`, ever. Every biometric row has `expires_at`. Selfies are never persisted. Matching happens only in `match_my_photos()` (consent + `published` + threshold floor). Keep `withdraw_biometric_consent` instant and `purge_expired_biometrics` scheduled.
4. **Storage is private.** Guests get pro photos only via 15-minute signed URLs from `vault-photos`. Follow the path contracts in ARCHITECTURE §4.5 exactly.
5. **Secrets:** the service-role key, `ANTHROPIC_API_KEY`, VAPID private key and `EMBED_API_TOKEN` never appear in `apps/web` or in `VITE_*`. Invite/display tokens are stored only as sha256. Never log tokens, selfies or embeddings.
6. **New tables:** enable RLS, add `project_id` (or `org_id`) with a composite FK to the parent, place the table in a tier in a new migration, `revoke all ... from anon`, and add RLS cases to both `supabase/tests/pglite/rls-check.mjs` and pgTAP.
7. **SECURITY DEFINER functions:** `set search_path = ''`, fully qualified names, explicit auth checks at the top, `revoke ... from public, anon`, and grant only what's needed.
8. **AI intake never writes business tables directly.** It writes `whatsapp_intake_queue.extracted`; a human approves via `approve_intake()`.
9. Guest-settable columns are guarded by `BEFORE` triggers (wall status, pledge status, scores). Keep that pattern for any new guest-writable table.

## Supabase / SQL style
- Lowercase SQL; `snake_case`; enums for closed sets; `timestamptz`; `numeric(12,2)` for money.
- One concern per migration file: `005_approve_intake.sql`, and so on. Include down-migration notes in comments when non-trivial.
- Realtime: add tables to `supabase_realtime` explicitly. Remember that RLS filters delivery.

## Edge Functions (Deno)
- Verify the caller's JWT. To act *as the caller*, create the client with the caller's `Authorization` header. Use the service role only for the narrow step that needs it (signing URLs, writing enrollments).
- Claude API: use the official `@anthropic-ai/sdk` (npm specifier), model `claude-haiku-5-5` for intake, structured outputs via `output_config.format`, and check `stop_reason` before parsing. Re-check current SDK usage with the anthropic-api-guide skill when implementing.

## Python worker
- Python 3.12, type hints everywhere, `ruff` + `mypy --strict`, pytest per stage. Config only through `worker/config.py`.
- Each pipeline stage is a pure function over a path or bytes, so it can be tested without FTP or the network.

## Git
- Use conventional commits (`feat(quotes): ...`). One phase per commit or PR. Never commit `.env*` (except `.env.example`), certs or generated `dist/`.
- Tick the boxes in `PLAN.md` and update ARCHITECTURE §12 (decision log) in the same commit.
