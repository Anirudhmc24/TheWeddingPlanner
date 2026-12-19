#!/usr/bin/env bash
# Copy the Let's Encrypt certificate Caddy obtained into the folder the worker mounts, and restart the worker ONLY
# when the certificate or key actually changed (pyftpdlib reads them once at start-up). Run as root by the systemd
# timer (wedding-hq-certsync.timer) and once by hand after the first `docker compose up`.
# Environment: WORKER_HOSTNAME (required), WORKER_UID (default 10001, the image's user), STATE (default /srv/wedding-hq),
#              COMPOSE_FILE (default: docker-compose.yml next to this script).
set -euo pipefail
umask 077

: "${WORKER_HOSTNAME:?set WORKER_HOSTNAME}"
STATE="${STATE:-/srv/wedding-hq}"
WORKER_UID="${WORKER_UID:-10001}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE_FILE="${COMPOSE_FILE:-$HERE/docker-compose.yml}"

SRC="$STATE/caddy-data/caddy/certificates/acme-v02.api.letsencrypt.org-directory/$WORKER_HOSTNAME"
DEST="$STATE/certs"
CRT="$SRC/$WORKER_HOSTNAME.crt"
KEY="$SRC/$WORKER_HOSTNAME.key"

if [[ ! -s "$CRT" || ! -s "$KEY" ]]; then
  echo "certsync: no certificate for $WORKER_HOSTNAME yet (is DNS pointing here and port 80/443 open?)" >&2
  exit 0
fi

mkdir -p "$DEST"
new_hash="$(cat "$CRT" "$KEY" | sha256sum | cut -d' ' -f1)"
old_hash="$(cat "$DEST/.sha256" 2>/dev/null || true)"
if [[ "$new_hash" == "$old_hash" && -s "$DEST/fullchain.pem" && -s "$DEST/privkey.pem" ]]; then
  exit 0   # unchanged: no copy, no restart
fi

# Write beside the target, then rename, so the worker never sees a half-written file.
install -o root -g root -m 0644 "$CRT" "$DEST/fullchain.pem.new"
install -o "$WORKER_UID" -g "$WORKER_UID" -m 0600 "$KEY" "$DEST/privkey.pem.new"   # private key: the worker's UID only
mv -f "$DEST/fullchain.pem.new" "$DEST/fullchain.pem"
mv -f "$DEST/privkey.pem.new" "$DEST/privkey.pem"
# Restart first and record the hash only afterwards: if the restart fails, the next run sees a changed hash and retries,
# instead of leaving the worker on the old certificate until it expires.
docker compose -f "$COMPOSE_FILE" restart worker
printf '%s' "$new_hash" > "$DEST/.sha256"
echo "certsync: certificate for $WORKER_HOSTNAME changed; worker restarted"
