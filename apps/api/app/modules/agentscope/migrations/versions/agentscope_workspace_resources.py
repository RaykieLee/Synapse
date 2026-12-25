"""Add scoped knowledge, skill and integration resources."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "agentscope_workspace_resources"
down_revision = "agentscope_credentials"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "resource",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("parent_id", sa.Uuid()),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("title", sa.String(80), nullable=False),
        sa.Column("note", sa.Text(), nullable=False),
        sa.Column("data", JSONB(), nullable=False),
        sa.Column("encrypted_endpoint", sa.Text()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["public.workspace.id", "public.workspace.tenant_id"],
            name="fk_agent_resource_workspace",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint(
            "id", "tenant_id", "workspace_id", name="uq_agent_resource_scope"
        ),
        sa.ForeignKeyConstraint(
            ["parent_id", "tenant_id", "workspace_id"],
            [
                "agentscope.resource.id",
                "agentscope.resource.tenant_id",
                "agentscope.resource.workspace_id",
            ],
            name="fk_agent_resource_parent",
            ondelete="CASCADE",
        ),
        schema="agentscope",
    )
    op.create_index(
        "ix_agent_resource_scope",
        "resource",
        ["tenant_id", "workspace_id", "kind", "parent_id", "updated_at"],
        schema="agentscope",
    )
    op.execute("ALTER TABLE agentscope.resource ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE agentscope.resource FORCE ROW LEVEL SECURITY")
    op.execute("""
        CREATE POLICY workspace_isolation ON agentscope.resource
        USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
        WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
    """)
    op.add_column("run", sa.Column("resource_context", JSONB()), schema="agentscope")


def downgrade() -> None:
    op.drop_column("run", "resource_context", schema="agentscope")
    op.drop_table("resource", schema="agentscope")
