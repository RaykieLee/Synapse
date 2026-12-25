"""Domain rules for dual-scope identity derivation, ACLs, and redaction."""

from __future__ import annotations

import hashlib
import re
import uuid
from typing import Any

from app.modules.agentscope.public_api.contracts import ResourceScope

VALID_SCOPES: frozenset[str] = frozenset({"personal", "workspace"})
_REQUEST_ID_PATTERN = re.compile(r"^[A-Za-z0-9._:-]{1,128}$")


class AgentScopeError(Exception):
    """Base error mapped cleanly to HTTP error envelopes."""

    def __init__(
        self,
        message: str,
        *,
        status_code: int = 400,
        code: str = "AGENTSCOPE_ERROR",
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.code = code
        self.details = details or {}


class ResourceNotFoundError(AgentScopeError):
    """Raised when a resource does not exist or is invisible to the caller."""

    def __init__(
        self,
        message: str = "资源不存在或当前账号无权访问",
        *,
        code: str = "AGENTSCOPE_RESOURCE_NOT_FOUND",
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message, status_code=404, code=code, details=details)


class ResourceConflictError(AgentScopeError):
    """Raised on uniqueness conflicts or state transitions such as running sessions."""

    def __init__(
        self,
        message: str = "资源状态冲突",
        *,
        code: str = "AGENTSCOPE_RESOURCE_CONFLICT",
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message, status_code=409, code=code, details=details)


class PermissionDeniedError(AgentScopeError):
    """Raised when the caller lacks workspace or module permission."""

    def __init__(
        self,
        message: str = "当前账号没有执行该操作的权限",
        *,
        code: str = "AGENTSCOPE_FORBIDDEN",
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message, status_code=403, code=code, details=details)


class AgentScopeValidationError(AgentScopeError):
    """Raised on domain invariant violations or rejected input."""

    def __init__(
        self,
        message: str = "请求参数校验未通过",
        *,
        code: str = "AGENTSCOPE_VALIDATION_ERROR",
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message, status_code=422, code=code, details=details)


class CredentialValidationError(AgentScopeValidationError):
    """Raised when Synapse Model Gateway rejects a credential or model lookup."""

    def __init__(
        self,
        message: str = "模型网关校验未通过：密钥无效、已停用，或不属于当前租户/工作空间",
        *,
        code: str = "CREDENTIAL_VALIDATION_FAILED",
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message, code=code, details=details)


class ApprovalExpiredError(AgentScopeError):
    """Raised when an interactive HITL approval request has expired."""

    def __init__(
        self,
        message: str = "该工具审批请求已过期或会话已结束",
        *,
        code: str = "APPROVAL_EXPIRED",
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message, status_code=410, code=code, details=details)


class UpstreamUnavailableError(AgentScopeError):
    """Raised when AgentScope runtime or Model Gateway fails or is unconfigured."""

    def __init__(
        self,
        message: str = "上游智能体或模型网关服务暂不可用",
        *,
        status_code: int = 503,
        code: str = "AGENTSCOPE_UPSTREAM_UNAVAILABLE",
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message, status_code=status_code, code=code, details=details)


def actor_owner_id(
    tenant_id: uuid.UUID,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
) -> str:
    """Derive deterministic 64-hex runtime owner partition for one workspace user."""
    raw = f"{tenant_id}:{workspace_id}:{user_id}".encode()
    return hashlib.sha256(raw).hexdigest()


def workspace_owner_id(
    tenant_id: uuid.UUID,
    workspace_id: uuid.UUID,
) -> str:
    """Derive deterministic 64-hex shared partition for workspace-scoped assets."""
    raw = f"workspace:{tenant_id}:{workspace_id}".encode()
    return hashlib.sha256(raw).hexdigest()


def resolve_runtime_owner_id(
    scope: ResourceScope,
    *,
    tenant_id: uuid.UUID,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
) -> str:
    """Resolve runtime owner key according to resource scope."""
    if scope == "workspace":
        return workspace_owner_id(tenant_id, workspace_id)
    if scope == "personal":
        return actor_owner_id(tenant_id, workspace_id, user_id)
    raise AgentScopeValidationError(
        f"Unsupported scope: {scope}",
        code="UNSUPPORTED_RESOURCE_SCOPE",
    )


def can_read_scoped_resource(
    scope: str,
    *,
    owner_user_id: uuid.UUID,
    actor_user_id: uuid.UUID,
) -> bool:
    """Return True if actor inside the workspace may read the scoped resource."""
    if scope == "workspace":
        return True
    if scope == "personal":
        return owner_user_id == actor_user_id
    return False


def can_write_scoped_resource(
    scope: str,
    *,
    owner_user_id: uuid.UUID,
    actor_user_id: uuid.UUID,
    has_write_permission: bool,
    is_workspace_writable: bool,
) -> bool:
    """Return True if actor may mutate or delete the scoped resource."""
    if not is_workspace_writable or not has_write_permission:
        return False
    if scope == "workspace":
        return True
    if scope == "personal":
        return owner_user_id == actor_user_id
    return False


def mask_gateway_key(raw_key: str) -> str:
    """Return a non-reversible masked key preview suitable for UI display."""
    stripped = raw_key.strip()
    if len(stripped) <= 4:
        return "****"
    if len(stripped) <= 10:
        return f"{stripped[:2]}...****{stripped[-2:]}"
    return f"{stripped[:6]}...****{stripped[-4:]}"


def resolve_request_id(raw_value: str | None) -> str:
    """Preserve a valid incoming X-Request-ID or generate a fresh trace ID."""
    if raw_value is not None:
        candidate = raw_value.strip()
        if _REQUEST_ID_PATTERN.fullmatch(candidate):
            return candidate
    return uuid.uuid4().hex
