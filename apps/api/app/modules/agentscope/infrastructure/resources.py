import re
from uuid import UUID

from sqlalchemy import and_, or_
from sqlmodel import Session, col, func, select

from app.core.clock import get_datetime_utc
from app.modules.agentscope.application.resource_schemas import (
    ResourceKind,
    ResourceView,
    ResourceWrite,
)
from app.modules.agentscope.infrastructure.models import AgentResource
from app.platform.web_api import WorkspaceContext

SHARED_KINDS = frozenset({"knowledge", "document"})


class ResourceUnavailable(Exception):
    pass


def _visible(kind: ResourceKind, actor_id: UUID):
    if kind in SHARED_KINDS:
        return AgentResource.kind == kind
    return and_(AgentResource.kind == kind, AgentResource.owner_id == actor_id)


def list_resources(
    session: Session,
    kind: ResourceKind,
    actor_id: UUID,
    page: int,
    page_size: int,
    *,
    parent_id: UUID | None = None,
    query: str = "",
) -> tuple[list[AgentResource], int]:
    filters = [_visible(kind, actor_id)]
    if parent_id is not None:
        filters.append(AgentResource.parent_id == parent_id)
    if query:
        terms = [
            func.lower(AgentResource.title).contains(query.lower(), autoescape=True),
            func.lower(AgentResource.note).contains(query.lower(), autoescape=True),
        ]
        if kind == "document":
            terms.append(
                func.lower(col(AgentResource.data)["content"].astext).contains(
                    query.lower(), autoescape=True
                )
            )
        filters.append(or_(*terms))
    total = session.exec(select(func.count(AgentResource.id)).where(*filters)).one()
    rows = session.exec(
        select(AgentResource)
        .where(*filters)
        .order_by(col(AgentResource.updated_at).desc(), col(AgentResource.id))
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return list(rows), total


def get_resource(
    session: Session,
    kind: ResourceKind,
    actor_id: UUID,
    resource_id: UUID,
    *,
    lock: bool = False,
) -> AgentResource | None:
    statement = select(AgentResource).where(
        AgentResource.id == resource_id, _visible(kind, actor_id)
    )
    return session.exec(statement.with_for_update() if lock else statement).first()


def save_resource(
    session: Session,
    workspace: WorkspaceContext,
    payload: ResourceWrite,
    row: AgentResource | None = None,
    *,
    parent_id: UUID | None = None,
) -> ResourceView:
    if row is None:
        row = AgentResource(
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            owner_id=workspace.user_id,
            kind=payload.data.kind,
            parent_id=parent_id,
        )
    row.title = payload.title
    row.note = payload.note
    row.data = payload.data.model_dump(mode="json")
    row.updated_at = get_datetime_utc()
    session.add(row)
    return resource_view(row)


def resource_view(row: AgentResource) -> ResourceView:
    return ResourceView(
        id=row.id,
        title=row.title,
        note=row.note,
        data=row.data,
        parent_id=row.parent_id,
        owner_id=row.owner_id,
        updated_at=row.updated_at,
        endpoint_configured=row.encrypted_endpoint is not None,
    )


def knowledge_context(
    session: Session, actor_id: UUID, library_ids: list[UUID], message: str
) -> str:
    excerpts = []
    query = message.strip()[:160]
    if not query:
        return ""
    terms = dict.fromkeys((query, *re.findall(r"\w{2,40}", query)[:6]))
    for library_id in library_ids:
        if get_resource(session, "knowledge", actor_id, library_id) is None:
            raise ResourceUnavailable
        seen: set[UUID] = set()
        for term in terms:
            rows, _ = list_resources(
                session, "document", actor_id, 1, 2, parent_id=library_id, query=term
            )
            for row in rows:
                if row.id in seen:
                    continue
                content = row.data["content"]
                start = max(0, content.lower().find(term.lower()) - 400)
                excerpts.append(f"{row.title}\n{content[start : start + 1800]}")
                seen.add(row.id)
                if len(seen) == 2:
                    break
            if len(seen) == 2:
                break
    return "\n\n".join(excerpts)


def selected_resources(
    session: Session, kind: ResourceKind, actor_id: UUID, ids: list[UUID]
) -> list[AgentResource]:
    selected = []
    for resource_id in dict.fromkeys(ids):
        row = get_resource(session, kind, actor_id, resource_id)
        if row is None:
            raise ResourceUnavailable
        selected.append(row)
    return selected
