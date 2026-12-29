"""Add the AgentScope Bot Home, memory, items, runs and schedules."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "agentscope_bot_v1"
down_revision = "agentscope_cards_v1"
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
    op.create_table(
        "runtime_bot",
        *_scope_columns(),
        sa.Column("owner_display_name", sa.String(120), nullable=False, server_default=""),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("identity", sa.Text(), nullable=False, server_default=""),
        sa.Column("agent_id", sa.Uuid(), nullable=False),
        sa.Column("credential_id", sa.Uuid(), nullable=True),
        sa.Column("model", sa.String(160), nullable=True),
        sa.Column("memory_enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("paused", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("status", sa.String(24), nullable=False, server_default="active"),
        sa.Column("config_json", JSONB(), nullable=False, server_default="{}"),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        _workspace_fk("runtime_bot"),
        sa.UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "owner_user_id",
            "name",
            name="uq_runtime_bot_owner_name",
        ),
        sa.UniqueConstraint(
            "id",
            "tenant_id",
            "workspace_id",
            name="uq_runtime_bot_scope",
        ),
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_bot_owner_status",
        "runtime_bot",
        ["tenant_id", "workspace_id", "owner_user_id", "status", "updated_at"],
        schema="agentscope",
    )

    op.create_table(
        "runtime_bot_conversation",
        *_scope_columns(),
        sa.Column("bot_id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False, server_default="chat"),
        sa.Column("home_key", sa.String(16), nullable=True),
        sa.Column("title", sa.String(120), nullable=False),
        sa.Column("status", sa.String(24), nullable=False, server_default="active"),
        sa.Column("session_id", sa.Uuid(), nullable=True),
        sa.Column("provisioning_token", sa.String(64), nullable=True),
        sa.Column("provisioning_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("external_channel_id", sa.Uuid(), nullable=True),
        sa.Column("external_chat_id", sa.String(200), nullable=True),
        sa.Column("last_message_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        _workspace_fk("runtime_bot_conversation"),
        sa.ForeignKeyConstraint(
            ["bot_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_bot.id",
                "agentscope.runtime_bot.tenant_id",
                "agentscope.runtime_bot.workspace_id",
            ],
            name="fk_runtime_bot_conversation_bot",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "bot_id",
            "owner_user_id",
            "home_key",
            name="uq_runtime_bot_home",
        ),
        sa.UniqueConstraint(
            "id",
            "tenant_id",
            "workspace_id",
            name="uq_runtime_bot_conversation_scope",
        ),
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_bot_conversation_list",
        "runtime_bot_conversation",
        ["tenant_id", "workspace_id", "bot_id", "owner_user_id", "updated_at"],
        schema="agentscope",
    )

    op.create_table(
        "runtime_bot_message",
        *_scope_columns(),
        sa.Column("bot_id", sa.Uuid(), nullable=False),
        sa.Column("conversation_id", sa.Uuid(), nullable=False),
        sa.Column("role", sa.String(16), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("run_id", sa.Uuid(), nullable=True),
        _workspace_fk("runtime_bot_message"),
        sa.ForeignKeyConstraint(
            ["conversation_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_bot_conversation.id",
                "agentscope.runtime_bot_conversation.tenant_id",
                "agentscope.runtime_bot_conversation.workspace_id",
            ],
            name="fk_runtime_bot_message_conversation",
            ondelete="CASCADE",
        ),
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_bot_message_timeline",
        "runtime_bot_message",
        ["tenant_id", "workspace_id", "conversation_id", "created_at"],
        schema="agentscope",
    )

    op.create_table(
        "runtime_bot_memory",
        *_scope_columns(),
        sa.Column("bot_id", sa.Uuid(), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("source_kind", sa.String(32), nullable=False, server_default="home"),
        sa.Column("source_id", sa.String(128), nullable=True),
        sa.Column("source_label", sa.String(200), nullable=False, server_default=""),
        _workspace_fk("runtime_bot_memory"),
        sa.ForeignKeyConstraint(
            ["bot_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_bot.id",
                "agentscope.runtime_bot.tenant_id",
                "agentscope.runtime_bot.workspace_id",
            ],
            name="fk_runtime_bot_memory_bot",
            ondelete="CASCADE",
        ),
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_bot_memory_owner",
        "runtime_bot_memory",
        ["tenant_id", "workspace_id", "bot_id", "owner_user_id", "created_at"],
        schema="agentscope",
    )

    op.create_table(
        "runtime_bot_item",
        *_scope_columns(),
        sa.Column("bot_id", sa.Uuid(), nullable=False),
        sa.Column("conversation_id", sa.Uuid(), nullable=True),
        sa.Column("number", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(240), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("done_means", sa.Text(), nullable=True),
        sa.Column("status", sa.String(24), nullable=False, server_default="planned"),
        sa.Column("acceptance_status", sa.String(24), nullable=False, server_default="pending"),
        sa.Column("acceptance_note", sa.Text(), nullable=False, server_default=""),
        sa.Column("accepted_by", sa.Uuid(), nullable=True),
        sa.Column("accepted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_event_id", sa.Uuid(), nullable=True),
        sa.Column(
            "last_activity_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        _workspace_fk("runtime_bot_item"),
        sa.ForeignKeyConstraint(
            ["bot_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_bot.id",
                "agentscope.runtime_bot.tenant_id",
                "agentscope.runtime_bot.workspace_id",
            ],
            name="fk_runtime_bot_item_bot",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "bot_id",
            "owner_user_id",
            "number",
            name="uq_runtime_bot_item_number",
        ),
        sa.UniqueConstraint(
            "id",
            "tenant_id",
            "workspace_id",
            name="uq_runtime_bot_item_scope",
        ),
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_bot_item_board",
        "runtime_bot_item",
        ["tenant_id", "workspace_id", "bot_id", "owner_user_id", "status", "updated_at"],
        schema="agentscope",
    )

    op.create_table(
        "runtime_bot_item_event",
        *_scope_columns(),
        sa.Column("bot_id", sa.Uuid(), nullable=False),
        sa.Column("item_id", sa.Uuid(), nullable=False),
        sa.Column("seq", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(48), nullable=False),
        sa.Column("actor_type", sa.String(16), nullable=False, server_default="orca"),
        sa.Column("actor_user_id", sa.Uuid(), nullable=True),
        sa.Column("body", sa.Text(), nullable=False, server_default=""),
        sa.Column("payload_json", JSONB(), nullable=False, server_default="{}"),
        _workspace_fk("runtime_bot_item_event"),
        sa.ForeignKeyConstraint(
            ["item_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_bot_item.id",
                "agentscope.runtime_bot_item.tenant_id",
                "agentscope.runtime_bot_item.workspace_id",
            ],
            name="fk_runtime_bot_item_event_item",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "item_id",
            "seq",
            name="uq_runtime_bot_item_event_seq",
        ),
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_bot_item_event_timeline",
        "runtime_bot_item_event",
        ["tenant_id", "workspace_id", "item_id", "seq"],
        schema="agentscope",
    )

    op.create_table(
        "runtime_bot_item_link",
        *_scope_columns(),
        sa.Column("bot_id", sa.Uuid(), nullable=False),
        sa.Column("item_id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(24), nullable=False),
        sa.Column("ref_id", sa.String(128), nullable=False, server_default=""),
        sa.Column("label", sa.String(200), nullable=False, server_default=""),
        sa.Column("url", sa.String(2000), nullable=True),
        sa.Column("state", sa.String(32), nullable=False, server_default="linked"),
        _workspace_fk("runtime_bot_item_link"),
        sa.ForeignKeyConstraint(
            ["item_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_bot_item.id",
                "agentscope.runtime_bot_item.tenant_id",
                "agentscope.runtime_bot_item.workspace_id",
            ],
            name="fk_runtime_bot_item_link_item",
            ondelete="CASCADE",
        ),
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_bot_item_link_item",
        "runtime_bot_item_link",
        ["tenant_id", "workspace_id", "item_id", "kind"],
        schema="agentscope",
    )

    op.create_table(
        "runtime_bot_run",
        *_scope_columns(),
        sa.Column("bot_id", sa.Uuid(), nullable=False),
        sa.Column("conversation_id", sa.Uuid(), nullable=True),
        sa.Column("item_id", sa.Uuid(), nullable=True),
        sa.Column("message_id", sa.Uuid(), nullable=True),
        sa.Column("attempt", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("status", sa.String(24), nullable=False, server_default="queued"),
        sa.Column("trigger_kind", sa.String(32), nullable=False, server_default="home_message"),
        sa.Column("source_kind", sa.String(32), nullable=False, server_default="home"),
        sa.Column("source_id", sa.String(128), nullable=True),
        sa.Column("source_label", sa.String(200), nullable=False, server_default=""),
        sa.Column("idempotency_key", sa.String(200), nullable=True),
        sa.Column("parent_run_id", sa.Uuid(), nullable=True),
        sa.Column("lease_token", sa.String(64), nullable=True),
        sa.Column("prompt", sa.Text(), nullable=False, server_default=""),
        sa.Column("report", sa.Text(), nullable=False, server_default=""),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column("question_id", sa.Uuid(), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        _workspace_fk("runtime_bot_run"),
        sa.ForeignKeyConstraint(
            ["bot_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_bot.id",
                "agentscope.runtime_bot.tenant_id",
                "agentscope.runtime_bot.workspace_id",
            ],
            name="fk_runtime_bot_run_bot",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "bot_id",
            "idempotency_key",
            name="uq_runtime_bot_run_idempotency",
        ),
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_bot_run_board",
        "runtime_bot_run",
        ["tenant_id", "workspace_id", "bot_id", "status", "created_at"],
        schema="agentscope",
    )

    op.create_table(
        "runtime_bot_question",
        *_scope_columns(),
        sa.Column("bot_id", sa.Uuid(), nullable=False),
        sa.Column("item_id", sa.Uuid(), nullable=True),
        sa.Column("run_id", sa.Uuid(), nullable=False),
        sa.Column("conversation_id", sa.Uuid(), nullable=True),
        sa.Column("prompt", sa.Text(), nullable=False),
        sa.Column("questions_json", JSONB(), nullable=False, server_default="[]"),
        sa.Column("reply_id", sa.String(128), nullable=True),
        sa.Column("tool_call_id", sa.String(128), nullable=True),
        sa.Column("tool_name", sa.String(160), nullable=False, server_default="AskUser"),
        sa.Column("status", sa.String(16), nullable=False, server_default="open"),
        sa.Column("answer_text", sa.Text(), nullable=True),
        sa.Column("answer_json", JSONB(), nullable=True),
        sa.Column("resume_run_id", sa.Uuid(), nullable=True),
        sa.Column("answered_at", sa.DateTime(timezone=True), nullable=True),
        _workspace_fk("runtime_bot_question"),
        sa.UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "run_id",
            name="uq_runtime_bot_question_run",
        ),
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_bot_question_open",
        "runtime_bot_question",
        ["tenant_id", "workspace_id", "item_id", "status", "created_at"],
        schema="agentscope",
    )

    op.create_table(
        "runtime_bot_schedule",
        *_scope_columns(),
        sa.Column("bot_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("prompt", sa.Text(), nullable=False),
        sa.Column("interval_minutes", sa.Integer(), nullable=False, server_default="60"),
        sa.Column("cron_expr", sa.String(120), nullable=True),
        sa.Column("timezone", sa.String(128), nullable=False, server_default="UTC"),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("status", sa.String(24), nullable=False, server_default="active"),
        sa.Column(
            "next_run_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column("last_run_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_run_id", sa.Uuid(), nullable=True),
        sa.Column("last_run_status", sa.String(24), nullable=True),
        sa.Column("lease_owner", sa.String(128), nullable=True),
        sa.Column("lease_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        _workspace_fk("runtime_bot_schedule"),
        sa.ForeignKeyConstraint(
            ["bot_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_bot.id",
                "agentscope.runtime_bot.tenant_id",
                "agentscope.runtime_bot.workspace_id",
            ],
            name="fk_runtime_bot_schedule_bot",
            ondelete="CASCADE",
        ),
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_bot_schedule_due",
        "runtime_bot_schedule",
        ["tenant_id", "workspace_id", "status", "enabled", "next_run_at", "lease_until"],
        schema="agentscope",
    )

    op.create_table(
        "runtime_bot_channel",
        *_scope_columns(),
        sa.Column("bot_id", sa.Uuid(), nullable=False),
        sa.Column("channel_id", sa.Uuid(), nullable=False),
        sa.Column("source_label", sa.String(200), nullable=False, server_default=""),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        _workspace_fk("runtime_bot_channel"),
        sa.ForeignKeyConstraint(
            ["channel_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_channel.id",
                "agentscope.runtime_channel.tenant_id",
                "agentscope.runtime_channel.workspace_id",
            ],
            name="fk_runtime_bot_channel_channel",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "channel_id",
            name="uq_runtime_bot_channel_owner",
        ),
        schema="agentscope",
    )

    for table in (
        "runtime_bot",
        "runtime_bot_conversation",
        "runtime_bot_message",
        "runtime_bot_memory",
        "runtime_bot_item",
        "runtime_bot_item_event",
        "runtime_bot_item_link",
        "runtime_bot_run",
        "runtime_bot_question",
        "runtime_bot_schedule",
        "runtime_bot_channel",
    ):
        _enable_rls(table)


def downgrade() -> None:
    for table in (
        "runtime_bot_channel",
        "runtime_bot_schedule",
        "runtime_bot_question",
        "runtime_bot_run",
        "runtime_bot_item_link",
        "runtime_bot_item_event",
        "runtime_bot_item",
        "runtime_bot_memory",
        "runtime_bot_message",
        "runtime_bot_conversation",
        "runtime_bot",
    ):
        op.drop_table(table, schema="agentscope")
