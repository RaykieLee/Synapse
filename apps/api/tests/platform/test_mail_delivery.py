from types import SimpleNamespace

import pytest

from app.platform.infra import mail as mail_module
from app.platform.infra.mail_models import MailAccount, MailAccountCreate


def _mail_account() -> MailAccount:
    return MailAccount(
        name="Main",
        code="main",
        email="noreply@example.com",
        username="noreply@example.com",
        password="secret",
        host="smtp.example.com",
        port=465,
        ssl_enable=True,
        starttls_enable=False,
    )


def test_mail_account_create_rejects_url_host() -> None:
    with pytest.raises(ValueError, match="without a URL scheme"):
        MailAccountCreate(
            name="Main",
            code="main",
            email="noreply@example.com",
            host="https://smtp.example.com",
        )


def test_mail_account_create_normalizes_host() -> None:
    account = MailAccountCreate(
        name="Main",
        code="main",
        email="noreply@example.com",
        host=" smtp.example.com ",
    )
    assert account.host == "smtp.example.com"


def test_send_mail_includes_smtp_error_detail(monkeypatch) -> None:
    class FakeMessage:
        def __init__(self, **kwargs) -> None:
            pass

        def send(self, **kwargs):
            return SimpleNamespace(
                success=False,
                error=RuntimeError("Connection refused"),
            )

    monkeypatch.setattr(mail_module.emails.message, "Message", FakeMessage)

    with pytest.raises(RuntimeError, match="Connection refused"):
        mail_module.send_mail(
            account=_mail_account(),
            to_email="user@example.com",
            subject="Test",
            html_content="<p>Test</p>",
        )
