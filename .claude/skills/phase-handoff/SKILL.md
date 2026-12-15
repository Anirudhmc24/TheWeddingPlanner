---
name: phase-handoff
description: End-of-phase wrap-up for Wedding HQ. Use when the user says "wrap up phase", "wrap up", or "hand off". Verifies the build, syncs generated types, ticks PLAN.md, and prints a 5-bullet handoff before the user runs /clear.
---

# Phase handoff

Do these in order. Stop and report on the first failure; never tick a box for work that didn't pass.

1. **Verify.** Run `npm run verify` (typecheck + Vitest + RLS gate + build; a superset of `npm run typecheck && npm run build`). Include worker tests (`services/media-worker`, `.venv/Scripts/python -m pytest`) if that folder changed. Report failures verbatim.
2. **Types.** If any `supabase/migrations/*.sql` changed this phase: ask the user before `npm run db:push` (production), then `npm run db:types:remote`, then re-run `npm run typecheck`. Never hand-edit `apps/web/src/types/database.ts`.
3. **Security pass.** If migrations, functions or guest-facing code changed, run the `rls-privacy-audit` skill first.
4. **PLAN.md.** Tick only completed `- [ ]` items for this phase, mark the phase's gate result, and add decisions or gaps to ARCHITECTURE.md §12 in the same commit.
5. **Commit.** `git status` must be clean after a conventional commit (`feat(<area>): ...`); never commit `.env*` or `dist/`.
6. **Print the handoff** (exactly 5 bullets, no more):
   - **Done:** what shipped this phase.
   - **Gate:** verify/test results (counts) and anything skipped (e.g. pgTAP without Docker).
   - **Changed:** migrations applied, new env vars/secrets, new routes.
   - **Open:** known gaps, TODOs, decisions awaiting the user.
   - **Next:** the next PLAN.md phase and any prerequisites. Then tell the user to run `/clear`.
