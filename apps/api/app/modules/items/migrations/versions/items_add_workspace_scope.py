"""Upgrade items.item to Workspace dual-scope with composite FK and dual-scope RLS.

Revision ID: items_add_workspace_scope
Revises: items_enable_tenant_rls
Create Date: 2026-12-04
"""

import sqlalchemy as sa
from alembic import op

revision = "items_add_workspace_scope"
down_revision = "items_enable_tenant_rls"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE items.item NO FORCE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE items.item DISABLE ROW LEVEL SECURITY")

    op.add_column(
        "item",
        sa.Column("workspace_id", sa.Uuid(), nullable=True),
        schema="items",
    )

    op.execute(
        """
        INSERT INTO public.workspace (
            id, tenant_id, slug, name, status, is_default, settings_json, created_at, updated_at
        )
        SELECT
            gen_random_uuid(),
            missing.tenant_id,
            'default',
            '默认空间',
            'active',
            true,
            '{}'::json,
            NOW(),
            NOW()
        FROM (
            SELECT DISTINCT i.tenant_id
            FROM items.item i
            WHERE NOT EXISTS (
                SELECT 1
                FROM public.workspace w
                WHERE w.tenant_id = i.tenant_id
            )
        ) AS missing
        """
    )

    op.execute(
        """
        UPDATE items.item AS i
        SET workspace_id = (
            SELECT w.id
            FROM public.workspace AS w
            WHERE w.tenant_id = i.tenant_id
            ORDER BY w.is_default DESC, w.created_at ASC NULLS LAST, w.id ASC
            LIMIT 1
        )
        WHERE i.workspace_id IS NULL
        """
    )

    op.alter_column("item", "workspace_id", nullable=False, schema="items")
    op.create_index(
        "ix_items_item_workspace_id",
        "item",
        ["workspace_id"],
        schema="items",
    )
    op.create_index(
        "ix_items_item_tenant_workspace",
        "item",
        ["tenant_id", "workspace_id"],
        schema="items",
    )
    op.create_foreign_key(
        "fk_items_item_workspace_tenant",
        "item",
        "workspace",
        ["workspace_id", "tenant_id"],
        ["id", "tenant_id"],
        source_schema="items",
        referent_schema="public",
        ondelete="CASCADE",
    )

    op.execute("ALTER TABLE items.item ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE items.item FORCE ROW LEVEL SECURITY")
    op.execute("DROP POLICY IF EXISTS items_item_tenant_isolation ON items.item")
    op.execute("DROP POLICY IF EXISTS items_item_workspace_isolation ON items.item")
    op.execute(
        """
        CREATE POLICY items_item_workspace_isolation ON items.item
        USING (
            tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
            AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid
        )
        WITH CHECK (
            tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
            AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid
        )
        """
    )


def downgrade() -> None:
    op.execute("DROP POLICY IF EXISTS items_item_workspace_isolation ON items.item")
    op.execute("ALTER TABLE items.item NO FORCE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE items.item DISABLE ROW LEVEL SECURITY")

    op.drop_constraint(
        "fk_items_item_workspace_tenant",
        "item",
        schema="items",
        type_="foreignkey",
    )
    op.drop_index("ix_items_item_tenant_workspace", table_name="item", schema="items")
    op.drop_index("ix_items_item_workspace_id", table_name="item", schema="items")
    op.drop_column("item", "workspace_id", schema="items")

    op.execute("ALTER TABLE items.item ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE items.item FORCE ROW LEVEL SECURITY")
    op.execute(
        """
        CREATE POLICY items_item_tenant_isolation ON items.item
        USING (
            tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
        )
        WITH CHECK (
            tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
        )
        """
    )
