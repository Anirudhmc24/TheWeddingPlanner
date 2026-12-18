"""End-to-end over a real socket: an FTP client uploads to the real server and a fake store receives the row."""

from __future__ import annotations

import io
import socket
import threading
import time
from datetime import UTC, datetime, timedelta
from ftplib import FTP, FTP_TLS, error_perm
from pathlib import Path

import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID

from tests.fakes import PASSWORD, FakeStore, FixedDetector, good_jpeg, make_credential, make_settings
from worker.ftp_server import build_server


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def self_signed(tmp_path: Path) -> tuple[Path, Path]:
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "localhost")])
    now = datetime.now(UTC)
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
            .serial_number(x509.random_serial_number()).not_valid_before(now - timedelta(days=1))
            .not_valid_after(now + timedelta(days=2)).sign(key, hashes.SHA256()))
    cert_path, key_path = tmp_path / "cert.pem", tmp_path / "key.pem"
    cert_path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    key_path.write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.TraditionalOpenSSL,
                                           serialization.NoEncryption()))
    return cert_path, key_path


class Running:
    def __init__(self, tmp_path: Path, tls: bool = False, **env: str) -> None:
        self.cred = make_credential()
        self.store = FakeStore(self.cred)
        port = free_port()
        base = free_port()
        extra = {"FTP_PORT": str(port), "PASV_MIN_PORT": str(base), "PASV_MAX_PORT": str(base + 15),
                 "FTP_MAX_CONS_PER_IP": "20", **env}
        if tls:
            cert, key = self_signed(tmp_path)
            extra.update(FTP_REQUIRE_TLS="true", FTP_TLS_CERT=str(cert), FTP_TLS_KEY=str(key))
        self.settings = make_settings(tmp_path, **extra)
        self.port = port
        self.server, self.service = build_server(self.settings, self.store, FixedDetector())
        self.stop = threading.Event()
        self.thread = threading.Thread(target=self._loop, daemon=True)
        self.thread.start()

    def _loop(self) -> None:
        while not self.stop.is_set():
            self.server.serve_forever(timeout=0.05, blocking=False, handle_exit=False)

    def close(self) -> None:
        self.stop.set()
        self.thread.join(timeout=5)
        self.server.close_all()
        self.service.shutdown()

    def wait_for_photos(self, n: int = 1, seconds: float = 10) -> None:
        end = time.time() + seconds
        while len(self.store.photos) < n and time.time() < end:
            time.sleep(0.05)


@pytest.fixture
def plain(tmp_path):
    r = Running(tmp_path)
    yield r
    r.close()


@pytest.fixture
def secure(tmp_path):
    r = Running(tmp_path, tls=True)
    yield r
    r.close()


def login(r: Running, password: str = PASSWORD) -> FTP:
    ftp = FTP()
    ftp.connect("127.0.0.1", r.port, timeout=10)
    ftp.login(r.cred.username, password)
    return ftp


def test_plain_upload_creates_a_pending_photo_row(plain):
    ftp = login(plain)
    ftp.storbinary("STOR IMG_0042.JPG", io.BytesIO(good_jpeg()))
    ftp.quit()
    plain.wait_for_photos()
    (row,) = plain.store.photos
    assert row["original_filename"] == "IMG_0042.JPG" and row["credential_id"] == plain.cred.id
    assert not list((plain.settings.ingest_root / plain.cred.id).iterdir())  # local copy deleted


def test_same_file_twice_makes_one_photo(plain):
    for name in ("a.jpg", "a-retry.jpg"):
        ftp = login(plain)
        ftp.storbinary(f"STOR {name}", io.BytesIO(good_jpeg()))
        ftp.quit()
        plain.wait_for_photos()
    plain.service.shutdown()
    assert len(plain.store.photos) == 1 and len(plain.store.uploads) == 2


def test_wrong_password_and_unknown_user_get_the_same_530(plain):
    for user, pw in ((plain.cred.username, "nope"), ("nobody", PASSWORD)):
        ftp = FTP()
        ftp.connect("127.0.0.1", plain.port, timeout=10)
        with pytest.raises(error_perm, match="530"):
            ftp.login(user, pw)
        ftp.close()


def test_only_jpeg_names_are_stored(plain):
    ftp = login(plain)
    for bad in ("note.txt", "x.png", "evil.jpg.exe"):
        with pytest.raises(error_perm, match="550"):
            ftp.storbinary(f"STOR {bad}", io.BytesIO(b"data"))
    ftp.quit()
    assert not plain.store.photos


def test_a_camera_cannot_read_delete_or_rename(plain):
    ftp = login(plain)
    ftp.storbinary("STOR keep.jpg", io.BytesIO(b"\xff\xd8 not decodable \xff\xd9"))
    for cmd in ("DELE keep.jpg", "RNFR keep.jpg", "RMD sub"):
        with pytest.raises(error_perm):
            ftp.sendcmd(cmd)
    with pytest.raises(error_perm):
        ftp.retrbinary("RETR keep.jpg", lambda b: None)
    ftp.quit()


def test_paths_cannot_leave_the_jail(plain):
    ftp = login(plain)
    ftp.cwd("/")
    assert ftp.pwd() == "/"
    ftp.storbinary("STOR ../../outside.jpg", io.BytesIO(good_jpeg()))  # resolved inside the jail
    ftp.quit()
    plain.wait_for_photos()
    assert not (plain.settings.ingest_root.parent / "outside.jpg").exists()
    assert not (plain.settings.ingest_root / "outside.jpg").exists()


def test_an_oversize_upload_is_aborted_and_nothing_is_ingested(tmp_path):
    r = Running(tmp_path, MAX_UPLOAD_BYTES="20000")
    try:
        ftp = login(r)
        with pytest.raises((error_perm, OSError, EOFError)):
            ftp.storbinary("STOR big.jpg", io.BytesIO(good_jpeg(3) * 4))
        time.sleep(0.5)
        assert not r.store.photos
    finally:
        r.close()


def test_a_revoked_credential_cannot_log_in_and_its_late_files_are_dropped(plain):
    ftp = login(plain)
    plain.store.credentials[plain.cred.id] = make_credential(id=plain.cred.id, revoked_at=datetime.now(UTC))
    ftp.storbinary("STOR late.jpg", io.BytesIO(good_jpeg()))  # already-open session: the file is dropped
    ftp.quit()
    time.sleep(0.8)
    assert not plain.store.photos
    with pytest.raises(error_perm, match="530"):
        login(plain)


def test_ftps_round_trip_with_tls_on_control_and_data(secure):
    ftp = FTP_TLS()
    ftp.connect("127.0.0.1", secure.port, timeout=10)
    ftp.login(secure.cred.username, PASSWORD)
    ftp.prot_p()
    ftp.storbinary("STOR secure.jpg", io.BytesIO(good_jpeg(9)))
    ftp.quit()
    secure.wait_for_photos()
    assert len(secure.store.photos) == 1


def test_tls_server_refuses_a_plaintext_login(secure):
    ftp = FTP()
    ftp.connect("127.0.0.1", secure.port, timeout=10)
    with pytest.raises(error_perm):
        ftp.login(secure.cred.username, PASSWORD)  # no AUTH TLS first
    ftp.close()


def test_tls_server_refuses_a_clear_data_channel(secure):
    ftp = FTP_TLS()
    ftp.connect("127.0.0.1", secure.port, timeout=10)
    ftp.login(secure.cred.username, PASSWORD)  # control channel is secured by AUTH TLS; PROT P is not sent
    with pytest.raises(error_perm, match="550"):
        ftp.storbinary("STOR clear.jpg", io.BytesIO(good_jpeg()))  # PASV is refused without PROT P
    ftp.close()
    assert not secure.store.photos
