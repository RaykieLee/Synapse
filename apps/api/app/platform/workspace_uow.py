"""Dual-scope (Tenant + Workspace) database boundary for workspace-scoped data."""

import uuid
from collections.abc import Generator
from dataclasses import dataclass
from typing import Any

from sqlalchemy import event, inspect, text
from sqlalchemy.orm import with_loader_criteria
from sqlmodel import Session


class WorkspaceScopeError(RuntimeError):
    """Raised when workspace-scoped data escapes its tenant or workspace boundary."""


WORKSPACE_SCOPED_MODELS: set[type[Any]] = set()


def register_workspace_scoped_model(model: type[Any]) -> None:
    """Register an ORM model whose queries and writes require dual-scope isolation."""
    WORKSPACE_SCOPED_MODELS.add(model)


def _set_transaction_workspace(
    session: Session, tenant_id: uuid.UUID, workspace_id: uuid.UUID
) -> None:
    connection = session.connection()
    connection.execute(
        text("SELECT set_config('app.tenant_id', :tenant_id, true)"),
        {"tenant_id": str(tenant_id)},
    )
    connection.execute(
        text("SELECT set_config('app.workspace_id', :workspace_id, true)"),
        {"workspace_id": str(workspace_id)},
    )


def _clear_transaction_workspace(session: Session) -> None:
    session.connection().execute(
        text("SELECT set_config('app.workspace_id', '', true)")
    )


def _clear_transaction_tenant(session: Session) -> None:
    session.connection().execute(
        text("SELECT set_config('app.tenant_id', '', true)")
    )


@dataclass
class WorkspaceUnitOfWork:
    session: Session
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    privileged: bool = False
    forbid_bulk_dml: bool = False

    def __enter__(self) -> WorkspaceUnitOfWork:
        self._previous_tenant_id = self.session.info.get("platform_tenant_id")
        self._previous_workspace_id = self.session.info.get("workspace_id")
        self._previous_forbid_bulk_dml = self.session.info.get(
            "workspace_forbid_bulk_dml"
        )
        if (
            self._previous_tenant_id is not None
            and self._previous_tenant_id != self.tenant_id
            and not self.privileged
        ):
            raise WorkspaceScopeError("A session cannot serve multiple tenants")
        if (
            self._previous_workspace_id is not None
            and self._previous_workspace_id != self.workspace_id
            and not self.privileged
        ):
            raise WorkspaceScopeError("A session cannot serve multiple workspaces")
        self.session.info["platform_tenant_id"] = self.tenant_id
        self.session.info["workspace_id"] = self.workspace_id
        self.session.info["workspace_forbid_bulk_dml"] = self.forbid_bulk_dml
        _set_transaction_workspace(self.session, self.tenant_id, self.workspace_id)
        return self

    def __exit__(self, exc_type: Any, exc_value: Any, traceback: Any) -> None:
        if not self.session.is_active:
            self.session.rollback()
        if self._previous_forbid_bulk_dml is None:
            self.session.info.pop("workspace_forbid_bulk_dml", None)
        else:
            self.session.info["workspace_forbid_bulk_dml"] = (
                self._previous_forbid_bulk_dml
            )

        if self._previous_workspace_id is None:
            self.session.info.pop("workspace_id", None)
            _clear_transaction_workspace(self.session)
        else:
            self.session.info["workspace_id"] = self._previous_workspace_id
            self.session.connection().execute(
                text("SELECT set_config('app.workspace_id', :workspace_id, true)"),
                {"workspace_id": str(self._previous_workspace_id)},
            )

        if self._previous_tenant_id is None:
            self.session.info.pop("platform_tenant_id", None)
            _clear_transaction_tenant(self.session)
        else:
            self.session.info["platform_tenant_id"] = self._previous_tenant_id
            self.session.connection().execute(
                text("SELECT set_config('app.tenant_id', :tenant_id, true)"),
                {"tenant_id": str(self._previous_tenant_id)},
            )


def get_workspace_uow(
    session: Session, tenant_id: uuid.UUID, workspace_id: uuid.UUID
) -> Generator[WorkspaceUnitOfWork]:
    with WorkspaceUnitOfWork(
        session=session,
        tenant_id=tenant_id,
        workspace_id=workspace_id,
    ) as uow:
        yield uow


@event.listens_for(Session, "after_begin")
def set_transaction_workspace(
    session: Session, transaction: Any, connection: Any
) -> None:
    workspace_id = session.info.get("workspace_id")
    if workspace_id is None or transaction.nested:
        return
    tenant_id = session.info.get("platform_tenant_id")
    if tenant_id is not None:
        connection.execute(
            text("SELECT set_config('app.tenant_id', :tenant_id, true)"),
            {"tenant_id": str(tenant_id)},
        )
    connection.execute(
        text("SELECT set_config('app.workspace_id', :workspace_id, true)"),
        {"workspace_id": str(workspace_id)},
    )


@event.listens_for(Session, "do_orm_execute")
def enforce_workspace_query_scope(execute_state: Any) -> None:
    workspace_id = execute_state.session.info.get("workspace_id")
    tenant_id = execute_state.session.info.get("platform_tenant_id")
    if workspace_id is None or tenant_id is None or not WORKSPACE_SCOPED_MODELS:
        return
    if execute_state.session.info.get("workspace_forbid_bulk_dml") and (
        execute_state.is_update or execute_state.is_delete
    ):
        raise WorkspaceScopeError("Workspace UnitOfWork forbids ORM bulk DML")
    if (
        execute_state.is_select
        or execute_state.is_update
        or execute_state.is_delete
    ):
        for model in tuple(WORKSPACE_SCOPED_MODELS):
            execute_state.statement = execute_state.statement.options(
                with_loader_criteria(
                    model,
                    lambda entity: (entity.tenant_id == tenant_id)
                    & (entity.workspace_id == workspace_id),
                    include_aliases=True,
                )
            )


@event.listens_for(Session, "before_flush")
def enforce_workspace_write_scope(
    session: Session, _flush_context: Any, _instances: Any
) -> None:
    workspace_id = session.info.get("workspace_id")
    tenant_id = session.info.get("platform_tenant_id")
    if workspace_id is None or tenant_id is None or not WORKSPACE_SCOPED_MODELS:
        return
    scoped_tuple = tuple(WORKSPACE_SCOPED_MODELS)
    for entity in (*session.new, *session.dirty):
        if not isinstance(entity, scoped_tuple):
            continue
        if entity.tenant_id != tenant_id:
            raise WorkspaceScopeError(
                f"{type(entity).__name__} tenant_id does not match the active tenant"
            )
        if entity.workspace_id != workspace_id:
            raise WorkspaceScopeError(
                f"{type(entity).__name__} workspace_id does not match the active workspace"
            )
        if entity in session.dirty:
            entity_state = inspect(entity)
            if entity_state.attrs.tenant_id.history.has_changes():
                raise WorkspaceScopeError(
                    f"{type(entity).__name__} tenant_id is immutable"
                )
            if entity_state.attrs.workspace_id.history.has_changes():
                raise WorkspaceScopeError(
                    f"{type(entity).__name__} workspace_id is immutable"
                )
