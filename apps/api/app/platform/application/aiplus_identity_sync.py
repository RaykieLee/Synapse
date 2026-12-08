"""AI+ 用户 ID 一次性对齐。

遍历 `enterprise-oa` 已绑定的用户，用 `username` 向 AI+ 查询 19 位
`userId`，写入 `aiplus` 连接的 binding。三条 binding（OA / AI+ / 野火）
的 `internal_id` 都指向同一个 `user.id`。

该服务**只补绑定，不建号**：
- 命中：写 `aiplus` binding，`source_managed=False`，避免触发
  `_disable_owned_membership` 的禁用逻辑。
- 未命中：标记 `unlinked` + `AIPLUS_USER_NOT_FOUND`，不阻断其余用户。
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field

from sqlmodel import Session, select

from app.core.clock import get_datetime_utc
from app.platform.core.external_identity_models import ExternalObjectBinding
from app.platform.core.identity_models import SocialClient, User

AIPLUS_CONNECTION_CODE = "aiplus"
OA_CONNECTION_CODE = "enterprise-oa"


@dataclass
class AiplusSyncReport:
    total: int = 0
    linked: int = 0
    already_linked: int = 0
    not_found: int = 0
    skipped: int = 0
    failed: int = 0
    details: list[dict[str, str]] = field(default_factory=list)

    def as_dict(self) -> dict[str, object]:
        return {
            "total": self.total,
            "linked": self.linked,
            "already_linked": self.already_linked,
            "not_found": self.not_found,
            "skipped": self.skipped,
            "failed": self.failed,
            "details": self.details[:200],
        }


def ensure_aiplus_connection(
    session: Session,
    *,
    tenant_id: uuid.UUID,
    base_url: str,
    agent_id: str,
    agent_secret: str,
    aiplus_tenant_id: int,
) -> SocialClient:
    """幂等创建/更新 `aiplus` 连接。"""
    from app.platform.application.connections import encrypt_secret

    connection = session.exec(
        select(SocialClient).where(SocialClient.code == AIPLUS_CONNECTION_CODE)
    ).first()
    if connection is None:
        connection = SocialClient(
            tenant_id=tenant_id,
            name="AI+ 用户目录",
            code=AIPLUS_CONNECTION_CODE,
            social_type="aiplus",
            protocol="oidc",
            client_id=f"aiplus-agent-{agent_id.lower()}",
            discovery_url=base_url.rstrip("/"),
            agent_id=agent_id,
            is_active=True,
            login_enabled=False,
            sync_enabled=False,
            sync_schedule_enabled=False,
            remark="AI+ 用户目录；仅用于 ID 对齐，不参与登录",
        )
        session.add(connection)
        session.flush()
    connection.agent_id = agent_id
    connection.discovery_url = base_url.rstrip("/")
    connection.sync_client_secret = encrypt_secret(agent_secret)
    connection.claim_mapping = {
        **(connection.claim_mapping or {}),
        "aiplus_tenant_id": aiplus_tenant_id,
    }
    session.add(connection)
    session.flush()
    return connection


def sync_aiplus_identities(
    session: Session,
    *,
    tenant_id: uuid.UUID,
    aiplus_client,
    dry_run: bool = False,
    source_connection_code: str = OA_CONNECTION_CODE,
    commit: bool = True,
) -> AiplusSyncReport:
    """遍历 OA 绑定，用 username 查 AI+ 并写入 binding。"""
    report = AiplusSyncReport()
    aiplus_connection = session.exec(
        select(SocialClient).where(
            SocialClient.code == AIPLUS_CONNECTION_CODE,
            SocialClient.tenant_id == tenant_id,
        )
    ).first()
    if aiplus_connection is None:
        raise RuntimeError("AI+ connection is not configured")

    oa_connection = session.exec(
        select(SocialClient).where(
            SocialClient.code == source_connection_code,
            SocialClient.tenant_id == tenant_id,
        )
    ).first()
    if oa_connection is None:
        raise RuntimeError(
            f"source connection {source_connection_code!r} is not configured"
        )

    existing_aiplus = {
        row.internal_id: row
        for row in session.exec(
            select(ExternalObjectBinding).where(
                ExternalObjectBinding.connection_id == aiplus_connection.id,
                ExternalObjectBinding.tenant_id == tenant_id,
                ExternalObjectBinding.object_type == "user",
                ExternalObjectBinding.internal_id.is_not(None),
                ExternalObjectBinding.status == "linked",
            )
        ).all()
    }

    oa_bindings = session.exec(
        select(ExternalObjectBinding).where(
            ExternalObjectBinding.connection_id == oa_connection.id,
            ExternalObjectBinding.tenant_id == tenant_id,
            ExternalObjectBinding.object_type == "user",
            ExternalObjectBinding.internal_id.is_not(None),
            ExternalObjectBinding.status == "linked",
        )
    ).all()

    for oa_binding in oa_bindings:
        report.total += 1
        user = session.get(User, oa_binding.internal_id)
        if user is None:
            report.skipped += 1
            report.details.append(
                {
                    "user_id": str(oa_binding.internal_id),
                    "status": "skipped",
                    "reason": "USER_MISSING",
                }
            )
            continue
        if oa_binding.internal_id in existing_aiplus:
            report.already_linked += 1
            continue

        username = (oa_binding.external_username or "").strip()
        email = (oa_binding.email or user.email or "").strip()
        matched = None
        try:
            if username:
                matched = _match_username(
                    aiplus_client.query(username=username), username
                )
            if matched is None and email:
                matched = _match_email(aiplus_client.search(email), email)
            if matched is None and user.full_name:
                # OA 的 display_name 常带 " -" 之类的尾部标记（如 "邓颖 -"），
                # 需归一化后再比对，否则姓名兜底永远命中不了。
                matched = _match_name(
                    aiplus_client.query(name=_clean_display_name(user.full_name)),
                    user.full_name,
                )
        except Exception as exc:  # noqa: BLE001 - 单用户失败不阻断整批
            report.failed += 1
            report.details.append(
                {
                    "user_id": str(oa_binding.internal_id),
                    "username": username,
                    "status": "failed",
                    "reason": f"{type(exc).__name__}: {exc}"[:180],
                }
            )
            continue

        if matched is None:
            report.not_found += 1
            report.details.append(
                {
                    "user_id": str(oa_binding.internal_id),
                    "username": username,
                    "status": "not_found",
                    "reason": "AIPLUS_USER_NOT_FOUND",
                }
            )
            if not dry_run:
                _upsert_binding(
                    session,
                    connection=aiplus_connection,
                    external_id=f"unresolved:{oa_binding.internal_id}",
                    user=user,
                    username=username,
                    email=email,
                    status="unlinked",
                    reason_code="AIPLUS_USER_NOT_FOUND",
                )
            continue

        if dry_run:
            report.linked += 1
            continue
        _drop_unresolved_binding(session, aiplus_connection, user.id)
        _upsert_binding(
            session,
            connection=aiplus_connection,
            external_id=matched.user_id,
            user=user,
            username=matched.username or username,
            email=matched.email or email,
            status="linked",
            reason_code=None,
        )
        report.linked += 1

    if not dry_run and commit:
        session.commit()
    return report


def _match_username(rows, username: str) -> object | None:
    """AI+ 的 username 查询是前缀/模糊匹配，需再按 username 精确筛一次。"""
    normalized = username.strip().lower()
    for row in rows:
        if (row.username or "").strip().lower() == normalized:
            return row
    return None


def _match_email(rows, email: str) -> object | None:
    normalized = email.strip().lower()
    for row in rows:
        if (row.email or "").strip().lower() == normalized:
            return row
    return None


def _match_name(rows, name: str) -> object | None:
    """姓名兜底：仅当唯一命中且姓名完全一致时采用，避免同名人误绑。"""
    normalized = _clean_display_name(name)
    hits = [
        row
        for row in rows
        if _clean_display_name(row.name or "") == normalized
    ]
    return hits[0] if len(hits) == 1 else None


def _clean_display_name(name: str) -> str:
    """剥掉 OA 姓名里的尾部状态标记，如 "邓颖 -" -> "邓颖"。"""
    cleaned = name.strip()
    for suffix in (" -", " - ", "-"):
        if cleaned.endswith(suffix):
            return cleaned[: -len(suffix)].strip()
    for marker in (" - ", " · "):
        if marker in cleaned:
            return cleaned.split(marker, 1)[0].strip()
    end = max(
        cleaned.rfind(" -"), cleaned.rfind(" ·"), cleaned.rfind(" |")
    )
    return cleaned[:end].strip() if end > 0 else cleaned


def _upsert_binding(
    session: Session,
    *,
    connection: SocialClient,
    external_id: str,
    user: User,
    username: str | None,
    email: str | None,
    status: str,
    reason_code: str | None,
) -> ExternalObjectBinding:
    binding = session.exec(
        select(ExternalObjectBinding).where(
            ExternalObjectBinding.connection_id == connection.id,
            ExternalObjectBinding.object_type == "user",
            ExternalObjectBinding.external_id == external_id,
        )
    ).first()
    if binding is None:
        binding = ExternalObjectBinding(
            tenant_id=connection.tenant_id,
            connection_id=connection.id,
            object_type="user",
            external_id=external_id,
        )
    binding.internal_id = user.id
    binding.external_username = username
    binding.email = email
    binding.display_name = user.full_name
    binding.external_enabled = True
    binding.source_managed = False
    binding.status = status
    binding.reason_code = reason_code
    binding.user_no = _oa_user_no(
        session, user.id, exclude_connection_id=connection.id
    )
    binding.last_seen_at = get_datetime_utc()
    binding.updated_at = get_datetime_utc()
    session.add(binding)
    session.flush()
    return binding


def _drop_unresolved_binding(
    session: Session, connection: SocialClient, user_id: uuid.UUID
) -> None:
    """重新匹配成功后，清掉此前占位的 unresolved 行，避免同一用户两条 binding。"""
    stale = session.exec(
        select(ExternalObjectBinding).where(
            ExternalObjectBinding.connection_id == connection.id,
            ExternalObjectBinding.object_type == "user",
            ExternalObjectBinding.internal_id == user_id,
            ExternalObjectBinding.status == "unlinked",
            ExternalObjectBinding.reason_code == "AIPLUS_USER_NOT_FOUND",
        )
    ).all()
    for row in stale:
        session.delete(row)
    if stale:
        session.flush()


def _oa_user_no(
    session: Session, user_id: uuid.UUID, *, exclude_connection_id: uuid.UUID
) -> str | None:
    value = session.exec(
        select(ExternalObjectBinding.user_no).where(
            ExternalObjectBinding.object_type == "user",
            ExternalObjectBinding.internal_id == user_id,
            ExternalObjectBinding.user_no.is_not(None),
            ExternalObjectBinding.connection_id != exclude_connection_id,
        )
    ).first()
    if not value:
        return None
    return str(value) if not isinstance(value, tuple) else str(value[0])
