import uuid

import pytest
from sqlalchemy import delete, text
from sqlmodel import Session, select

from app.core.database import engine
from app.models import Tenant
from app.modules.items.infrastructure.models import Item
from app.modules.items.infrastructure.repository import ItemsRepository
from app.modules.items.infrastructure.tenant_uow import (
    ItemsTenantUnitOfWork,
    TenantScopeError,
)
from app.platform.core.workspace_models import Workspace
from app.platform.tenant_uow import PlatformTenantUnitOfWork
from app.platform.workspace_uow import WorkspaceUnitOfWork


def test_items_tenant_uow_enforces_read_write_and_bulk_boundaries(db: Session) -> None:
    default_tenant = db.exec(select(Tenant).where(Tenant.code == "default")).one()
    with PlatformTenantUnitOfWork(db, default_tenant.id, privileged=True):
        default_workspace = db.exec(
            select(Workspace).where(
                Workspace.tenant_id == default_tenant.id,
                Workspace.is_default,
            )
        ).one()
        second_workspace = Workspace(
            tenant_id=default_tenant.id,
            slug=f"uow-ws-{uuid.uuid4().hex[:8]}",
            name="Second workspace",
        )
        db.add(second_workspace)
        db.commit()
        db.refresh(second_workspace)
        default_workspace_id = default_workspace.id
        second_workspace_id = second_workspace.id

    other_tenant = Tenant(code=f"uow-{uuid.uuid4().hex[:12]}", name="UoW tenant")
    db.add(other_tenant)
    db.flush()
    other_tenant_id = other_tenant.id

    with PlatformTenantUnitOfWork(db, other_tenant_id, privileged=True):
        other_workspace = Workspace(
            tenant_id=other_tenant_id,
            slug="default",
            name="Other workspace",
            is_default=True,
        )
        db.add(other_workspace)
        db.commit()
        db.refresh(other_workspace)
        other_workspace_id = other_workspace.id

    with WorkspaceUnitOfWork(db, other_tenant_id, other_workspace_id, privileged=True):
        other_item = Item(
            title="other tenant item",
            owner_id=uuid.uuid4(),
            tenant_id=other_tenant_id,
            workspace_id=other_workspace_id,
        )
        db.add(other_item)
        db.commit()
        other_item_id = other_item.id

    with WorkspaceUnitOfWork(
        db, default_tenant.id, second_workspace_id, privileged=True
    ):
        same_tenant_other_ws_item = Item(
            title="same tenant other workspace item",
            owner_id=uuid.uuid4(),
            tenant_id=default_tenant.id,
            workspace_id=second_workspace_id,
        )
        db.add(same_tenant_other_ws_item)
        db.commit()
        same_tenant_other_ws_item_id = same_tenant_other_ws_item.id

    try:
        with Session(engine) as session:
            with ItemsTenantUnitOfWork(
                session, default_tenant.id, default_workspace_id
            ) as uow:
                repository = ItemsRepository(uow)
                assert repository.get(other_item_id) is None
                assert repository.get(same_tenant_other_ws_item_id) is None
                assert session.exec(
                    text("SELECT current_setting('app.tenant_id', true)")
                ).one()[0] == str(default_tenant.id)
                assert session.exec(
                    text("SELECT current_setting('app.workspace_id', true)")
                ).one()[0] == str(default_workspace_id)

                repository.add(
                    Item(
                        title="wrong tenant item",
                        owner_id=uuid.uuid4(),
                        tenant_id=other_tenant_id,
                        workspace_id=default_workspace_id,
                    )
                )
                with pytest.raises(TenantScopeError, match="tenant_id does not match"):
                    session.flush()
                session.rollback()

                repository.add(
                    Item(
                        title="wrong workspace item",
                        owner_id=uuid.uuid4(),
                        tenant_id=default_tenant.id,
                        workspace_id=second_workspace_id,
                    )
                )
                with pytest.raises(
                    TenantScopeError, match="workspace_id does not match"
                ):
                    session.flush()
                session.rollback()

            with ItemsTenantUnitOfWork(
                session, default_tenant.id, default_workspace_id
            ):
                with pytest.raises(TenantScopeError, match="bulk DML"):
                    session.exec(delete(Item).where(Item.id == other_item_id))
    finally:
        with PlatformTenantUnitOfWork(db, default_tenant.id, privileged=True):
            ws = db.get(Workspace, second_workspace_id)
            if ws is not None:
                db.delete(ws)
                db.commit()
        with PlatformTenantUnitOfWork(db, other_tenant_id, privileged=True):
            ws = db.get(Workspace, other_workspace_id)
            if ws is not None:
                db.delete(ws)
                db.commit()
        tenant_row = db.get(Tenant, other_tenant_id)
        if tenant_row is not None:
            db.delete(tenant_row)
            db.commit()
