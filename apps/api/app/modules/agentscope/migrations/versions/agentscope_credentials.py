"""Add personal gateway credentials to the workspace AgentScope module."""

import sqlalchemy as sa
from alembic import op

revision = "agentscope_credentials"
down_revision = "agentscope_chat_sessions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "credential",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("title", sa.String(80), nullable=False),
        sa.Column("gateway_key_encrypted", sa.String(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["public.workspace.id", "public.workspace.tenant_id"],
            name="fk_agent_credential_workspace",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "owner_id",
            "title",
            name="uq_agent_credential_title",
        ),
        schema="agentscope",
    )
    op.execute("ALTER TABLE agentscope.credential ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE agentscope.credential FORCE ROW LEVEL SECURITY")
    op.execute("""
        CREATE POLICY workspace_isolation ON agentscope.credential
        USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
        WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
    """)


def downgrade() -> None:
    op.drop_table("credential", schema="agentscope")
