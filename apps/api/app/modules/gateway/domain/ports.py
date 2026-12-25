from __future__ import annotations

import uuid
from typing import Protocol


class RedactionVaultPort(Protocol):
    def put(self, scope: str, placeholder: str, original: str, ttl_seconds: int) -> None: ...
    def get(self, scope: str, placeholder: str) -> str | None: ...
    def active_count(self, tenant_prefix: str = "") -> int: ...


class RuntimeStatePort(Protocol):
    def check_and_record_rpm(self, key_id: str, limit_rpm: int) -> bool: ...
    def mark_cooldown(
        self,
        provider_id: str,
        model_id: str,
        *,
        key_id: str | None = None,
        status_code: int = 500,
        sink_on_429: bool = False,
        seconds: float | None = None,
    ) -> None: ...
    def is_in_cooldown(
        self, provider_id: str, model_id: str, *, key_id: str | None = None
    ) -> bool: ...
    def sink_rank(self, provider_id: str, key_id: str | None) -> int: ...
    def provider_has_cooldown(self, provider_id: str) -> bool: ...
    def key_has_cooldown(self, provider_id: str, key_id: str) -> bool: ...
    def clear_provider_cooldown(self, provider_id: str) -> None: ...
    def next_round_robin_offset(self, scope_key: str, length: int) -> int: ...
    def check_alert_cooldown(self, dedup_key: str, cooldown_minutes: int) -> bool: ...


class AlertMailDispatcherPort(Protocol):
    async def send_alert_email(
        self,
        *,
        tenant_id: uuid.UUID,
        mail_account_id: uuid.UUID | None,
        to_emails: list[str],
        subject: str,
        body: str,
    ) -> tuple[bool, str | None]: ...
