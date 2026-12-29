"""Isolate shared Bots, handoffs, wait events and lease recovery."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "agentscope_bot_v2"
down_revision = "agentscope_bot_v1"
branch_labels = None
depends_on = None


def _enable_rls(table: str) -> None:
    op.execute(f"ALTER TABLE agentscope.{table} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE agentscope.{table} FORCE ROW LEVEL SECURITY")
    op.execute(
        f"""
        CREATE POLICY workspace_isolation ON agentscope.{table}
        USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
        WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
        """
    )


def _scope_columns() -> list[sa.Column]:
    return [
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("owner_user_id", sa.Uuid(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    ]


def _workspace_fk(table: str) -> sa.ForeignKeyConstraint:
    return sa.ForeignKeyConstraint(
        ["workspace_id", "tenant_id"],
        ["public.workspace.id", "public.workspace.tenant_id"],
        name=f"fk_{table}_workspace",
        ondelete="CASCADE",
    )


def upgrade() -> None:
    op.add_column(
        "runtime_bot_conversation",
        sa.Column("external_sender_id", sa.String(200), nullable=True),
        schema="agentscope",
    )
    op.add_column(
        "runtime_bot_conversation",
        sa.Column("external_thread_id", sa.String(200), nullable=True),
        schema="agentscope",
    )
    op.add_column(
        "runtime_bot_run",
        sa.Column("schedule_id", sa.Uuid(), nullable=True),
        schema="agentscope",
    )
    op.add_column(
        "runtime_bot_run",
        sa.Column("lease_expires_at", sa.DateTime(timezone=True), nullable=True),
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_bot_run_lease",
        "runtime_bot_run",
        ["tenant_id", "workspace_id", "status", "lease_expires_at"],
        schema="agentscope",
    )
    op.add_column(
        "runtime_bot_question",
        sa.Column("external_json", JSONB(), nullable=False, server_default="{}"),
        schema="agentscope",
    )
    op.add_column(
        "runtime_bot_schedule",
        sa.Column(
            "trigger_kind",
            sa.String(24),
            nullable=False,
            server_default="schedule",
        ),
        schema="agentscope",
    )
    op.add_column(
        "runtime_bot_schedule",
        sa.Column("event_source", sa.String(64), nullable=True),
        schema="agentscope",
    )
    op.add_column(
        "runtime_bot_schedule",
        sa.Column("event_type", sa.String(128), nullable=True),
        schema="agentscope",
    )
    op.add_column(
        "runtime_bot_schedule",
        sa.Column("event_subject", sa.String(200), nullable=True),
        schema="agentscope",
    )
    op.add_column(
        "runtime_bot_schedule",
        sa.Column("deadline_at", sa.DateTime(timezone=True), nullable=True),
        schema="agentscope",
    )
    op.add_column(
        "runtime_bot_schedule",
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
        schema="agentscope",
    )
    op.add_column(
        "runtime_bot_schedule",
        sa.Column("consumed_event_key", sa.String(200), nullable=True),
        schema="agentscope",
    )
    op.add_column(
        "runtime_bot_schedule",
        sa.Column("last_event_key", sa.String(200), nullable=True),
        schema="agentscope",
    )
    op.create_unique_constraint(
        "uq_runtime_bot_schedule_scope",
        "runtime_bot_schedule",
        ["id", "tenant_id", "workspace_id"],
        schema="agentscope",
    )

    op.create_table(
        "runtime_bot_share",
        *_scope_columns(),
        sa.Column("bot_id", sa.Uuid(), nullable=False),
        sa.Column("shared_user_id", sa.Uuid(), nullable=False),
        sa.Column("role", sa.String(24), nullable=False, server_default="use"),
        sa.Column("status", sa.String(24), nullable=False, server_default="active"),
        _workspace_fk("runtime_bot_share"),
        sa.ForeignKeyConstraint(
            ["bot_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_bot.id",
                "agentscope.runtime_bot.tenant_id",
                "agentscope.runtime_bot.workspace_id",
            ],
            name="fk_runtime_bot_share_bot",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "bot_id",
            "shared_user_id",
            name="uq_runtime_bot_share_member",
        ),
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_bot_share_member",
        "runtime_bot_share",
        ["tenant_id", "workspace_id", "shared_user_id", "status"],
        schema="agentscope",
    )

    op.create_table(
        "runtime_bot_handoff",
        *_scope_columns(),
        sa.Column("from_bot_id", sa.Uuid(), nullable=False),
        sa.Column("to_bot_id", sa.Uuid(), nullable=False),
        sa.Column("source_item_id", sa.Uuid(), nullable=False),
        sa.Column("target_item_id", sa.Uuid(), nullable=False),
        sa.Column("source_run_id", sa.Uuid(), nullable=True),
        sa.Column("note", sa.Text(), nullable=False, server_default=""),
        sa.Column("status", sa.String(24), nullable=False, server_default="accepted"),
        sa.Column("idempotency_key", sa.String(200), nullable=True),
        _workspace_fk("runtime_bot_handoff"),
        sa.UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "owner_user_id",
            "idempotency_key",
            name="uq_runtime_bot_handoff_idempotency",
        ),
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_bot_handoff_source",
        "runtime_bot_handoff",
        ["tenant_id", "workspace_id", "source_item_id", "created_at"],
        schema="agentscope",
    )

    op.create_table(
        "runtime_bot_schedule_event",
        *_scope_columns(),
        sa.Column("bot_id", sa.Uuid(), nullable=False),
        sa.Column("schedule_id", sa.Uuid(), nullable=False),
        sa.Column("event_source", sa.String(64), nullable=False),
        sa.Column("event_type", sa.String(128), nullable=False),
        sa.Column("event_key", sa.String(200), nullable=False),
        sa.Column("subject", sa.String(200), nullable=True),
        sa.Column("status", sa.String(24), nullable=False),
        sa.Column("run_id", sa.Uuid(), nullable=True),
        _workspace_fk("runtime_bot_schedule_event"),
        sa.ForeignKeyConstraint(
            ["schedule_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_bot_schedule.id",
                "agentscope.runtime_bot_schedule.tenant_id",
                "agentscope.runtime_bot_schedule.workspace_id",
            ],
            name="fk_runtime_bot_schedule_event_schedule",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "schedule_id",
            "event_key",
            name="uq_runtime_bot_schedule_event_key",
        ),
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_bot_schedule_event_schedule",
        "runtime_bot_schedule_event",
        ["tenant_id", "workspace_id", "schedule_id", "created_at"],
        schema="agentscope",
    )
    for table in (
        "runtime_bot_share",
        "runtime_bot_handoff",
        "runtime_bot_schedule_event",
    ):
        _enable_rls(table)


def downgrade() -> None:
    for table in (
        "runtime_bot_schedule_event",
        "runtime_bot_handoff",
        "runtime_bot_share",
    ):
        op.drop_table(table, schema="agentscope")
    op.drop_constraint(
        "uq_runtime_bot_schedule_scope",
        "runtime_bot_schedule",
        type_="unique",
        schema="agentscope",
    )
    for column in (
        "last_event_key",
        "consumed_event_key",
        "consumed_at",
        "deadline_at",
        "event_subject",
        "event_type",
        "event_source",
        "trigger_kind",
    ):
        op.drop_column("runtime_bot_schedule", column, schema="agentscope")
    op.drop_column("runtime_bot_question", "external_json", schema="agentscope")
    op.drop_index(
        "ix_runtime_bot_run_lease",
        table_name="runtime_bot_run",
        schema="agentscope",
    )
    op.drop_column("runtime_bot_run", "lease_expires_at", schema="agentscope")
    op.drop_column("runtime_bot_run", "schedule_id", schema="agentscope")
    op.drop_column(
        "runtime_bot_conversation", "external_thread_id", schema="agentscope"
    )
    op.drop_column(
        "runtime_bot_conversation", "external_sender_id", schema="agentscope"
    )
