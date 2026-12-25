from __future__ import annotations

import asyncio
import uuid

from sqlalchemy.orm import Session

from app.modules.gateway.domain.ports import AlertMailDispatcherPort, RuntimeStatePort
from app.modules.gateway.infrastructure.alert_dispatcher import (
    EmbeddedSynapseMailDispatcher,
    StandaloneHttpMailDispatcher,
)
from app.modules.gateway.infrastructure.database import gateway_tenant_session
from app.modules.gateway.infrastructure.models import AlertConfig, AlertLog
from app.modules.gateway.infrastructure.redis_store import gateway_runtime_state


class GatewayAlertService:
    """Tenant-aware gateway alert engine reusing Synapse Platform MailAccount via DDD port."""

    def __init__(
        self,
        *,
        runtime_state: RuntimeStatePort | None = None,
        dispatcher: AlertMailDispatcherPort | None = None,
    ) -> None:
        self._runtime = runtime_state or gateway_runtime_state
        self._dispatcher = dispatcher or EmbeddedSynapseMailDispatcher()

    def set_dispatcher(self, dispatcher: AlertMailDispatcherPort) -> None:
        self._dispatcher = dispatcher

    async def dispatch(
        self,
        *,
        tenant_id: uuid.UUID,
        event_type: str,
        severity: str,
        dedup_key: str,
        subject: str,
        body: str,
        force: bool = False,
    ) -> dict[str, object]:
        with gateway_tenant_session(tenant_id) as db:
            cfg = (
                db.query(AlertConfig)
                .filter(AlertConfig.tenant_id == tenant_id)
                .first()
            )
            if cfg is None:
                return {
                    "ok": False,
                    "skipped": True,
                    "error": "Alert config not initialized",
                }
            if not force:
                if not cfg.enabled:
                    return {"ok": False, "skipped": True, "error": "Alerting disabled"}
                if event_type == "failover" and not cfg.alert_on_failover:
                    return {
                        "ok": False,
                        "skipped": True,
                        "error": "Failover alert disabled",
                    }
                if event_type == "all_failed" and not cfg.alert_on_all_failed:
                    return {
                        "ok": False,
                        "skipped": True,
                        "error": "All-failed alert disabled",
                    }
                if event_type == "low_balance" and not cfg.alert_on_low_balance:
                    return {
                        "ok": False,
                        "skipped": True,
                        "error": "Low-balance alert disabled",
                    }
                if not self._runtime.check_alert_cooldown(
                    f"{tenant_id}:{dedup_key}", cfg.cooldown_minutes
                ):
                    return {
                        "ok": False,
                        "skipped": True,
                        "error": "Deduplicated within cooldown window",
                    }

            recipients = [
                e.strip() for e in (cfg.to_emails or []) if e and e.strip()
            ]
            if not recipients:
                err_msg = "No recipient email addresses configured"
                if force:
                    db.add(
                        AlertLog(
                            tenant_id=tenant_id,
                            event_type=event_type,
                            severity=severity,
                            subject=subject,
                            message=body,
                            recipients=[],
                            status="failed",
                            error_message=err_msg,
                        )
                    )
                    db.commit()
                return {"ok": False, "error": err_msg}

            mail_account_id = cfg.mail_account_id

        ok, err_text = await self._dispatcher.send_alert_email(
            tenant_id=tenant_id,
            mail_account_id=mail_account_id,
            to_emails=recipients,
            subject=subject,
            body=body,
        )
        status = "sent" if ok else "failed"

        with gateway_tenant_session(tenant_id) as db:
            db.add(
                AlertLog(
                    tenant_id=tenant_id,
                    event_type=event_type,
                    severity=severity,
                    subject=subject,
                    message=body,
                    recipients=recipients,
                    status=status,
                    error_message=err_text,
                )
            )
            db.commit()

        return {"ok": ok, "status": status, "error": err_text}

    def fire_background(
        self,
        *,
        tenant_id: uuid.UUID,
        event_type: str,
        severity: str,
        dedup_key: str,
        subject: str,
        body: str,
    ) -> None:
        try:
            loop = asyncio.get_running_loop()
            loop.create_task(
                self.dispatch(
                    tenant_id=tenant_id,
                    event_type=event_type,
                    severity=severity,
                    dedup_key=dedup_key,
                    subject=subject,
                    body=body,
                    force=False,
                )
            )
        except RuntimeError:
            pass

    def emit_failover(
        self,
        *,
        tenant_id: uuid.UUID,
        route_name: str,
        failed_provider: str,
        failed_model: str,
        http_status: int,
        error_msg: str,
        fallback_provider: str,
        fallback_model: str,
        request_id: str,
    ) -> None:
        dedup = f"failover:{failed_provider}:{failed_model}:{http_status}"
        subject = f"[Synapse Gateway][Warning] Failover triggered: {failed_provider}/{failed_model} (HTTP {http_status})"
        body = (
            f"Synapse Model Gateway automatically failed over a request.\n\n"
            f"- Request ID: {request_id}\n"
            f"- Route / Model: {route_name}\n"
            f"- Failed Upstream: {failed_provider}/{failed_model} (HTTP {http_status})\n"
            f"- Error: {error_msg}\n"
            f"- Switched To: {fallback_provider}/{fallback_model}\n"
        )
        self.fire_background(
            tenant_id=tenant_id,
            event_type="failover",
            severity="warning",
            dedup_key=dedup,
            subject=subject,
            body=body,
        )

    def emit_all_failed(
        self,
        *,
        tenant_id: uuid.UUID,
        route_name: str,
        http_status: int,
        error_msg: str,
        attempts_count: int,
        request_id: str,
    ) -> None:
        dedup = f"all_failed:{route_name}:{http_status}"
        subject = f"[Synapse Gateway][Critical] All candidates failed for '{route_name}' (HTTP {http_status})"
        body = (
            f"All upstream candidates failed for route '{route_name}'.\n\n"
            f"- Request ID: {request_id}\n"
            f"- Attempts Tried: {attempts_count}\n"
            f"- Last Status: HTTP {http_status}\n"
            f"- Last Error: {error_msg}\n"
        )
        self.fire_background(
            tenant_id=tenant_id,
            event_type="all_failed",
            severity="critical",
            dedup_key=dedup,
            subject=subject,
            body=body,
        )

    def emit_low_balance(
        self,
        *,
        tenant_id: uuid.UUID,
        provider_name: str,
        provider_slug: str,
        key_label: str,
        key_masked: str,
        balance_display: str,
        balance_numeric: float,
        threshold: float,
    ) -> None:
        dedup = f"low_balance:{provider_slug}:{key_masked}"
        who = f"{key_label} ({key_masked})" if key_label else key_masked
        subject = f"[Synapse Gateway][Low Balance] {provider_name} · {who} remaining {balance_display}"
        body = (
            f"Provider API key balance dropped below your configured alert threshold.\n\n"
            f"- Provider: {provider_name} ({provider_slug})\n"
            f"- API Key: {who}\n"
            f"- Current Balance: {balance_display} (numeric: {balance_numeric:.2f})\n"
            f"- Alert Threshold: {threshold:.2f}\n"
        )
        self.fire_background(
            tenant_id=tenant_id,
            event_type="low_balance",
            severity="warning",
            dedup_key=dedup,
            subject=subject,
            body=body,
        )

    async def send_test_email(
        self, db: Session, tenant_id: uuid.UUID
    ) -> dict[str, object]:
        cfg = (
            db.query(AlertConfig)
            .filter(AlertConfig.tenant_id == tenant_id)
            .first()
        )
        if cfg is None or not (cfg.to_emails or []):
            return {
                "ok": False,
                "error": "Please save at least one recipient email address first.",
            }
        return await self.dispatch(
            tenant_id=tenant_id,
            event_type="test",
            severity="info",
            dedup_key="test",
            subject="[Synapse Gateway] Alert Test Email",
            body="This is a test email from Synapse Model Gateway dispatched via your configured Synapse Platform Mail Account.",
            force=True,
        )


alert_service = GatewayAlertService()


def configure_standalone_alert_dispatcher() -> None:
    """Configure standalone gateway process to dispatch alert emails via Synapse internal mail endpoint."""
    alert_service.set_dispatcher(StandaloneHttpMailDispatcher())
