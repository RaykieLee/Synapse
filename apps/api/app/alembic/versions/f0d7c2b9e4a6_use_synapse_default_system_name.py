"""Replace the old seeded product name without overwriting tenant custom names.

Revision ID: f0d7c2b9e4a6
Revises: e9a3c7d5b2f0
"""

import sqlalchemy as sa
from alembic import op

revision = "f0d7c2b9e4a6"
down_revision = "e9a3c7d5b2f0"
branch_labels = None
depends_on = None


def upgrade() -> None:
    connection = op.get_bind()
    tenant = sa.table("tenant", sa.column("id", sa.Uuid()))
    setting = sa.table(
        "systemsetting",
        sa.column("tenant_id", sa.Uuid()),
        sa.column("key", sa.String()),
        sa.column("value", sa.String()),
        sa.column("group", sa.String()),
        sa.column("is_system", sa.Boolean()),
        sa.column("updated_at", sa.DateTime(timezone=True)),
    )
    postgres = connection.dialect.name == "postgresql"
    previous_tenant = (
        connection.scalar(sa.text("SELECT current_setting('app.tenant_id', true)"))
        if postgres
        else None
    )
    bind_scope = sa.text("SELECT set_config('app.tenant_id', :tenant_id, true)")

    # Keep forced RLS enabled and update each tenant through its own scope.
    for tenant_id in connection.scalars(sa.select(tenant.c.id)).all():
        if postgres:
            connection.execute(bind_scope, {"tenant_id": str(tenant_id)})
        connection.execute(
            sa.update(setting)
            .where(
                setting.c.tenant_id == tenant_id,
                setting.c.key == "system.name",
                setting.c.value == "Fast Vben Admin",
                setting.c.group == "system",
                setting.c.is_system.is_(True),
            )
            .values(value="Synapse", updated_at=sa.func.now())
        )

    if postgres:
        connection.execute(bind_scope, {"tenant_id": previous_tenant or ""})
    # On failure Alembic rolls back the transaction, including the LOCAL scope.


def downgrade() -> None:
    # Both versions accept arbitrary system.name values. Keep the new name:
    # reverting every "Synapse" value could overwrite a tenant's own selection.
    pass
