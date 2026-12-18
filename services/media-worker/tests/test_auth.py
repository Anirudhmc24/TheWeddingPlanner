from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest
from pyftpdlib.authorizers import AuthenticationFailed

from tests.fakes import PASSWORD, FakeStore, make_credential, make_settings
from worker.auth import PERMS, CredentialAuthorizer, LoginThrottle
from worker.store import StoreError

HANDLER = SimpleNamespace(remote_ip="203.0.113.7")


def authorizer(tmp_path, cred=None, **env):
    cred = cred or make_credential()
    settings = make_settings(tmp_path, **env)
    return CredentialAuthorizer(FakeStore(cred), settings), cred, settings


def test_valid_login_is_jailed_and_write_only(tmp_path):
    auth, cred, settings = authorizer(tmp_path)
    auth.validate_authentication(cred.username, PASSWORD, HANDLER)
    home = auth.get_home_dir(cred.username)
    assert home.endswith(cred.id) and (settings.ingest_root / cred.id).is_dir()
    assert auth.get_perms(cred.username) == PERMS == "elmw"
    for denied in "rdfaMT":
        assert not auth.has_perm(cred.username, denied), denied
    assert auth.has_perm(cred.username, "w") and auth.has_perm(cred.username, "e")


@pytest.mark.parametrize("password", ["wrong", "", PASSWORD + "x", PASSWORD.lower()])
def test_wrong_password_fails(tmp_path, password):
    auth, cred, _ = authorizer(tmp_path)
    with pytest.raises(AuthenticationFailed):
        auth.validate_authentication(cred.username, password, HANDLER)


def test_unknown_user_costs_a_verification_and_fails_the_same_way(tmp_path):
    auth, _, _ = authorizer(tmp_path)
    calls = []

    class Spy:
        def __init__(self, real):
            self.real = real

        def verify(self, stored, password):
            calls.append(1)
            return self.real.verify(stored, password)

    auth._hasher = Spy(auth._hasher)  # type: ignore[assignment]
    with pytest.raises(AuthenticationFailed, match="Authentication failed."):
        auth.validate_authentication("nobody", PASSWORD, HANDLER)
    assert calls == [1]


def test_revoked_expired_and_future_credentials_cannot_log_in(tmp_path):
    now = datetime.now(UTC)
    cases = ({"revoked_at": now}, {"valid_until": now - timedelta(seconds=1)}, {"valid_from": now + timedelta(hours=1)})
    for over in cases:
        auth, cred, _ = authorizer(tmp_path / str(sorted(over)), make_credential(**over))
        with pytest.raises(AuthenticationFailed):
            auth.validate_authentication(cred.username, PASSWORD, HANDLER)


def test_a_store_outage_fails_closed(tmp_path):
    auth, cred, _ = authorizer(tmp_path)

    def boom(_):
        raise StoreError("down")

    auth._store.get_credential_by_username = boom  # type: ignore[method-assign,assignment]
    with pytest.raises(AuthenticationFailed):
        auth.validate_authentication(cred.username, PASSWORD, HANDLER)


def test_repeated_failures_lock_the_address_even_for_the_right_password(tmp_path):
    auth, cred, _ = authorizer(tmp_path, LOGIN_MAX_FAILURES="3")
    for _ in range(3):
        with pytest.raises(AuthenticationFailed):
            auth.validate_authentication(cred.username, "bad", HANDLER)
    with pytest.raises(AuthenticationFailed):
        auth.validate_authentication(cred.username, PASSWORD, HANDLER)
    other = SimpleNamespace(remote_ip="198.51.100.9")
    auth.validate_authentication(cred.username, PASSWORD, other)  # another address is unaffected


def test_a_good_login_resets_the_failure_count(tmp_path):
    auth, cred, _ = authorizer(tmp_path, LOGIN_MAX_FAILURES="3")
    for _ in range(2):
        with pytest.raises(AuthenticationFailed):
            auth.validate_authentication(cred.username, "bad", HANDLER)
    auth.validate_authentication(cred.username, PASSWORD, HANDLER)
    for _ in range(2):
        with pytest.raises(AuthenticationFailed):
            auth.validate_authentication(cred.username, "bad", HANDLER)
    auth.validate_authentication(cred.username, PASSWORD, HANDLER)


def test_throttle_window_expires():
    now = [0.0]
    t = LoginThrottle(2, 60, clock=lambda: now[0])
    t.record_failure("ip")
    t.record_failure("ip")
    assert t.is_locked("ip")
    now[0] = 61
    assert not t.is_locked("ip")
