"""Add private workspace conversations and stored chat context."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "agentscope_chat_sessions"
down_revision = "agentscope_workspace_runtime"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "conversation",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("definition_id", sa.Uuid(), nullable=False),
        sa.Column("title", sa.String(80), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["public.workspace.id", "public.workspace.tenant_id"],
            name="fk_agent_conversation_workspace",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint(
            "id",
            "tenant_id",
            "workspace_id",
            "owner_id",
            name="uq_agent_conversation_scope",
        ),
        schema="agentscope",
    )
    op.create_index(
        "ix_agent_conversation_owner",
        "conversation",
        ["tenant_id", "workspace_id", "owner_id", "updated_at", "id"],
        schema="agentscope",
    )
    op.add_column("run", sa.Column("conversation_id", sa.Uuid()), schema="agentscope")
    op.add_column("run", sa.Column("history", JSONB()), schema="agentscope")
    op.create_index(
        "ix_agent_run_conversation",
        "run",
        ["conversation_id", "created_at", "id"],
        schema="agentscope",
    )
    op.create_foreign_key(
        "fk_agent_run_conversation",
        "run",
        "conversation",
        ["conversation_id", "tenant_id", "workspace_id", "owner_id"],
        ["id", "tenant_id", "workspace_id", "owner_id"],
        source_schema="agentscope",
        referent_schema="agentscope",
        ondelete="CASCADE",
    )
    op.execute("ALTER TABLE agentscope.conversation ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE agentscope.conversation FORCE ROW LEVEL SECURITY")
    op.execute("""
        CREATE POLICY workspace_isolation ON agentscope.conversation
        USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
        WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
    """)


def downgrade() -> None:
    op.drop_constraint("fk_agent_run_conversation", "run", schema="agentscope")
    op.drop_index("ix_agent_run_conversation", "run", schema="agentscope")
    op.drop_column("run", "history", schema="agentscope")
    op.drop_column("run", "conversation_id", schema="agentscope")
    op.drop_table("conversation", schema="agentscope")
