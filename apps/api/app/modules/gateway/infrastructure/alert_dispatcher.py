from __future__ import annotations

import asyncio
import uuid
from typing import Any

import httpx

from app.core.config import settings
from app.platform.web_api import create_tenant_mail_service


def _dispatch_via_synapse_platform_sync(
    *,
    tenant_id: uuid.UUID,
    mail_account_id: uuid.UUID | None,
    to_emails: list[str],
    subject: str,
    body: str,
) -> tuple[bool, str | None]:
    """Dispatch alert emails via Synapse Platform's public mail service."""
    return create_tenant_mail_service().dispatch_alert_email(
        tenant_id=tenant_id,
        mail_account_id=mail_account_id,
        to_emails=to_emails,
        subject=subject,
        body=body,
    )


class EmbeddedSynapseMailDispatcher:
    """In-process dispatcher invoking Synapse Platform MailAccount/MailLog via public_api."""

    async def send_alert_email(
        self,
        *,
        tenant_id: uuid.UUID,
        mail_account_id: uuid.UUID | None,
        to_emails: list[str],
        subject: str,
        body: str,
    ) -> tuple[bool, str | None]:
        return await asyncio.to_thread(
            _dispatch_via_synapse_platform_sync,
            tenant_id=tenant_id,
            mail_account_id=mail_account_id,
            to_emails=to_emails,
            subject=subject,
            body=body,
        )


class StandaloneHttpMailDispatcher:
    """Standalone-mode dispatcher calling Synapse signed internal mail dispatch API."""

    def __init__(self, base_url: str | None = None) -> None:
        self._base_url = (base_url or settings.GATEWAY_SYNAPSE_INTERNAL_URL).rstrip("/")

    async def send_alert_email(
        self,
        *,
        tenant_id: uuid.UUID,
        mail_account_id: uuid.UUID | None,
        to_emails: list[str],
        subject: str,
        body: str,
    ) -> tuple[bool, str | None]:
        url = f"{self._base_url}/api/v1/mail/internal/dispatch"
        payload: dict[str, Any] = {
            "mail_account_id": str(mail_account_id) if mail_account_id else None,
            "to_emails": to_emails,
            "subject": subject,
            "body": body,
        }
        headers = {
            "X-Gateway-Internal-Secret": settings.GATEWAY_INTERNAL_SECRET,
            "X-Tenant-ID": str(tenant_id),
        }
        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                resp = await client.post(url, json=payload, headers=headers)
                if resp.status_code >= 400:
                    return (
                        False,
                        f"Synapse mail dispatch HTTP {resp.status_code}: {resp.text[:240]}",
                    )
                data = resp.json()
                return bool(data.get("ok")), data.get("error")
        except Exception as exc:
            return False, f"Synapse mail dispatch unreachable: {str(exc)[:240]}"


def list_tenant_mail_accounts_sync(tenant_id: uuid.UUID) -> list[dict[str, Any]]:
    """List active Synapse Platform MailAccounts for the tenant (safe summary, no passwords)."""
    accounts = create_tenant_mail_service().list_active_accounts(tenant_id=tenant_id)
    return [acc.model_dump(mode="json") for acc in accounts]
