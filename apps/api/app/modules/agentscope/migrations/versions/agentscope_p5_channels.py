"""Workspace IM channel configuration, ordered routes and delivery audit."""

import sqlalchemy as sa
from alembic import op

revision = "agentscope_p5_channels"
down_revision = "agentscope_p4_cron"
branch_labels = None
depends_on = None
SCHEMA = "agentscope"


def col(name, typ, nullable=False):
    return sa.Column(name, typ, nullable=nullable)


def scoped(table, *columns):
    op.create_table(
        table,
        sa.Column("id", sa.Uuid(), primary_key=True),
        col("tenant_id", sa.Uuid()),
        col("workspace_id", sa.Uuid()),
        col("created_at", sa.DateTime(timezone=True)),
        sa.ForeignKeyConstraint(
            ["workspace_id", "tenant_id"], ["public.workspace.id", "public.workspace.tenant_id"],
            name=f"fk_{table}_workspace", ondelete="CASCADE",
        ),
        *columns, schema=SCHEMA,
    )
    name = f"{SCHEMA}.{table}"
    op.execute(f"ALTER TABLE {name} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {name} FORCE ROW LEVEL SECURITY")
    predicate = " AND ".join(
        f"{key} = NULLIF(current_setting('app.{key}', true), '')::uuid"
        for key in ("tenant_id", "workspace_id")
    )
    op.execute(f"CREATE POLICY workspace_isolation ON {name} USING ({predicate}) WITH CHECK ({predicate})")
    op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE {name} TO app_runtime")


def channel_fk(table):
    return sa.ForeignKeyConstraint(
        ["channel_id", "tenant_id", "workspace_id"],
        [f"{SCHEMA}.runtime_channel.{key}" for key in ("id", "tenant_id", "workspace_id")],
        name=f"fk_{table}_channel", ondelete="CASCADE",
    )


def strategy():
    return sa.CheckConstraint("session_strategy IN ('thread', 'chat', 'sender')")


def upgrade():
    scoped(
        "runtime_channel", col("platform", sa.String(16)), col("name", sa.String(120)),
        col("credentials", sa.Text()), col("configured_fields", sa.Text()), col("default_agent_id", sa.Uuid()),
        col("session_strategy", sa.String(16)), col("mention_required", sa.Boolean()), col("enabled", sa.Boolean()),
        col("sync_status", sa.String(16)), col("last_error", sa.String(200), True),
        col("synced_at", sa.DateTime(timezone=True), True), col("revision", sa.Integer()),
        col("created_by", sa.Uuid()), col("updated_at", sa.DateTime(timezone=True)), strategy(),
        sa.UniqueConstraint("id", "tenant_id", "workspace_id", name="uq_runtime_channel_scope"),
        sa.CheckConstraint("platform IN ('feishu', 'dingtalk', 'discord')"),
        sa.CheckConstraint("sync_status IN ('pending', 'healthy', 'failed')"),
    )
    scoped(
        "runtime_channel_route", col("channel_id", sa.Uuid()), col("agent_id", sa.Uuid()),
        *(col(key, sa.String(200), True) for key in ("external_chat_id", "external_sender_id", "external_guild_id", "keyword_prefix")),
        col("session_strategy", sa.String(16)), col("priority", sa.Integer()), col("enabled", sa.Boolean()),
        channel_fk("runtime_channel_route"), strategy(),
        sa.CheckConstraint("num_nonnulls(external_chat_id, external_sender_id, external_guild_id, keyword_prefix) > 0"),
    )
    scoped(
        "runtime_channel_event", col("channel_id", sa.Uuid()), col("direction", sa.String(8)),
        *(col(key, sa.String(200)) for key in ("external_message_id", "external_chat_id", "external_sender_id")),
        *(col(key, sa.Uuid(), True) for key in ("route_id", "agent_id", "session_id")),
        col("session_key", sa.String(64), True), col("status", sa.String(16)),
        col("error_summary", sa.String(200), True), col("latency_ms", sa.Integer(), True),
        channel_fk("runtime_channel_event"),
        sa.UniqueConstraint("channel_id", "direction", "external_message_id", name="uq_runtime_channel_delivery"),
        sa.CheckConstraint("direction IN ('inbound', 'outbound')"),
        sa.CheckConstraint("status IN ('processing', 'delivered', 'failed', 'ignored')"),
    )
    for table, columns in (
        ("runtime_channel", ["tenant_id", "workspace_id", "updated_at", "id"]),
        ("runtime_channel_route", ["channel_id", "priority", "id"]),
        ("runtime_channel_event", ["channel_id", "created_at", "id"]),
    ):
        op.create_index(f"ix_{table}_list", table, columns, schema=SCHEMA)
    op.create_index("ix_runtime_channel_conversation", "runtime_channel_event", ["channel_id", "session_key", "created_at"], schema=SCHEMA)


def downgrade():
    for table in ("runtime_channel_event", "runtime_channel_route", "runtime_channel"):
        op.drop_table(table, schema=SCHEMA)
