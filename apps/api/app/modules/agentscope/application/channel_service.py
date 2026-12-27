"""Manage Workspace IM channels and route authenticated messages."""

import hashlib
import json
import re
from datetime import timedelta
from uuid import UUID

from sqlalchemy import func
from sqlmodel import Session, col, select

from app.core.clock import get_datetime_utc
from app.modules.agentscope.domain.channel_contracts import ChannelPublic, NormalizedEvent
from app.modules.agentscope.domain.resource_scope import AgentScopeValidationError, ResourceNotFoundError
from app.modules.agentscope.infrastructure.persistence.channel_models import RuntimeChannel, RuntimeChannelEvent, RuntimeChannelRoute
from app.modules.agentscope.infrastructure.persistence.runtime_models import RuntimeCredential, RuntimeResource
from app.platform.public_api import get_sensitive_value_protector
from app.platform.web_api import WorkspaceContext, WorkspaceUnitOfWork
from pydantic import SecretStr

REQUIRED = {
    "feishu": {"app_id", "app_secret"},
    "dingtalk": {"client_id", "client_secret", "robot_code"},
    "discord": {"bot_token", "application_id", "public_key"},
}
NOTICE_MODES = {'feishu':'webhook','dingtalk':'webhook','discord':'webhook'}
OPTIONAL = {"feishu": {"verification_token", "encrypt_key", "bot_open_id","owner_open_id"}, "dingtalk": {"owner_open_id"}, "discord": {"owner_open_id"}}


def channel_scope(session: Session, workspace: WorkspaceContext):
    return WorkspaceUnitOfWork(session, tenant_id=workspace.tenant_id, workspace_id=workspace.workspace_id)


def channel_row(session: Session, channel_id: UUID, *, lock=False) -> RuntimeChannel:
    query = select(RuntimeChannel).where(RuntimeChannel.id == channel_id)
    row = session.exec(query.with_for_update() if lock else query).first()
    if row is None:
        raise ResourceNotFoundError("IM channel not found")
    return row


def shared_agent(session: Session, agent_id: UUID) -> RuntimeResource:
    row = session.exec(select(RuntimeResource).where(
        RuntimeResource.id == agent_id, RuntimeResource.resource_type == "agent",
        RuntimeResource.resource_scope == "workspace", RuntimeResource.status == "active",
    )).first()
    if row is None:
        raise ResourceNotFoundError("Workspace Agent is unavailable")
    model = row.config_json.get("default_model")
    credential_id = row.config_json.get("default_credential_id")
    if not isinstance(model, str) or not model.strip():
        raise AgentScopeValidationError("Select an Agent with a default Gateway model", code="CHANNEL_MODEL_REQUIRED")
    if credential_id:
        credential = session.exec(select(RuntimeCredential).where(
            RuntimeCredential.id == UUID(credential_id), RuntimeCredential.scope == "workspace",
            RuntimeCredential.status == "active",
        )).first()
        if credential is None:
            raise AgentScopeValidationError("Channel Agents require a Workspace Gateway credential", code="CHANNEL_CREDENTIAL_UNAVAILABLE")
    return row


def _binding(row, key):
    return ["channel-v1", str(row.tenant_id), str(row.workspace_id), str(row.id), row.platform, key]


def update_credentials(row: RuntimeChannel, credentials: dict[str, SecretStr]):
    ciphertext = json.loads(row.credentials or "{}")
    protector = get_sensitive_value_protector()
    for key, secret in credentials.items():
        if key not in REQUIRED[row.platform] | OPTIONAL[row.platform]:
            raise AgentScopeValidationError("Unknown platform field", code="CHANNEL_CREDENTIAL_FIELD")
        value = secret.get_secret_value().strip()
        if not value:
            continue
        if len(value) > 2048 or any(ord(c) < 32 or ord(c) == 127 for c in value):
            raise AgentScopeValidationError("Invalid credential format", code="CHANNEL_CREDENTIAL_FORMAT")
        if key=="owner_open_id" and (len(value)>200 or (row.platform=="discord" and not re.fullmatch(r"[0-9]{1,20}",value))):
            raise AgentScopeValidationError("Invalid private notification identity", code="CHANNEL_CREDENTIAL_FORMAT")
        if key == "public_key" and not re.fullmatch(r"[0-9a-fA-F]{64}", value):
            raise AgentScopeValidationError("Discord public key must be 64 hexadecimal characters", code="CHANNEL_CREDENTIAL_FORMAT")
        if key == "application_id" and not re.fullmatch(r"[0-9]{1,20}", value):
            raise AgentScopeValidationError("Invalid Discord application ID", code="CHANNEL_CREDENTIAL_FORMAT")
        if key == "public_key":
            value = value.lower()
        ciphertext[key] = protector.encrypt(json.dumps([_binding(row, key), value]))
    missing = sorted(REQUIRED[row.platform] - ciphertext.keys())
    if row.platform == "feishu" and not {"verification_token", "encrypt_key"} & ciphertext.keys():
        missing.append("verification_token / encrypt_key")
    if missing:
        raise AgentScopeValidationError(f"Required platform fields: {', '.join(missing)}", code="CHANNEL_CREDENTIAL_REQUIRED")
    row.credentials = json.dumps(ciphertext)
    row.configured_fields = json.dumps(sorted(ciphertext))


def secrets_for_worker(row: RuntimeChannel) -> dict[str, SecretStr]:
    protector = get_sensitive_value_protector()
    try:
        result = {}
        for key, token in json.loads(row.credentials).items():
            binding, value = json.loads(protector.decrypt(token))
            if binding != _binding(row, key) or not isinstance(value, str):
                raise ValueError
            result[key] = SecretStr(value)
        return result
    except Exception:
        raise AgentScopeValidationError("Channel credentials could not be opened", code="CHANNEL_CREDENTIAL_INVALID") from None


def route_rows(session: Session, channel_id: UUID):
    return select(RuntimeChannelRoute).where(RuntimeChannelRoute.channel_id == channel_id)


def match_route(session: Session, channel: RuntimeChannel, event: NormalizedEvent):
    rules = session.exec(route_rows(session, channel.id).where(RuntimeChannelRoute.enabled.is_(True)).order_by(
        col(RuntimeChannelRoute.priority), col(RuntimeChannelRoute.created_at), col(RuntimeChannelRoute.id),
    ))
    return next((rule for rule in rules if (
        (not rule.external_chat_id or rule.external_chat_id == event.chat_id)
        and (not rule.external_sender_id or rule.external_sender_id == event.sender_id)
        and (not rule.external_guild_id or rule.external_guild_id == event.guild_id)
        and (not rule.keyword_prefix or event.text.casefold().startswith(rule.keyword_prefix.casefold()))
    )), None)


def conversation_key(channel: RuntimeChannel, event: NormalizedEvent, agent_id: UUID, strategy: str) -> str:
    parts = [str(channel.id), channel.revision, str(agent_id), strategy, event.guild_id, event.chat_id]
    if strategy == "thread" or (channel.transport_mode=="gateway" and not event.group):
        parts.append(event.thread_id)
    # A private channel always partitions by the external sender as well.
    if strategy == "sender" or not event.group:
        parts.append(event.sender_id)
    return hashlib.sha256(json.dumps(parts).encode()).hexdigest()


def changed(row: RuntimeChannel):
    row.revision += 1
    row.updated_at = get_datetime_utc()
    row.sync_status, row.synced_at, row.last_error = "pending", None, None


def channel_view(session: Session, row: RuntimeChannel) -> ChannelPublic:
    cutoff = get_datetime_utc() - timedelta(hours=24)
    counts = dict(session.exec(select(RuntimeChannelEvent.direction, func.count()).where(
        RuntimeChannelEvent.channel_id == row.id, RuntimeChannelEvent.created_at >= cutoff,
        RuntimeChannelEvent.status == "delivered",
    ).group_by(col(RuntimeChannelEvent.direction))).all())
    agent_name = session.exec(select(RuntimeResource.name).where(
        RuntimeResource.id == row.default_agent_id, RuntimeResource.resource_scope == "workspace",
        RuntimeResource.resource_type == "agent", RuntimeResource.status == "active",
    )).first()
    last_activity = session.exec(select(func.max(col(RuntimeChannelEvent.created_at))).where(RuntimeChannelEvent.channel_id == row.id)).one()
    return ChannelPublic(
        transport_mode=row.transport_mode,lease_epoch=row.lease_epoch,heartbeat_at=row.heartbeat_at,
        id=row.id, revision=row.revision, name=row.name, platform=row.platform, default_agent_id=row.default_agent_id,
        default_agent_name=agent_name, session_strategy=row.session_strategy, mention_required=row.mention_required,
        enabled=row.enabled, sync_status=row.sync_status, synced_at=row.synced_at, last_error=row.last_error,
        configured_fields=json.loads(row.configured_fields), inbound_count=counts.get("inbound", 0),
        outbound_count=counts.get("outbound", 0), last_activity_at=last_activity,
        webhook_path=f"/api/v1/ai/channels/webhooks/{row.platform}/{row.id}?tenant={row.tenant_id}&workspace={row.workspace_id}",
        created_at=row.created_at, updated_at=row.updated_at,
    )
