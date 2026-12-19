# Deploying Edge Functions

**Always pass `--no-verify-jwt`** to every function here (`push-send`, `intake-extract`, `vault-enroll`, `vault-photos`):

```
npx supabase functions deploy <name> --no-verify-jwt
```

The platform's `verify_jwt` only understands legacy JWT API keys and breaks with `sb_publishable_*` / `sb_secret_*` and after the
JWT signing-key migration. Each function authenticates in code instead: it refuses a missing `Authorization` header, then calls
`auth.getUser(token)`, and acts as the caller (RLS decides). Never remove that check, and never flip `verify_jwt` back on.

Keys are read through `_shared/keys.ts` (named `edge_functions` secret key, then `default`, then the legacy variable).
Do not deploy until the owner has cleared Pause 2 in `services/media-worker/deploy/RUNBOOK.md`. Secrets are set by name only
(`EMBED_API_URL`, `EMBED_API_TOKEN`, `VAPID_*`, `ANTHROPIC_API_KEY`); never put a value in the repo or a chat.
