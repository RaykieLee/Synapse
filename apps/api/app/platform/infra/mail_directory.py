"""Platform implementation of the public tenant mail directory and alert dispatch."""

import html
import uuid

from sqlmodel import Session, select

from app.core.clock import get_datetime_utc
from app.core.database import engine as platform_engine
from app.platform.infra.mail import send_mail
from app.platform.infra.mail_models import MailAccount, MailLog
from app.platform.public_api.mail import MailAccountSummary
from app.platform.tenant_uow import PlatformTenantUnitOfWork


class SqlTenantMailService:
    """Platform-owned adapter for tenant-scoped MailAccount lookup and alert delivery."""

    def __init__(self, session: Session | None = None) -> None:
        self._session = session

    @staticmethod
    def _to_summary(account: MailAccount) -> MailAccountSummary:
        return MailAccountSummary(
            id=account.id,
            code=account.code,
            name=account.name,
            email=str(account.email),
            host=account.host,
            port=account.port,
            is_default=account.is_default,
        )

    @staticmethod
    def _query_active_accounts(
        session: Session, *, tenant_id: uuid.UUID
    ) -> list[MailAccountSummary]:
        accounts = session.exec(
            select(MailAccount)
            .where(
                MailAccount.tenant_id == tenant_id,
                MailAccount.is_active.is_(True),
            )
            .order_by(MailAccount.is_default.desc(), MailAccount.created_at.asc())
        ).all()
        return [SqlTenantMailService._to_summary(acc) for acc in accounts]

    @staticmethod
    def _query_has_active_account(
        session: Session, *, tenant_id: uuid.UUID, account_id: uuid.UUID
    ) -> bool:
        found = session.exec(
            select(MailAccount.id).where(
                MailAccount.id == account_id,
                MailAccount.tenant_id == tenant_id,
                MailAccount.is_active.is_(True),
            )
        ).first()
        return found is not None

    def list_active_accounts(
        self, *, tenant_id: uuid.UUID
    ) -> list[MailAccountSummary]:
        if self._session is not None:
            return self._query_active_accounts(self._session, tenant_id=tenant_id)
        with Session(platform_engine) as raw_session:
            with PlatformTenantUnitOfWork(raw_session, tenant_id) as uow:
                return self._query_active_accounts(uow.session, tenant_id=tenant_id)

    def has_active_account(
        self, *, tenant_id: uuid.UUID, account_id: uuid.UUID
    ) -> bool:
        if self._session is not None:
            return self._query_has_active_account(
                self._session, tenant_id=tenant_id, account_id=account_id
            )
        with Session(platform_engine) as raw_session:
            with PlatformTenantUnitOfWork(raw_session, tenant_id) as uow:
                return self._query_has_active_account(
                    uow.session, tenant_id=tenant_id, account_id=account_id
                )

    def dispatch_alert_email(
        self,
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
                    "<div style='font-family:sans-serif;line-height:1.6'>"
                    f"{escaped}</div>"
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
