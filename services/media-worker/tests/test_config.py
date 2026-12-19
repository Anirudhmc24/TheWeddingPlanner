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


def test_phase8_defaults_and_overrides():
    s = load_settings(BASE)
    assert (s.ingest_workers, s.quarantine_ttl_hours, s.login_max_failures) == (2, 24, 5)
    assert s.cull_reject_below < s.cull_soft_reject_below and s.face_model_path is None
    s = load_settings({**BASE, "INGEST_WORKERS": "4", "FACE_MODEL_PATH": "/m/face.task", "BLINK_THRESHOLD": "0.5"})
    assert s.ingest_workers == 4 and s.blink_threshold == 0.5 and str(s.face_model_path).endswith("face.task")


def test_embed_token_may_be_empty_until_phase_10_but_never_weak():
    assert load_settings({**BASE, "EMBED_API_TOKEN": ""}).embed_api_token == ""


def test_inverted_cull_thresholds_rejected():
    with pytest.raises(ConfigError, match="CULL_REJECT_BELOW"):
        load_settings({**BASE, "CULL_REJECT_BELOW": "90", "CULL_SOFT_REJECT_BELOW": "10"})


def _without_legacy():
    return {k: v for k, v in BASE.items() if k != "SUPABASE_SERVICE_ROLE_KEY"}


def test_named_secret_key_is_accepted_without_the_legacy_name():
    s = load_settings({**_without_legacy(), "SUPABASE_SECRET_KEY": "sb_secret_media_worker"})
    assert s.supabase_service_role_key == "sb_secret_media_worker"


def test_named_secret_key_wins_over_the_legacy_key():
    s = load_settings({**BASE, "SUPABASE_SECRET_KEY": "sb_secret_media_worker"})
    assert s.supabase_service_role_key == "sb_secret_media_worker"


def test_legacy_key_still_works_until_it_is_retired():
    assert load_settings(BASE).supabase_service_role_key == "service-key"


def test_no_key_at_all_names_the_new_variable():
    with pytest.raises(ConfigError, match="SUPABASE_SECRET_KEY"):
        load_settings(_without_legacy())
