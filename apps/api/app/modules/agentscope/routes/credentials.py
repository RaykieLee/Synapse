from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy.exc import IntegrityError

from app.modules.agentscope.application.schemas import (
    AgentCredentialView,
    AgentCredentialWrite,
)
from app.modules.agentscope.infrastructure import credentials, repository
from app.modules.agentscope.infrastructure.models import AgentCredential
from app.modules.agentscope.infrastructure.secrets import encrypt_run_key
from app.modules.agentscope.routes.workflows import AgentRoute, execute
from app.modules.gateway.public_api.chat import (
    KEY_TENANT_HEADER,
    KEY_WORKSPACE_HEADER,
    openai_gateway_url,
)
from app.platform.web_api import (
    CurrentWorkspace,
    SessionDep,
    require_module_access,
    require_workspace_write,
)

router = APIRouter(
    prefix="/ai/credentials",
    tags=["agentscope"],
    route_class=AgentRoute,
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)


@router.get("", response_model=list[AgentCredentialView])
def list_credentials(
    session: SessionDep, workspace: CurrentWorkspace
) -> list[AgentCredentialView]:
    with repository.scope(session, workspace.tenant_id, workspace.workspace_id):
        return [
            AgentCredentialView.model_validate(row)
            for row in credentials.list_credentials(session, workspace.user_id)
        ]


@router.post(
    "", response_model=AgentCredentialView, status_code=201, dependencies=[execute]
)
def create_credential(
    payload: AgentCredentialWrite, session: SessionDep, workspace: CurrentWorkspace
) -> AgentCredentialView:
    require_workspace_write(workspace)
    key = payload.gateway_key.get_secret_value().strip()
    if not key or not key.isascii() or not key.isprintable() or " " in key:
        raise HTTPException(422, "Invalid gateway key")
    session.rollback()
    try:
        response = httpx.get(
            f"{openai_gateway_url()}/models",
            headers={
                "Authorization": f"Bearer {key}",
                KEY_TENANT_HEADER: str(workspace.tenant_id),
                KEY_WORKSPACE_HEADER: str(workspace.workspace_id),
            },
            timeout=8,
        )
    except httpx.HTTPError:
        raise HTTPException(503, "Model gateway is unavailable") from None
    if response.status_code in {401, 403}:
        raise HTTPException(422, "Invalid gateway key for this workspace")
    if response.status_code != 200:
        raise HTTPException(503, "Model gateway is unavailable")
    with repository.scope(session, workspace.tenant_id, workspace.workspace_id):
        if (
            len(credentials.list_credentials(session, workspace.user_id))
            >= credentials.MAX_SAVED_CREDENTIALS
        ):
            raise HTTPException(409, "Workspace credential limit reached")
        row = AgentCredential(
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            owner_id=workspace.user_id,
            title=payload.title,
            gateway_key_encrypted=encrypt_run_key(key),
        )
        session.add(row)
        view = AgentCredentialView.model_validate(row)
        try:
            session.commit()
        except IntegrityError:
            session.rollback()
            raise HTTPException(409, "A credential already has this name") from None
        return view


@router.delete("/{credential_id}", status_code=204, dependencies=[execute])
def delete_credential(
    credential_id: UUID, session: SessionDep, workspace: CurrentWorkspace
) -> Response:
    require_workspace_write(workspace)
    with repository.scope(session, workspace.tenant_id, workspace.workspace_id):
        row = credentials.get_credential(session, credential_id, workspace.user_id)
        if row is None:
            raise HTTPException(404, "Credential not found")
        session.delete(row)
        session.commit()
    return Response(status_code=204)
