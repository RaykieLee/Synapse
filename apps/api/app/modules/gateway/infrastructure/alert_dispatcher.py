from __future__ import annotations

import asyncio
import html
import uuid
from typing import Any

import httpx
from sqlmodel import Session, select

from app.core.clock import get_datetime_utc
from app.core.config import settings
from app.core.database import engine as platform_engine
from app.platform.infra.mail import send_mail
from app.platform.infra.mail_models import MailAccount, MailLog
from app.platform.tenant_uow import PlatformTenantUnitOfWork


def _dispatch_via_synapse_platform_sync(
    *,
    tenant_id: uuid.UUID,
    mail_account_id: uuid.UUID | None,
    to_emails: list[str],
    subject: str,
    body: str,
) -> tuple[bool, str | None]:
    """Dispatch alert emails using Synapse Platform MailAccount and record MailLog."""
    if not to_emails:
        return False, "No recipient email addresses configured"

    with Session(platform_engine) as raw_session:
        with PlatformTenantUnitOfWork(raw_session, tenant_id) as uow:
            account: MailAccount | None = None
            if mail_account_id is not None:
                account = uow.session.exec(
                    select(MailAccount).where(
                        MailAccount.tenant_id == tenant_id,
                        MailAccount.id == mail_account_id,
                        MailAccount.is_active.is_(True),
                    )
                ).first()
            if account is None:
                account = uow.session.exec(
                    select(MailAccount)
                    .where(
                        MailAccount.tenant_id == tenant_id,
                        MailAccount.is_active.is_(True),
                    )
                    .order_by(
                        MailAccount.is_default.desc(), MailAccount.created_at.asc()
                    )
                ).first()
            if account is None:
                return (
                    False,
                    "No active Synapse platform MailAccount configured for this tenant",
                )

            escaped = html.escape(body).replace("\n", "<br/>")
            html_content = (
                f"<div style='font-family:sans-serif;line-height:1.6'>{escaped}</div>"
            )
            now = get_datetime_utc()
            errors: list[str] = []

            for recipient in to_emails:
                send_status = "success"
                error_msg: str | None = None
                message_id: str | None = None
                try:
                    message_id = send_mail(
                        account=account,
                        to_email=recipient,
                        subject=subject,
                        html_content=html_content,
                    )
                except Exception as exc:
                    send_status = "failed"
                    error_msg = str(exc)[:300]
                    errors.append(f"{recipient}: {error_msg}")

                uow.session.add(
                    MailLog(
                        tenant_id=tenant_id,
                        account_id=account.id,
                        account_code=account.code,
                        account_name=account.name,
                        template_id=None,
                        from_email=str(account.email),
                        from_name=account.name,
                        to_email=recipient,
                        title=subject[:255],
                        content=html_content,
                        send_status=send_status,
                        message_id=message_id,
                        send_message=error_msg,
                        sent_at=now,
                        created_at=now,
                    )
                )
            raw_session.commit()
            if errors:
                return False, "; ".join(errors)[:400]
            return True, None


class EmbeddedSynapseMailDispatcher:
    """In-process dispatcher invoking Synapse Platform MailAccount/MailLog directly."""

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
    with Session(platform_engine) as raw_session:
        with PlatformTenantUnitOfWork(raw_session, tenant_id) as uow:
            accounts = uow.session.exec(
                select(MailAccount)
                .where(
                    MailAccount.tenant_id == tenant_id,
                    MailAccount.is_active.is_(True),
                )
                .order_by(MailAccount.is_default.desc(), MailAccount.created_at.asc())
            ).all()
            return [
                {
                    "id": str(acc.id),
                    "code": acc.code,
                    "name": acc.name,
                    "email": acc.email,
                    "host": acc.host,
                    "port": acc.port,
                    "is_default": acc.is_default,
                }
                for acc in accounts
            ]
