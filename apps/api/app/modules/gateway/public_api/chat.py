from uuid import UUID

from app.core.config import settings

KEY_TENANT_HEADER = "X-Synapse-Key-Tenant"
KEY_WORKSPACE_HEADER = "X-Synapse-Key-Workspace"


def openai_gateway_url() -> str:
    return f"{settings.GATEWAY_BASE_URL.rstrip('/')}/v1"


def scoped_key_headers(
    tenant_id: UUID, workspace_id: UUID, run_id: UUID
) -> dict[str, str]:
    return {
        KEY_TENANT_HEADER: str(tenant_id),
        KEY_WORKSPACE_HEADER: str(workspace_id),
        "X-Session-ID": str(run_id),
    }
