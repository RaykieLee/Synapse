from __future__ import annotations

import uuid

import pytest
from sqlalchemy import text

from app.core.database import engine
from app.core.tenancy_constants import (
    DEFAULT_TENANT_PLAN_ID,
    DEFAULT_TENANT_TEMPLATE_ID,
)
from app.modules.gateway.infrastructure import alert_dispatcher
from app.platform.core import tenancy_models

assert tenancy_models

pytestmark = pytest.mark.skipif(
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
            text("SELECT set_config('app.tenant_id', :tenant_id, false)"),
            {"tenant_id": str(tenant_id)},
        )
        account_id = uuid.uuid4()
        connection.execute(
            text(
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
            text(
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
        monkeypatch.setattr(alert_dispatcher, "send_mail", lambda **_: "alert-message")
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
                text("SELECT set_config('app.tenant_id', :tenant_id, false)"),
                {"tenant_id": str(tenant_id)},
            )
            status = connection.execute(
                text(
                    "SELECT send_status FROM public.maillog "
                    "WHERE tenant_id = :tenant_id AND to_email = :recipient"
                ),
                {"tenant_id": tenant_id, "recipient": recipient},
            ).scalar_one()
        assert status == "success"
    finally:
        with engine.connect() as connection:
            connection.execute(
                text("SELECT set_config('app.tenant_id', :tenant_id, false)"),
                {"tenant_id": str(tenant_id)},
            )
            connection.execute(
                text("DELETE FROM public.maillog WHERE tenant_id = :tenant_id"),
                {"tenant_id": tenant_id},
            )
            connection.execute(
                text("DELETE FROM public.mailaccount WHERE tenant_id = :tenant_id"),
                {"tenant_id": tenant_id},
            )
            connection.execute(
                text("DELETE FROM public.tenant WHERE id = :tenant_id"),
                {"tenant_id": tenant_id},
            )
            connection.commit()
