from app.core.config import Settings


def new_settings(**overrides) -> Settings:
    return Settings(
        _env_file=None,
        POSTGRES_SERVER="127.0.0.1",
        POSTGRES_USER="branding-test",
        POSTGRES_PASSWORD="isolated-unit-test",
        FIRST_SUPERUSER="branding@example.com",
        FIRST_SUPERUSER_PASSWORD="isolated-unit-test",
        **overrides,
    )


def test_brand_defaults_agree_with_synapse_environment_example(monkeypatch) -> None:
    for name in ("PROJECT_NAME", "REDIS_KEY_PREFIX", "MFA_TOTP_ISSUER"):
        monkeypatch.delenv(name, raising=False)
    config = new_settings()
    assert config.PROJECT_NAME == "Synapse"
    assert config.EMAILS_FROM_NAME == "Synapse"
    assert config.MFA_TOTP_ISSUER == "Synapse"
    assert config.REDIS_KEY_PREFIX == "synapse"


def test_explicit_legacy_and_custom_settings_remain_authoritative(monkeypatch) -> None:
    monkeypatch.setenv("PROJECT_NAME", "Custom tenant portal")
    monkeypatch.setenv("MFA_TOTP_ISSUER", "Fast Vben Admin")
    monkeypatch.setenv("REDIS_KEY_PREFIX", "fast-vben-admin")
    config = new_settings()
    assert config.PROJECT_NAME == "Custom tenant portal"
    assert config.EMAILS_FROM_NAME == "Custom tenant portal"
    assert config.MFA_TOTP_ISSUER == "Fast Vben Admin"
    assert config.REDIS_KEY_PREFIX == "fast-vben-admin"
