from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response

from app.modules.agentscope.application.resource_schemas import (
    ChannelData,
    ChannelDelivery,
    ConnectorSecret,
    ConnectorView,
    DocumentData,
    McpData,
    McpInspection,
    ResourceKind,
    ResourcePage,
    ResourceSummary,
    ResourceView,
    ResourceWrite,
)
from app.modules.agentscope.infrastructure import connectors, repository, resources
from app.modules.agentscope.infrastructure.models import AgentResource
from app.modules.agentscope.infrastructure.secrets import (
    decrypt_run_key,
    encrypt_run_key,
)
from app.modules.agentscope.routes.workflows import AgentRoute, configure
from app.platform.web_api import (
    CurrentWorkspace,
    SessionDep,
    WorkspaceContext,
    normalize_pagination,
    require_module_access,
    require_workspace_write,
)

router = APIRouter(
    prefix="/ai/resources",
    tags=["agentscope"],
    route_class=AgentRoute,
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)


def _scope(session, workspace: WorkspaceContext):
    return repository.scope(session, workspace.tenant_id, workspace.workspace_id)


def _resource(
    session,
    kind: ResourceKind,
    workspace: WorkspaceContext,
    resource_id: UUID,
    *,
    lock=False,
):
    row = resources.get_resource(
        session, kind, workspace.user_id, resource_id, lock=lock
    )
    if row is None:
        raise HTTPException(404, "资源不存在")
    return row


def _require_edit(workspace: WorkspaceContext, row: AgentResource):
    if row.owner_id != workspace.user_id and workspace.workspace_role not in {
        "owner",
        "admin",
    }:
        raise HTTPException(403, "仅创建者和空间管理员可以修改")


def _validate_payload(
    kind: ResourceKind, payload: ResourceWrite, workspace: WorkspaceContext
) -> None:
    if payload.data.kind != kind:
        raise HTTPException(422, "资源类型不匹配")
    if isinstance(payload.data, DocumentData) and (
        not payload.data.content.strip() or "\x00" in payload.data.content
    ):
        raise HTTPException(422, "请提交非空的 UTF-8 文本文档")
    if isinstance(
        payload.data, McpData
    ) and payload.data.server not in connectors.servers_for_workspace(
        workspace.tenant_id, workspace.workspace_id
    ):
        raise HTTPException(422, "此工作空间未配置该 MCP 服务")


def _parent(
    session,
    kind: ResourceKind,
    workspace: WorkspaceContext,
    parent_id: UUID | None,
    *,
    lock=False,
):
    if kind == "document" and parent_id is not None:
        _resource(session, "knowledge", workspace, parent_id, lock=lock)
    elif kind == "document" or parent_id is not None:
        raise HTTPException(422, "文档需要选择知识库")


@router.get("/mcp/catalog", response_model=list[ConnectorView])
def list_mcp_catalog(workspace: CurrentWorkspace) -> list[ConnectorView]:
    return [
        ConnectorView(id=server.id, title=server.title)
        for server in connectors.servers_for_workspace(
            workspace.tenant_id, workspace.workspace_id
        ).values()
    ]


@router.get("/{kind}", response_model=ResourcePage)
def list_resources(
    kind: ResourceKind,
    workspace: CurrentWorkspace,
    session: SessionDep,
    page: int = 1,
    page_size: int = 20,
    parent_id: UUID | None = None,
    query: Annotated[str, Query(max_length=160)] = "",
) -> ResourcePage:
    page, page_size = normalize_pagination(
        page=page, page_size=page_size, max_page_size=50
    )
    with _scope(session, workspace):
        _parent(session, kind, workspace, parent_id)
        rows, total = resources.list_resources(
            session,
            kind,
            workspace.user_id,
            page,
            page_size,
            parent_id=parent_id,
            query=query.strip(),
        )
        return ResourcePage(
            items=[
                ResourceSummary(
                    id=row.id,
                    kind=row.kind,
                    title=row.title,
                    note=row.note,
                    owner_id=row.owner_id,
                    updated_at=row.updated_at,
                )
                for row in rows
            ],
            total=total,
        )


@router.get("/{kind}/{resource_id}", response_model=ResourceView)
def get_resource(
    kind: ResourceKind,
    resource_id: UUID,
    session: SessionDep,
    workspace: CurrentWorkspace,
):
    with _scope(session, workspace):
        return resources.resource_view(_resource(session, kind, workspace, resource_id))


@router.post(
    "/{kind}", response_model=ResourceView, status_code=201, dependencies=[configure]
)
def create_resource(
    kind: ResourceKind,
    payload: ResourceWrite,
    session: SessionDep,
    workspace: CurrentWorkspace,
    parent_id: UUID | None = None,
):
    require_workspace_write(workspace)
    _validate_payload(kind, payload, workspace)
    with _scope(session, workspace):
        _parent(session, kind, workspace, parent_id, lock=True)
        if parent_id is not None:
            _, total = resources.list_resources(
                session, "document", workspace.user_id, 1, 0, parent_id=parent_id
            )
            if total >= 100:
                raise HTTPException(409, "每个知识库最多支持 100 份文档")
        view = resources.save_resource(session, workspace, payload, parent_id=parent_id)
        session.commit()
        return view


@router.put(
    "/{kind}/{resource_id}", response_model=ResourceView, dependencies=[configure]
)
def update_resource(
    kind: ResourceKind,
    resource_id: UUID,
    payload: ResourceWrite,
    session: SessionDep,
    workspace: CurrentWorkspace,
):
    require_workspace_write(workspace)
    _validate_payload(kind, payload, workspace)
    with _scope(session, workspace):
        row = _resource(session, kind, workspace, resource_id, lock=True)
        _require_edit(workspace, row)
        if (
            isinstance(payload.data, ChannelData)
            and payload.data.platform != row.data["platform"]
        ):
            row.encrypted_endpoint = None
        view = resources.save_resource(session, workspace, payload, row)
        session.commit()
        return view


@router.delete("/{kind}/{resource_id}", status_code=204, dependencies=[configure])
def delete_resource(
    kind: ResourceKind,
    resource_id: UUID,
    session: SessionDep,
    workspace: CurrentWorkspace,
) -> Response:
    require_workspace_write(workspace)
    with _scope(session, workspace):
        row = _resource(session, kind, workspace, resource_id, lock=True)
        _require_edit(workspace, row)
        session.delete(row)
        session.commit()
    return Response(status_code=204)


@router.get("/mcp/{resource_id}/inspect", response_model=McpInspection)
async def inspect_mcp(
    resource_id: UUID, session: SessionDep, workspace: CurrentWorkspace
):
    with _scope(session, workspace):
        row = _resource(session, "mcp", workspace, resource_id)
        server = connectors.servers_for_workspace(
            workspace.tenant_id, workspace.workspace_id
        ).get(row.data["server"])
    session.rollback()
    if server is None:
        raise HTTPException(409, "此工作空间的 MCP 服务已停止授权")
    try:
        return McpInspection(tools=await connectors.inspect_mcp(server))
    except connectors.ConnectorUnavailable:
        raise HTTPException(502, "无法连接 MCP 服务") from None


@router.put(
    "/channel/{resource_id}/endpoint", status_code=204, dependencies=[configure]
)
def set_channel_endpoint(
    resource_id: UUID,
    payload: ConnectorSecret,
    session: SessionDep,
    workspace: CurrentWorkspace,
) -> Response:
    require_workspace_write(workspace)
    endpoint = payload.endpoint.get_secret_value().strip()
    with _scope(session, workspace):
        row = _resource(session, "channel", workspace, resource_id, lock=True)
        if not connectors.validate_channel_endpoint(row.data["platform"], endpoint):
            raise HTTPException(422, "请输入对应平台的 HTTPS 机器人 Webhook 地址")
        row.encrypted_endpoint = encrypt_run_key(endpoint)
        session.commit()
    return Response(status_code=204)


@router.post(
    "/channel/{resource_id}/deliver", status_code=204, dependencies=[configure]
)
async def send_channel_message(
    resource_id: UUID,
    payload: ChannelDelivery,
    session: SessionDep,
    workspace: CurrentWorkspace,
) -> Response:
    require_workspace_write(workspace)
    with _scope(session, workspace):
        row = _resource(session, "channel", workspace, resource_id)
        if not row.encrypted_endpoint:
            raise HTTPException(409, "请先配置机器人 Webhook")
        platform, endpoint = (
            row.data["platform"],
            decrypt_run_key(row.encrypted_endpoint),
        )
    session.rollback()
    try:
        await connectors.send_channel_message(platform, endpoint, payload.message)
    except connectors.ConnectorUnavailable:
        raise HTTPException(502, "渠道发送失败，请检查机器人配置和网络") from None
    return Response(status_code=204)
