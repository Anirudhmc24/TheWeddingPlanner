import re
from datetime import UTC, datetime, timedelta

import pytest
from argon2 import PasswordHasher

from tests.fakes import EVENT, PROJECT
from worker import cli


class FakeAdmin:
    def __init__(self, event_ok=True):
        self.event_ok, self.rows, self.revoked = event_ok, [], []

    def event_in_project(self, project_id, event_id):
        return self.event_ok

    def insert_credential(self, row):
        self.rows.append(row)
        return "60000000-0000-4000-8000-000000000001"

    def revoke_credential(self, ident, now):
        self.revoked.append(ident)
        return 1

    def list_credentials(self):
        return [{"id": "x", "username": "cam-1", "shooter_name": "Meera",
                 "valid_until": "2027-04-29", "revoked_at": None}]


def soon(days=2):
    return datetime.now(UTC) + timedelta(days=days)


def test_password_is_random_alphanumeric_and_only_its_hash_is_stored():
    store = FakeAdmin()
    cid, name, password = cli.create_credential(
        store, project=PROJECT, event=EVENT, shooter=" Meera ", valid_until=soon())
    row = store.rows[0]
    assert re.fullmatch(r"[A-Za-z0-9]{16}", password) and name.startswith("cam-") and cid
    assert row["password_hash"].startswith("$argon2id$") and password not in str(row)
    assert PasswordHasher().verify(row["password_hash"], password)
    assert row["shooter_name"] == "Meera" and row["project_id"] == PROJECT and row["event_id"] == EVENT
    assert cli.new_password() != cli.new_password()


@pytest.mark.parametrize(
    ("kwargs", "message"),
    [({"valid_until": datetime.now() + timedelta(days=1)}, "timezone"),
     ({"valid_until": datetime.now(UTC) - timedelta(days=1)}, "future"),
     ({"valid_until": soon(15)}, "at most 14"),
     ({"valid_until": soon(), "username": "Bad Name"}, "user name"),
     ({"valid_until": soon(), "lut": "not-a-uuid"}, "uuid|hexadecimal")],
)
def test_bad_input_is_refused(kwargs, message):
    with pytest.raises(ValueError, match=message):
        cli.create_credential(FakeAdmin(), project=PROJECT, event=EVENT, shooter="S", **kwargs)


def test_an_event_from_another_project_is_refused():
    with pytest.raises(ValueError, match="does not belong"):
        cli.create_credential(FakeAdmin(event_ok=False), project=PROJECT, event=EVENT, shooter="S", valid_until=soon())


def test_main_prints_the_password_once_and_lists_without_hashes(capsys):
    store = FakeAdmin()
    until = soon().isoformat()
    assert cli.main(["create-credential", "--project", PROJECT, "--event", EVENT, "--shooter", "Meera",
                     "--valid-until", until], store) == 0
    out = capsys.readouterr().out
    assert "password      :" in out and "cannot be shown again" in out
    assert cli.main(["list-credentials"], store) == 0
    listing = capsys.readouterr().out
    assert "cam-1" in listing and "argon2" not in listing and "password" not in listing
    assert cli.main(["revoke-credential", "cam-1"], store) == 0 and store.revoked == ["cam-1"]


def test_main_reports_errors_without_a_traceback(capsys):
    assert cli.main(["create-credential", "--project", PROJECT, "--event", EVENT, "--shooter", "S",
                     "--valid-until", "2000-01-01T00:00:00+00:00"], FakeAdmin()) == 1
    assert "must be in the future" in capsys.readouterr().err


def test_main_without_supabase_settings_exits_2(monkeypatch, capsys):
    monkeypatch.delenv("SUPABASE_URL", raising=False)
    monkeypatch.delenv("SUPABASE_SERVICE_ROLE_KEY", raising=False)
    monkeypatch.delenv("SUPABASE_SECRET_KEY", raising=False)
    assert cli.main(["list-credentials"]) == 2
