from __future__ import annotations

import uuid
from datetime import UTC, datetime

import pytest
import sqlalchemy as sa
from sqlmodel import Session, SQLModel, create_engine

from app.core.database import engine
from app.core.tenancy_constants import (
    DEFAULT_TENANT_PLAN_ID,
    DEFAULT_TENANT_TEMPLATE_ID,
)
from app.modules.gateway.infrastructure import alert_dispatcher
from app.platform.core import tenancy_models
from app.platform.infra import mail_directory
from app.platform.infra.mail_directory import SqlTenantMailService
from app.platform.infra.mail_models import MailAccount, MailLog
from app.platform.workspace_directory import SqlWorkspaceDirectory

assert tenancy_models


@pytest.mark.skipif(
    engine.dialect.name != "postgresql",
    reason="PostgreSQL tenant-scoped mail integration test",
)
def test_alert_mail_logs_commit_inside_platform_scope(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id = uuid.uuid4()
    recipient = f"alert-{tenant_id.hex}@example.com"
    with engine.connect() as connection:
        connection.execute(
            sa.text("SELECT set_config('app.tenant_id', :tenant_id, false)"),
            {"tenant_id": str(tenant_id)},
        )
        account_id = uuid.uuid4()
        connection.execute(
            sa.text(
                "INSERT INTO public.tenant (id, code, name, is_active, plan_id, "
                "initialization_template_id, created_at, updated_at) "
                "VALUES (:id, :code, 'Alert test', true, :plan_id, :template_id, now(), now())"
            ),
            {
                "id": tenant_id,
                "code": f"alert-{tenant_id.hex}",
                "plan_id": DEFAULT_TENANT_PLAN_ID,
                "template_id": DEFAULT_TENANT_TEMPLATE_ID,
            },
        )
        connection.execute(
            sa.text(
                "INSERT INTO public.mailaccount (id, tenant_id, code, name, email, host, port, "
                "ssl_enable, starttls_enable, is_default, is_active, created_at, updated_at) "
                "VALUES (:id, :tenant_id, :code, 'Alert test', 'alerts@example.com', "
                "'smtp.example.com', 25, false, false, true, true, now(), now())"
            ),
            {
                "id": account_id,
                "tenant_id": tenant_id,
                "code": f"alert-{tenant_id.hex}",
            },
        )
        connection.commit()
    try:
        monkeypatch.setattr(mail_directory, "send_mail", lambda **_: "alert-message")
        ok, error = alert_dispatcher._dispatch_via_synapse_platform_sync(
            tenant_id=tenant_id,
            mail_account_id=None,
            to_emails=[recipient],
            subject="Alert delivery",
            body="Verify persisted mail log",
        )
        assert ok, error
        with engine.connect() as connection:
            connection.execute(
                sa.text("SELECT set_config('app.tenant_id', :tenant_id, false)"),
                {"tenant_id": str(tenant_id)},
            )
            status = connection.execute(
                sa.text(
                    "SELECT send_status FROM public.maillog "
                    "WHERE tenant_id = :tenant_id AND to_email = :recipient"
                ),
                {"tenant_id": tenant_id, "recipient": recipient},
            ).scalar_one()
        assert status == "success"
    finally:
        with engine.connect() as connection:
            connection.execute(
                sa.text("SELECT set_config('app.tenant_id', :tenant_id, false)"),
                {"tenant_id": str(tenant_id)},
            )
            connection.execute(
                sa.text("DELETE FROM public.maillog WHERE tenant_id = :tenant_id"),
                {"tenant_id": tenant_id},
            )
            connection.execute(
                sa.text("DELETE FROM public.mailaccount WHERE tenant_id = :tenant_id"),
                {"tenant_id": tenant_id},
            )
            connection.execute(
                sa.text("DELETE FROM public.tenant WHERE id = :tenant_id"),
                {"tenant_id": tenant_id},
            )
            connection.commit()


def test_alert_dispatcher_rejects_empty_recipients_and_delegates(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id = uuid.uuid4()
    ok, err = alert_dispatcher._dispatch_via_synapse_platform_sync(
        tenant_id=tenant_id,
        mail_account_id=None,
        to_emails=[],
        subject="Alert",
        body="Body",
    )
    assert ok is False
    assert err == "No recipient email addresses configured"

    class _FakeMailService:
        def list_active_accounts(self, *, tenant_id: uuid.UUID):
            return [
                mail_directory.MailAccountSummary(
                    id=uuid.UUID("00000000-0000-0000-0000-000000000001"),
                    code="primary",
                    name="Primary",
                    email="alerts@example.com",
                    host="smtp.example.com",
                    port=465,
                    is_default=True,
                )
            ]

        def has_active_account(
            self, *, tenant_id: uuid.UUID, account_id: uuid.UUID
        ) -> bool:
            return False

        def dispatch_alert_email(
            self,
            *,
            tenant_id: uuid.UUID,
            mail_account_id: uuid.UUID | None,
            to_emails: list[str],
            subject: str,
            body: str,
        ) -> tuple[bool, str | None]:
            return True, None

    monkeypatch.setattr(
        alert_dispatcher, "create_tenant_mail_service", lambda: _FakeMailService()
    )
    accounts = alert_dispatcher.list_tenant_mail_accounts_sync(tenant_id)
    assert len(accounts) == 1
    assert accounts[0]["code"] == "primary"
    ok2, err2 = alert_dispatcher._dispatch_via_synapse_platform_sync(
        tenant_id=tenant_id,
        mail_account_id=None,
        to_emails=["ops@example.com"],
        subject="Alert",
        body="Body",
    )
    assert ok2 is True
    assert err2 is None


def test_sql_tenant_mail_service_queries_and_dispatches_via_uow(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sqlite_engine = create_engine("sqlite://")
    SQLModel.metadata.tables["mailaccount"].create(sqlite_engine)
    SQLModel.metadata.tables["maillog"].create(sqlite_engine)
    tenant_a = uuid.uuid4()
    tenant_b = uuid.uuid4()
    acc_a_default = uuid.uuid4()
    acc_a_inactive = uuid.uuid4()
    acc_b = uuid.uuid4()

    with Session(sqlite_engine) as session:
        session.add_all(
            [
                MailAccount(
                    id=acc_a_default,
                    tenant_id=tenant_a,
                    code="default",
                    name="Default SMTP",
                    email="default@example.com",
                    host="smtp.example.com",
                    port=465,
                    is_default=True,
                    is_active=True,
                    created_at=datetime(2026, 1, 1, tzinfo=UTC),
                ),
                MailAccount(
                    id=acc_a_inactive,
                    tenant_id=tenant_a,
                    code="inactive",
                    name="Inactive SMTP",
                    email="inactive@example.com",
                    host="smtp.example.com",
                    port=465,
                    is_default=False,
                    is_active=False,
                    created_at=datetime(2026, 1, 2, tzinfo=UTC),
                ),
                MailAccount(
                    id=acc_b,
                    tenant_id=tenant_b,
                    code="tenant_b",
                    name="Tenant B SMTP",
                    email="b@example.com",
                    host="smtp.example.com",
                    port=465,
                    is_default=True,
                    is_active=True,
                    created_at=datetime(2026, 1, 1, tzinfo=UTC),
                ),
            ]
        )
        session.commit()

        service = SqlTenantMailService(session)
        listed = service.list_active_accounts(tenant_id=tenant_a)
        assert [item.id for item in listed] == [acc_a_default]
        assert service.has_active_account(tenant_id=tenant_a, account_id=acc_a_default)
        assert not service.has_active_account(
            tenant_id=tenant_a, account_id=acc_a_inactive
        )
        assert not service.has_active_account(tenant_id=tenant_a, account_id=acc_b)

    class _NoopUow:
        def __init__(self, session: Session, tenant_id: uuid.UUID) -> None:
            self.session = session
            self.tenant_id = tenant_id

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return None

    sent_payloads: list[dict[str, str]] = []
    monkeypatch.setattr(mail_directory, "platform_engine", sqlite_engine)
    monkeypatch.setattr(mail_directory, "PlatformTenantUnitOfWork", _NoopUow)
    monkeypatch.setattr(
        mail_directory,
        "send_mail",
        lambda *, account, to_email, subject, html_content: (
            sent_payloads.append(
                {
                    "account": account.code,
                    "to_email": to_email,
                    "subject": subject,
                    "html": html_content,
                }
            )
            or "msg-123"
        ),
    )

    ok, err = SqlTenantMailService().dispatch_alert_email(
        tenant_id=tenant_a,
        mail_account_id=None,
        to_emails=["ops@example.com"],
        subject="Failover",
        body="<script>alert(1)</script>\nLine2",
    )
    assert ok is True
    assert err is None
    assert len(sent_payloads) == 1
    assert "&lt;script&gt;alert(1)&lt;/script&gt;<br/>Line2" in sent_payloads[0]["html"]

    with Session(sqlite_engine) as session:
        logs = session.exec(sa.select(MailLog)).scalars().all()
        assert len(logs) == 1
        assert logs[0].tenant_id == tenant_a
        assert logs[0].send_status == "success"
    sqlite_engine.dispose()


def test_sql_workspace_directory_enforces_tenant_boundary() -> None:
    sqlite_engine = create_engine("sqlite://")
    metadata = sa.MetaData()
    workspace_table = sa.Table(
        "workspace",
        metadata,
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("slug", sa.String(), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("is_default", sa.Boolean(), nullable=False),
        sa.Column("settings_json", sa.JSON(), nullable=False),
    )
    metadata.create_all(sqlite_engine)

    tenant_a = uuid.uuid4()
    tenant_b = uuid.uuid4()
    ws_a = uuid.uuid4()
    with sqlite_engine.begin() as conn:
        conn.execute(
            workspace_table.insert(),
            [
                {
                    "id": ws_a,
                    "tenant_id": tenant_a,
                    "slug": "default",
                    "name": "Default",
                    "status": "active",
                    "is_default": True,
                    "settings_json": {},
                }
            ],
        )

    with Session(sqlite_engine) as session:
        directory = SqlWorkspaceDirectory(session)
        assert directory.exists_in_tenant(tenant_id=tenant_a, workspace_id=ws_a) is True
        assert directory.exists_in_tenant(tenant_id=tenant_b, workspace_id=ws_a) is False
        assert (
            directory.exists_in_tenant(tenant_id=tenant_a, workspace_id=uuid.uuid4())
            is False
        )
    sqlite_engine.dispose()
