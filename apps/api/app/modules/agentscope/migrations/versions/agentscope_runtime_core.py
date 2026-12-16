"""Add dual-RLS runtime_resource and runtime_credential tables for AgentScope v2."""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "agentscope_runtime_core"
down_revision = "agentscope_schedule_runtime"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Create runtime_resource and runtime_credential tables with dual-layer RLS."""
    op.create_table(
        "runtime_resource",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("owner_user_id", sa.Uuid(), nullable=False),
        sa.Column(
            "owner_display_name",
            sa.String(120),
            nullable=False,
            server_default="",
        ),
        sa.Column("resource_type", sa.String(32), nullable=False),
        sa.Column("resource_scope", sa.String(16), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column(
            "runtime_provider",
            sa.String(32),
            nullable=False,
            server_default="agentscope",
        ),
        sa.Column("runtime_owner_id", sa.String(64), nullable=False),
        sa.Column("runtime_resource_id", sa.String(128), nullable=False),
        sa.Column("status", sa.String(32), nullable=False, server_default="active"),
        sa.Column(
            "config_json",
            JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["public.workspace.id", "public.workspace.tenant_id"],
            name="fk_runtime_resource_workspace",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "resource_type",
            "runtime_resource_id",
            name="uq_runtime_resource_external",
        ),
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_resource_tenant_id",
        "runtime_resource",
        ["tenant_id"],
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_resource_workspace_id",
        "runtime_resource",
        ["workspace_id"],
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_resource_owner_user_id",
        "runtime_resource",
        ["owner_user_id"],
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_resource_scope",
        "runtime_resource",
        [
            "tenant_id",
            "workspace_id",
            "resource_type",
            "resource_scope",
            "owner_user_id",
            "updated_at",
        ],
        schema="agentscope",
    )
    op.execute(
        "ALTER TABLE agentscope.runtime_resource ENABLE ROW LEVEL SECURITY"
    )
    op.execute(
        "ALTER TABLE agentscope.runtime_resource FORCE ROW LEVEL SECURITY"
    )
    op.execute("""
        CREATE POLICY workspace_isolation ON agentscope.runtime_resource
        USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
        WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
    """)

    op.create_table(
        "runtime_credential",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("owner_user_id", sa.Uuid(), nullable=False),
        sa.Column(
            "owner_display_name",
            sa.String(120),
            nullable=False,
            server_default="",
        ),
        sa.Column("scope", sa.String(16), nullable=False),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("key_prefix_masked", sa.String(64), nullable=False),
        sa.Column("encrypted_gateway_key", sa.Text(), nullable=False),
        sa.Column("runtime_owner_id", sa.String(64), nullable=False),
        sa.Column("runtime_credential_id", sa.String(128), nullable=False),
        sa.Column("status", sa.String(32), nullable=False, server_default="active"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["public.workspace.id", "public.workspace.tenant_id"],
            name="fk_runtime_credential_workspace",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "scope",
            "runtime_owner_id",
            "name",
            name="uq_runtime_credential_scope_name",
        ),
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_credential_tenant_id",
        "runtime_credential",
        ["tenant_id"],
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_credential_workspace_id",
        "runtime_credential",
        ["workspace_id"],
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_credential_owner_user_id",
        "runtime_credential",
        ["owner_user_id"],
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_credential_scope",
        "runtime_credential",
        ["tenant_id", "workspace_id", "scope", "owner_user_id", "updated_at"],
        schema="agentscope",
    )
    op.execute(
        "ALTER TABLE agentscope.runtime_credential ENABLE ROW LEVEL SECURITY"
    )
    op.execute(
        "ALTER TABLE agentscope.runtime_credential FORCE ROW LEVEL SECURITY"
    )
    op.execute("""
        CREATE POLICY workspace_isolation ON agentscope.runtime_credential
        USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
        WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
    """)


def downgrade() -> None:
    """Drop runtime_credential and runtime_resource tables."""
    op.drop_table("runtime_credential", schema="agentscope")
    op.drop_table("runtime_resource", schema="agentscope")
