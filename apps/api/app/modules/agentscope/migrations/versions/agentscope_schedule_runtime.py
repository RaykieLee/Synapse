"""Store schedules and their dispatch identifiers in the AgentScope schema."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "agentscope_schedule_runtime"
down_revision = "agentscope_workspace_resources"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "schedule",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("specification", JSONB(), nullable=False),
        sa.Column("last_run_id", sa.Uuid()),
        sa.Column("last_error", sa.String(48)),
        sa.ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["public.workspace.id", "public.workspace.tenant_id"],
            name="fk_agent_schedule_workspace",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint(
            "id", "tenant_id", "workspace_id", name="uq_agent_schedule_scope"
        ),
        schema="agentscope",
    )
    op.create_index(
        "ix_agent_schedule_owner",
        "schedule",
        ["tenant_id", "workspace_id", "owner_id", "id"],
        schema="agentscope",
    )
    op.execute("ALTER TABLE agentscope.schedule ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE agentscope.schedule FORCE ROW LEVEL SECURITY")
    op.execute("""
        CREATE POLICY workspace_isolation ON agentscope.schedule
        USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
        WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
    """)
    op.create_table(
        "schedule_dispatch",
        sa.Column("schedule_id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("due_at", sa.DateTime(timezone=True)),
        sa.ForeignKeyConstraint(
            ["schedule_id", "tenant_id", "workspace_id"],
            [
                "agentscope.schedule.id",
                "agentscope.schedule.tenant_id",
                "agentscope.schedule.workspace_id",
            ],
            name="fk_agent_schedule_dispatch",
            ondelete="CASCADE",
        ),
        schema="agentscope",
    )
    op.create_index(
        "ix_agent_schedule_due",
        "schedule_dispatch",
        ["tenant_id", "due_at", "schedule_id"],
        schema="agentscope",
    )


def downgrade() -> None:
    op.drop_table("schedule_dispatch", schema="agentscope")
    op.drop_table("schedule", schema="agentscope")
