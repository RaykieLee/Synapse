import uuid

from sqlmodel import Session, select

from app.core.tenancy import get_active_tenant_membership
from app.modules.items.infrastructure.models import Item
from app.modules.items.public_api.dto import ItemCreate
from app.platform.core.workspace_models import Workspace
from app.platform.tenant_uow import PlatformTenantUnitOfWork
from app.platform.workspace_uow import WorkspaceUnitOfWork
from tests.utils.user import create_random_user
from tests.utils.utils import random_lower_string


def get_default_workspace_id(db: Session, tenant_id: uuid.UUID) -> uuid.UUID:
    with PlatformTenantUnitOfWork(db, tenant_id, privileged=True):
        workspace = db.exec(
            select(Workspace).where(
                Workspace.tenant_id == tenant_id,
                Workspace.is_default,
            )
        ).first()
        assert workspace is not None
        return workspace.id


def create_random_item(
    db: Session,
    *,
    workspace_id: uuid.UUID | None = None,
) -> Item:
    user = create_random_user(db)
    owner_id = user.id
    assert owner_id is not None
    title = random_lower_string()
    description = random_lower_string()
    item_in = ItemCreate(title=title, description=description)
    membership = get_active_tenant_membership(session=db, user_id=owner_id)
    assert membership is not None
    _, tenant = membership
    resolved_workspace_id = workspace_id or get_default_workspace_id(db, tenant.id)
    with WorkspaceUnitOfWork(
        db, tenant.id, resolved_workspace_id, privileged=True
    ):
        item = Item.model_validate(
            item_in,
            update={
                "owner_id": owner_id,
                "tenant_id": tenant.id,
                "workspace_id": resolved_workspace_id,
            },
        )
        db.add(item)
        db.commit()
        db.refresh(item)
        return item
