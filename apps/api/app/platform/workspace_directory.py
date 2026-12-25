"""Platform implementation of the public workspace directory."""

import uuid

from sqlmodel import Session, select

from app.platform.core.workspace_models import Workspace


class SqlWorkspaceDirectory:
    """Platform-owned adapter for narrow workspace existence checks."""

    def __init__(self, session: Session) -> None:
        self._session = session

    def exists_in_tenant(
        self, *, tenant_id: uuid.UUID, workspace_id: uuid.UUID
    ) -> bool:
        found = self._session.exec(
            select(Workspace.id).where(
                Workspace.id == workspace_id,
                Workspace.tenant_id == tenant_id,
            )
        ).first()
        return found is not None

    def list_active_workspace_ids(
        self, *, tenant_id: uuid.UUID
    ) -> list[uuid.UUID]:
        return list(
            self._session.exec(
                select(Workspace.id).where(
                    Workspace.tenant_id == tenant_id,
                    Workspace.status == "active",
                )
            ).all()
        )
