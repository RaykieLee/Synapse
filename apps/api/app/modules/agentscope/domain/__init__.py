"""Domain primitives for AgentScope scoping, ownership, masking, and errors."""

from app.modules.agentscope.domain.resource_scope import (
    VALID_SCOPES,
    AgentScopeError,
    AgentScopeValidationError,
    ApprovalExpiredError,
    CredentialValidationError,
    PermissionDeniedError,
    ResourceConflictError,
    ResourceNotFoundError,
    UpstreamUnavailableError,
    actor_owner_id,
    can_read_scoped_resource,
    can_write_scoped_resource,
    mask_gateway_key,
    resolve_request_id,
    resolve_runtime_owner_id,
    workspace_owner_id,
)

__all__ = [
    "VALID_SCOPES",
    "AgentScopeError",
    "AgentScopeValidationError",
    "ApprovalExpiredError",
    "CredentialValidationError",
    "PermissionDeniedError",
    "ResourceConflictError",
    "ResourceNotFoundError",
    "UpstreamUnavailableError",
    "actor_owner_id",
    "can_read_scoped_resource",
    "can_write_scoped_resource",
    "mask_gateway_key",
    "resolve_request_id",
    "resolve_runtime_owner_id",
    "workspace_owner_id",
]
