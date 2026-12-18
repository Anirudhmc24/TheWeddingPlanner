"""FTP authentication against camera_ingest_credentials.

* argon2id verification; an unknown user still costs one verification, so a response's timing does not
  reveal which user names exist.
* A credential works only inside valid_from..valid_until and while not revoked.
* Repeated failures from one IP lock that IP out for a while (pure `LoginThrottle`, clock injectable).
* Each login is jailed to INGEST_ROOT/<credential_id>/ with permissions `elmw`: change dir, list, make dir
  and store. No read, delete, rename or append, so a camera can add files but never read other shooters'.
"""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from pyftpdlib.authorizers import AuthenticationFailed, DummyAuthorizer

from .config import Settings
from .store import IngestStore, StoreError

log = logging.getLogger("worker.auth")

PERMS = "elmw"
_MESSAGE = "Authentication failed."


class LoginThrottle:
    def __init__(self, max_failures: int, lockout_seconds: int, clock: Callable[[], float] = time.monotonic) -> None:
        self._max, self._window, self._clock = max_failures, lockout_seconds, clock
        self._failures: dict[str, list[float]] = {}
        self._lock = threading.Lock()

    def _recent(self, ip: str) -> list[float]:
        cutoff = self._clock() - self._window
        kept = [t for t in self._failures.get(ip, []) if t > cutoff]
        if kept:
            self._failures[ip] = kept
        else:
            self._failures.pop(ip, None)
        return kept

    def is_locked(self, ip: str) -> bool:
        with self._lock:
            return len(self._recent(ip)) >= self._max

    def record_failure(self, ip: str) -> None:
        with self._lock:
            self._recent(ip)
            self._failures.setdefault(ip, []).append(self._clock())

    def reset(self, ip: str) -> None:
        with self._lock:
            self._failures.pop(ip, None)


class CredentialAuthorizer(DummyAuthorizer):  # type: ignore[misc]
    def __init__(self, store: IngestStore, settings: Settings, *, clock: Callable[[], datetime] | None = None) -> None:
        super().__init__()
        self._store, self._settings = store, settings
        self._hasher = PasswordHasher()
        self._dummy_hash = self._hasher.hash("not-a-real-password")
        self._now = clock or (lambda: datetime.now(UTC))
        self.throttle = LoginThrottle(settings.login_max_failures, settings.login_lockout_seconds)

    def validate_authentication(self, username: str, password: str, handler: Any) -> None:
        ip = str(getattr(handler, "remote_ip", ""))
        if self.throttle.is_locked(ip):
            raise AuthenticationFailed(_MESSAGE)
        try:
            cred = self._store.get_credential_by_username(username)
        except StoreError:
            log.warning("login lookup failed")
            raise AuthenticationFailed(_MESSAGE) from None
        stored = cred.password_hash if cred is not None else self._dummy_hash
        try:
            self._hasher.verify(stored, password)
            matched = cred is not None
        except (VerificationError, InvalidHashError):
            matched = False
        at = self._now()
        if not matched or cred is None or cred.revoked_at is not None or not (cred.valid_from <= at < cred.valid_until):
            self.throttle.record_failure(ip)
            raise AuthenticationFailed(_MESSAGE)
        self.throttle.reset(ip)
        home = self._settings.ingest_root / cred.id
        home.mkdir(parents=True, exist_ok=True)
        # registered per login so get_home_dir / has_perm (DummyAuthorizer) see the jail
        self.user_table[username] = {
            "pwd": "", "home": str(Path(home).resolve()), "perm": PERMS,
            "operms": {}, "msg_login": "Welcome.", "msg_quit": "Bye.",
        }
