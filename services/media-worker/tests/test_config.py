import pytest

from worker.config import ConfigError, load_settings

BASE = {
    "SUPABASE_URL": "http://127.0.0.1:54321/",
    "SUPABASE_SERVICE_ROLE_KEY": "service-key",
    "PASV_ADDRESS": "203.0.113.10",
    "FTP_REQUIRE_TLS": "false",
    "EMBED_API_TOKEN": "x" * 32,
}


def test_defaults_match_deployment_contract():
    s = load_settings(BASE)
    assert s.ftp_port == 2121
    assert (s.pasv_min_port, s.pasv_max_port) == (30000, 30020)
    assert len(s.passive_ports) == 21
    assert s.supabase_url == "http://127.0.0.1:54321"


def test_missing_required():
    with pytest.raises(ConfigError, match="PASV_ADDRESS"):
        load_settings({k: v for k, v in BASE.items() if k != "PASV_ADDRESS"})


def test_inverted_passive_range():
    with pytest.raises(ConfigError, match="PASV_MIN_PORT"):
        load_settings({**BASE, "PASV_MIN_PORT": "30020", "PASV_MAX_PORT": "30000"})


def test_control_port_inside_passive_range():
    with pytest.raises(ConfigError, match="FTP_PORT"):
        load_settings({**BASE, "FTP_PORT": "30005"})


def test_tls_required_by_default_needs_cert():
    env = {k: v for k, v in BASE.items() if k != "FTP_REQUIRE_TLS"}
    with pytest.raises(ConfigError, match="FTP_TLS_CERT"):
        load_settings(env)


def test_short_embed_token_rejected():
    with pytest.raises(ConfigError, match="EMBED_API_TOKEN"):
        load_settings({**BASE, "EMBED_API_TOKEN": "short"})
