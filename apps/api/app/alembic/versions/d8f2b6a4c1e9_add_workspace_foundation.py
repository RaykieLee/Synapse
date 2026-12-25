"""Add Workspace aggregate root, WorkspaceMembership, RLS, and template workspace seed flag.

Revision ID: d8f2b6a4c1e9
Revises: c7e1a5f9b3d6
Create Date: 2026-12-04
"""

import sqlalchemy as sa
from alembic import op

revision = "d8f2b6a4c1e9"
down_revision = "c7e1a5f9b3d6"
branch_labels = None
depends_on = None

WORKSPACE_TENANT_TABLES = ("workspace", "workspacemembership")


def upgrade() -> None:
    op.add_column(
        "tenantinitializationtemplate",
        sa.Column(
            "seed_default_workspace",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("true"),
        ),
    )

    op.create_table(
        "workspace",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("slug", sa.String(length=100), nullable=False),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("icon", sa.String(length=100), nullable=True),
        sa.Column("description", sa.String(length=500), nullable=True),
        sa.Column(
            "status",
            sa.String(length=32),
            nullable=False,
            server_default=sa.text("'active'"),
        ),
        sa.Column(
            "is_default",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
        sa.Column(
            "settings_json",
            sa.JSON(),
            nullable=False,
            server_default=sa.text("'{}'::json"),
        ),
        sa.Column("created_by", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenant.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["created_by"], ["user.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("tenant_id", "slug", name="uq_workspace_tenant_slug"),
        sa.UniqueConstraint("id", "tenant_id", name="uq_workspace_id_tenant_id"),
    )
    op.create_index("ix_workspace_tenant_id", "workspace", ["tenant_id"])
    op.create_index("ix_workspace_status", "workspace", ["status"])

    op.create_table(
        "workspacemembership",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column(
            "role",
            sa.String(length=32),
            nullable=False,
            server_default=sa.text("'member'"),
        ),
        sa.Column(
            "status",
            sa.String(length=32),
            nullable=False,
            server_default=sa.text("'active'"),
        ),
        sa.Column("joined_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["user_id"], ["user.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            name="fk_workspacemembership_workspace_tenant",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "workspace_id",
            "user_id",
            name="uq_workspacemembership_workspace_user",
        ),
    )
    op.create_index(
        "ix_workspacemembership_tenant_id", "workspacemembership", ["tenant_id"]
    )
    op.create_index(
        "ix_workspacemembership_workspace_id", "workspacemembership", ["workspace_id"]
    )
    op.create_index(
        "ix_workspacemembership_user_id", "workspacemembership", ["user_id"]
    )
    op.create_index(
        "ix_workspacemembership_status", "workspacemembership", ["status"]
    )

    op.execute(
        """
        INSERT INTO "workspace" (
            id, tenant_id, slug, name, status, is_default, settings_json, created_at, updated_at
        )
        SELECT
            gen_random_uuid(),
            t.id,
            'default',
            '默认空间',
            'active',
            true,
            '{}'::json,
            NOW(),
            NOW()
        FROM "tenant" t
        WHERE NOT EXISTS (
            SELECT 1
            FROM "workspace" w
            WHERE w.tenant_id = t.id AND w.is_default = true
        )
        """
    )

    for table in WORKSPACE_TENANT_TABLES:
        policy = f"{table}_tenant_isolation"
        op.execute(f'ALTER TABLE "{table}" ENABLE ROW LEVEL SECURITY')
        op.execute(f'ALTER TABLE "{table}" FORCE ROW LEVEL SECURITY')
        op.execute(f'DROP POLICY IF EXISTS "{policy}" ON "{table}"')
        op.execute(
            f'''CREATE POLICY "{policy}" ON "{table}"
            USING (
                tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
            )
            WITH CHECK (
                tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
            )'''
        )


def downgrade() -> None:
    for table in reversed(WORKSPACE_TENANT_TABLES):
        policy = f"{table}_tenant_isolation"
        op.execute(f'DROP POLICY IF EXISTS "{policy}" ON "{table}"')
        op.execute(f'ALTER TABLE "{table}" NO FORCE ROW LEVEL SECURITY')
        op.execute(f'ALTER TABLE "{table}" DISABLE ROW LEVEL SECURITY')

    op.drop_index("ix_workspacemembership_status", table_name="workspacemembership")
    op.drop_index("ix_workspacemembership_user_id", table_name="workspacemembership")
    op.drop_index(
        "ix_workspacemembership_workspace_id", table_name="workspacemembership"
    )
    op.drop_index(
        "ix_workspacemembership_tenant_id", table_name="workspacemembership"
    )
    op.drop_table("workspacemembership")

    op.drop_index("ix_workspace_status", table_name="workspace")
    op.drop_index("ix_workspace_tenant_id", table_name="workspace")
    op.drop_table("workspace")

    op.drop_column("tenantinitializationtemplate", "seed_default_workspace")
