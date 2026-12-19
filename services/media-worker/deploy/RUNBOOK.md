# Media worker runbook (Ubuntu VPS + Caddy + DuckDNS)

Secret **names** only; never paste a value into a chat, a commit or an issue. Production project: `fjontfqusdhfksboiglb`.
`app_config.retention_purge_enabled` stays `'false'` throughout. The worker's nightly purge (03:30 IST) is a no-op while it is off.
Files here were written without Docker on the dev machine: **the first `docker compose up` is the first real test** of `docker-compose.yml` and `Caddyfile`.

## 1. Sizing and cost

| Option | Spec | Approx. cost |
|---|---|---|
| DigitalOcean Bengaluru / AWS Lightsail Mumbai | **2-4 GB RAM**, 2 vCPU, 40 GB disk, fixed IPv4 | about $12-24/month |
| ₹0 routes | A friend's datacenter VM; AWS Free plan or GCP trial credits (cover April-May 2027); needs a fixed public IPv4 and an openable port range | ₹0, time-limited |

YuNet + SFace + MediaPipe + JPEG decoding will OOM a 1 GB box, so do not go below 2 GB. DuckDNS and Let's Encrypt are free.
Supabase tiers: **Free** is fine for repo work now (1 GB storage, 5 GB egress, projects pause after 7 days idle, so unpause before any event). **Pro** (about $25/month, daily backups) is recommended before May 2027. The **PITR add-on** (about $100/month per project) is optional and is **not** a Phase 12 gate.

## 2. One-time server setup

1. Create the VM (Ubuntu LTS), note its public IPv4, install Docker Engine + compose plugin, `git clone` to `/opt/wedding-hq`.
2. DuckDNS: create `<name>.duckdns.org` pointing to the IPv4 (static, so no updater is needed). Set `WORKER_HOSTNAME=<name>.duckdns.org` in `services/media-worker/.env`. Moving to an agency domain later = new DNS A record + that one line.
3. Directories: `mkdir -p /srv/wedding-hq/{ingest,quarantine,certs,models,caddy-data,caddy-config}`; `chown 10001:10001 /srv/wedding-hq/{ingest,quarantine}`.
4. Models (never committed): put `face_detection_yunet_2023mar.onnx`, `face_recognition_sface_2021dec.onnx` and `face_landmarker.task` in `/srv/wedding-hq/models/`, plus a copy of each `LICENSE` beside them. Rename the paths in `docker-compose.yml` if your file names differ.
5. `.env` (from `../.env.example`, mode 0600, root-owned): `SUPABASE_URL`, `SUPABASE_SECRET_KEY` (the `media_worker` key), `PASV_ADDRESS` (= the IPv4), `WORKER_HOSTNAME`, `EMBED_API_TOKEN` (32+ random chars: `openssl rand -base64 36`).
6. Firewall (ufw): `ufw default deny incoming; ufw allow 22/tcp` (restrict to your IP if you can), then `80/tcp`, `443/tcp`, `2121/tcp`, `30000:30020/tcp`; `ufw enable`.
   **Docker caveat:** a compose `ports:` entry is wired straight into iptables and bypasses ufw. Everything under `ports:` here (80, 443, 2121, 30000-30020) is intentionally public. **Port 8080 uses `expose:` only**; never change it to `ports:`. Check from outside: `nc -vz <ip> 8080` must fail.
7. Start: `cd /opt/wedding-hq/services/media-worker/deploy && docker compose --env-file ../.env up -d --build`. Caddy fetches the certificate by itself (HTTP-01 on 80, TLS-ALPN-01 on 443). The worker restarts until the certificate exists, which is expected.
8. Cert sync: edit the two paths in `wedding-hq-certsync.service`, copy both unit files to `/etc/systemd/system/`, `systemctl enable --now wedding-hq-certsync.timer`, then run the service once by hand: `systemctl start wedding-hq-certsync.service`. The script writes the private key `0600`, owned by UID 10001, and restarts the worker **only if the certificate/key hash changed**.

## 3. Health and monitoring

- External monitor (UptimeRobot or similar, 5-minute interval): `GET https://<WORKER_HOSTNAME>/healthz` expects `200 {"ok":true}`. It is unauthenticated and returns no version, secret or database state. Alternative if you prefer not to expose it: `POST /embed` with no token expects `401`.
- Container: Dockerfile `HEALTHCHECK` hits the same route inside the container (`docker ps` shows `healthy`). It only exists while `EMBED_API_TOKEN` is set.
- Cert expiry: alert if `echo | openssl s_client -connect <host>:443 -servername <host> 2>/dev/null | openssl x509 -noout -enddate` is under 14 days. Caddy renews about 30 days out; the sync timer copies it within a day.
- Logs: `docker compose logs --tail 100 worker`. They contain no paths, ids, tokens, selfies or vectors by design. Do not enable Caddy access logs.

## 4. Rollback

1. Images are tagged: `WORKER_TAG=<git-sha> docker compose --env-file ../.env up -d --build`. To roll back, re-run with the previous tag (keep the last two images; do not `image prune -a` after a deploy).
2. No database change ships with a worker deploy, so there is nothing to undo in Supabase.
3. If a new cert breaks FTPS: restore the previous pair from your backup of `/srv/wedding-hq/certs` and `docker compose restart worker`.
4. Emergency stop of camera ingest: `docker compose stop worker`; credentials can also be revoked with `python -m worker.cli revoke-credential <id-or-username>`.

## 5. API key rotation (legacy `anon`/`service_role` to `sb_publishable_*`/`sb_secret_*`), urgent

The legacy `anon`/`service_role` keys are being retired: the docs page read on 2026-12-19 says "until the end of 2026", and the owner reports Supabase's 16-17 Dec 2026 notices say **early 2027**. Either way the window is closing, so treat it as urgent. **Two** separate named secret keys, so rotating one never breaks the other:

| Key name (dashboard) | Used by | Where it is set |
|---|---|---|
| `media_worker` | media worker and CLI | VPS `.env` -> `SUPABASE_SECRET_KEY` |
| `edge_functions` | `push-send`, `vault-enroll`, `vault-photos` (service steps) | Supabase injects `SUPABASE_SECRET_KEYS` (JSON, by name); code reads `edge_functions`, then `default`, then the legacy variable (`supabase/functions/_shared/keys.ts`) |
| publishable (`default`) | `apps/web`, Edge Functions acting as the caller | Vercel `VITE_SUPABASE_ANON_KEY`; functions read `SUPABASE_PUBLISHABLE_KEYS` |

Read-only audit findings (2026-12-19):
- All four functions (`push-send`, `intake-extract`, `vault-enroll`, `vault-photos`) reject a missing `Authorization` header and then call `auth.getUser(<token>)`, i.e. Supabase Auth validates the user. **None assumes an HS256 secret.** The two deployed functions currently have `verify_jwt: true`. Once the JWT signing-key migration (Pause 4) moves tokens to asymmetric keys, deploy these with `verify_jwt = false`; that is safe only because of the in-code `getUser()`. There is no `supabase/config.toml` in the repo, so pass `--no-verify-jwt` at deploy time and say so in the deploy notes.
- No `pg_net`, database webhook or `net.http_post` call exists in the migrations; the two `pg_cron` jobs run plain SQL. Dashboard webhooks still need a manual look (Pause 3).
- **supabase-py 2.34.3 (the worker) sends the key as both `apikey` and `Authorization: Bearer`.** The docs say publishable/secret keys belong on `apikey` only. Whether PostgREST/Storage accept this is **unverified** (the platform may treat a non-JWT bearer as `Invalid JWT`); test it at Pause 2 with the legacy key still active. Probe (read-only, prints no key): `python -c "from worker.config import load_supabase_credentials as c; from supabase import create_client as m; u,k=c(); print(m(u,k).table('camera_ingest_credentials').select('id').limit(1).execute().data is not None)"`. If it fails with `Invalid JWT`, the fallback is a thin `httpx` store that sends `apikey` only; stop and tell the owner rather than deactivating anything.
- The legacy `service_role` key leaked in Phase 8 is a **JWT signed by the project's JWT secret**. Deactivating the legacy keys (reversible) stops it working as an API key; only revoking the legacy JWT secret makes the leaked token cryptographically dead.

**Pause 2 record (2026-12-19, owner-reported unless marked):**
- supabase-py 2.34.3 probe with `SUPABASE_SERVICE_ROLE_KEY` cleared and a `sb_secret_` key: **`ok: True`**. The `Authorization: Bearer` + `apikey` pair is accepted, so **no `httpx` rewrite is needed**. **Re-run the probe immediately after Pause 3 disables the legacy keys** (it must still print `True`).
- Webhooks: the database trigger query returned 0 rows; no dashboard webhook calls out with a legacy header.
- `pg_cron`: `purge-expired-biometrics` (jobid 1, `30 21 * * *`, succeeded 15-18 Dec) and `anonymise-expired-pledges` (jobid 2, `45 21 * * *`, first run 21:45 UTC on 2026-12-19; it is a no-op while the purge flag is `'false'`). Check `cron.job_run_details` for jobid 2 tomorrow.
- Edge Functions (Claude, verified): `push-send` (v10) and `intake-extract` (v9) redeployed with `--no-verify-jwt`; the status list shows `verify_jwt: false`. A call with no `Authorization` header and one with a garbage bearer token both return `401 {"error":"unauthorized"}` from the in-code `getUser()` check. `vault-enroll` and `vault-photos` are **not deployed** (they wait for the VPS, `EMBED_API_URL` and `EMBED_API_TOKEN`).
- Function environment: `SUPABASE_SECRET_KEYS` and `SUPABASE_PUBLISHABLE_KEYS` exist (the CLI shows digests only). The key *names* inside the JSON cannot be read from outside a function, so `_shared/keys.ts` (`edge_functions`, then `default`, then legacy) is confirmed against Supabase's documented shape, **not yet against a live signed-in call**. First real proof: an HQ user sends a push or runs an intake extraction.
- Closed (owner-reported): Vercel and `apps/web/.env.local` are on the `default` publishable key; the live guest invite and `/hq/login` **PASS**.
- **Pending manual confirmation (not logged as passed):** (a) which Auth Rate Limits row reads `600` and what the "Anonymous sign-ins" row says (not assumed to be the same row) (anonymous guests at one venue share an IP; review before May 2027); (b) whether the named `edge_functions` secret key exists or `_shared/keys.ts` is using `default` (the push test passes either way); (c) the Auth Hooks check and a "last used" snapshot of the legacy keys; (d) `cron.job_run_details` for jobid 2 (`anonymise-expired-pledges`) after its first run at 21:45 UTC on 2026-12-19 (03:15 IST, 20 Dec).

**Pause 3 record (2026-12-19, owner-reported):** the legacy `anon` and `service_role` keys were **deactivated** in the dashboard (reversible), then re-checked with no errors:
1. Vercel app, guest invite and `/hq/login` on the `default` publishable key: PASS.
2. `media_worker` supabase-py 2.34.3 probe with `SUPABASE_SERVICE_ROLE_KEY` cleared (`is_sb_secret: True`, `ok: True`): PASS. Re-run it after any future key change.
3a. `push-send` on a new test announcement (the only call that reaches `secretKey()` via the `push_recipients` admin step): PASS, no `500` and no `recipients_failed`. This ran with the legacy keys off, so the key lookup works without the legacy fallback.
3b. `intake-extract` from `/hq/intake`: PASS, queue item created (exercises `publishableKey()`).
**Pause 4 record (owner-reported, 2026-12-19):** Settings > JWT Keys already showed the project migrated and rotated to **ECC (P-256)** (`e04bcb06-60b5-41fd-87c8-9d1be088598b`; the owner clarifies the "4 days ago" refers to this **JWT signing key** only. The new `sb_publishable_*` / `sb_secret_*` **API keys** were created today, 2026-12-19. They are two separate systems) with the legacy **HS256 shared secret** (`f1400afb-d8dc-4150-9233-286e37ab3a24`) under Previously used. The owner clicked **Revoke** on the HS256 key (**not** permanent Delete, so it can be moved back to standby and rotated to if something breaks) and the post-revoke checks passed. Claude-verified: the public JWKS (`/auth/v1/.well-known/jwks.json`) now lists exactly one key, the ES256 `e04bcb06-...`. **This is what makes the leaked Phase 8 `service_role` token untrusted** (it was a JWT signed by the legacy secret). Keep the revoked key until the new setup has run through a real event; delete it permanently only after that and after a final check.

**Pending manual confirmation (not logged as passed):** the exact JWT expiry setting in Auth settings; which Auth Rate Limits row reads `600` and the separate Anonymous sign-ins value (do not assume they are the same row); whether the named `edge_functions` key exists or `_shared/keys.ts` uses `default`; the Auth Hooks check and a legacy "last used" snapshot; deleting the Pause 3/4 test rows (the test announcement and the intake queue item); and the first `cron.job_run_details` row for jobid 2 (`anonymise-expired-pledges`, 21:45 UTC on 2026-12-19, 03:15 IST on 20 Dec).

Sequence, each step waits for the owner:
1. **Pause 1.** Owner creates the keys in Settings > API Keys (`media_worker`, `edge_functions`; the `default` one exists). Values stay in the dashboard and password manager.
2. **Pause 2.** Owner sets `SUPABASE_SECRET_KEY` on the VPS and `VITE_SUPABASE_ANON_KEY` on Vercel; Claude runs the probe above and `npm run verify`. Legacy keys stay active.
3. **Pause 3.** Owner deactivates the legacy keys; re-run the smoke checks (section 6). Re-activating is the rollback.
4. **Pause 4.** JWT signing keys migration (separate from the API keys). Per Supabase's signing-keys guide: *Migrate JWT secret* (imports the legacy secret, creates a standby asymmetric key), *Rotate keys*, wait **at least token expiry + 15 minutes** (1 h 15 min at the default 1 h), disable `anon`/`service_role` (required before the legacy secret can be revoked), then revoke the legacy JWT secret. Rotation does **not** sign users out (non-expired tokens stay valid); only revoking early would. Guest and TV sessions refresh on their own. Do this well before a live wedding and not during one. The functions need `verify_jwt = false` first (below). Every step is reversible except deleting a key.

## 6. Deferred live checks (run when the VM and volunteers exist)

Every step cleans up afterwards: test rows, storage objects, temporary camera credentials.

**A. Deploy and `/embed` smoke** (owner approves each production step)
1. `curl -sS https://<host>/healthz` -> `{"ok":true}`; `curl -si -X POST https://<host>/embed` -> `401`.
2. Set function secrets `EMBED_API_URL=https://<host>` and `EMBED_API_TOKEN` (same token as the worker). Names only here.
3. Deploy `vault-enroll` and `vault-photos`. Then set `VITE_VAULT_OPEN=true` on Vercel and redeploy; until then the Vault tab only says photos come later.
4. As a test guest, give consent, enrol a selfie, run a match, then withdraw. Confirm `my_vault_status()` shows nothing left and the enrolment row is gone.
5. **Real-phone upload shape:** enrol from an actual iPhone and Android phone browser. `vault-enroll` refuses a request with no `Content-Length`, so confirm real devices send one (multipart from `FormData` normally does) rather than chunked encoding.
6. Cleanup: delete the test guest/consent, any enrolment row, and any storage objects.

**B. Real camera or phone FTPS -> `/hq/p/:id/photos`**
1. `python -m worker.cli create-credential --project <uuid> --event <uuid> --shooter "Test" --valid-until <now+1h>`; the password is printed once.
2. Upload with a phone FTPS app (explicit FTPS, port 2121, passive) and, if possible, a real camera body.
3. The photo appears under Waiting in `/hq/p/:id/photos` with `face_count`/`blink_score` populated (real-face check for `face_landmarker.task`).
4. Cleanup: `python -m worker.cli revoke-credential <id>`, delete the test `photos` rows and `event-media` objects, and confirm `list-credentials` shows it revoked.

**C. Real-face threshold tuning (0.42 default / 0.40 floor)**: runs locally on the owner's PC, no server. Use consenting volunteers' photos and selfies, record false-accept and false-reject counts at 0.40/0.42/0.45, then decide. Do not change the floor without a recorded decision in `ARCHITECTURE.md` section 12.

**D. Licences**: counsel confirms YuNet (MIT) and SFace (Apache-2.0) weights' training-data terms and the `face_landmarker.task` model-card terms; keep the `LICENSE` files next to the deployed models.

## 7. Edge Function deploys: always `--no-verify-jwt`

The platform's `verify_jwt` check only understands legacy JWT keys. All four functions authenticate in code (missing `Authorization` is refused, then `auth.getUser(token)`), so deploy each with the flag and never rely on the platform check:

```
npx supabase functions deploy push-send intake-extract vault-enroll vault-photos --no-verify-jwt
```

There is deliberately no `supabase/config.toml`; `supabase/functions/DEPLOY.md` repeats this rule. **Do not run this until Pause 2 is cleared by the owner.** The two functions already live have `verify_jwt: true`; the first redeploy flips it.

## 8. Lighthouse note

Lighthouse 12 on a mocked production build, 2026-12-20 (Performance / Accessibility / Best Practices / SEO): **HQ login 96 / 100 / 100 / 63**, **invite 89 / 100 / 100 / 63** (LCP 3.3 s, CLS 0, three runs). The invite's largest paint is the install banner's text, which appears once the browser offers installation. SEO is 63 because `is-crawlable` fails by design (`noindex`, disallow-all `robots.txt`). Do not "fix" SEO. Set every `VITE_*` value explicitly (`.env.local` fills any you leave out), and give the mock a realtime socket, or Best Practices drops on console errors. Run Lighthouse against a build made with a mock `VITE_SUPABASE_URL`, not the real project: a build from `.env.local` sends real anonymous sign-ups and `claim_invite` calls to production.
