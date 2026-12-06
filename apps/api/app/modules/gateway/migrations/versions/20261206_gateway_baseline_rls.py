"""Create gateway schema, 11 multi-tenant tables, forced PG RLS policies, and API key resolver.

Revision ID: 20261206_gateway_baseline_rls
Revises:
Create Date: 2026-12-06
"""

import sqlalchemy as sa
from alembic import op

revision = "20261206_gateway_baseline_rls"
down_revision = None
branch_labels = None
depends_on = None

RLS_TABLES = (
    "providers",
    "provider_keys",
    "route_groups",
    "route_group_members",
    "api_keys",
    "redaction_config",
    "redaction_rules",
    "gateway_requests",
    "request_attempts",
    "alert_config",
    "alert_logs",
)


def upgrade() -> None:
    op.execute("CREATE SCHEMA IF NOT EXISTS gateway")

    op.create_table(
        "providers",
        sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("slug", sa.String(length=80), nullable=False),
        sa.Column("vendor", sa.String(length=40), nullable=False, server_default=""),
        sa.Column(
            "protocol",
            sa.String(length=40),
            nullable=False,
            server_default="openai_compatible",
        ),
        sa.Column("base_url", sa.String(length=500), nullable=False, server_default=""),
        sa.Column("api_key_encrypted", sa.Text(), nullable=False, server_default=""),
        sa.Column("api_key_masked", sa.String(length=64), nullable=False, server_default=""),
        sa.Column("balance_url", sa.String(length=500), nullable=False, server_default=""),
        sa.Column("balance_path", sa.String(length=200), nullable=False, server_default=""),
        sa.Column(
            "balance_token_encrypted", sa.Text(), nullable=False, server_default=""
        ),
        sa.Column(
            "balance_token_masked", sa.String(length=64), nullable=False, server_default=""
        ),
        sa.Column("key_routing", sa.String(length=24), nullable=False, server_default="order"),
        sa.Column("sink_on_429", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("low_balance_threshold", sa.Float(), nullable=True),
        sa.Column("models", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("timeout_seconds", sa.Float(), nullable=False, server_default="30.0"),
        sa.Column("extra_config", sa.JSON(), nullable=False, server_default="{}"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("tenant_id", "slug", name="uq_gateway_providers_tenant_slug"),
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_providers_tenant_id", "providers", ["tenant_id"], schema="gateway"
    )
    op.create_index(
        "ix_gateway_providers_slug", "providers", ["slug"], schema="gateway"
    )

    op.create_table(
        "provider_keys",
        sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column(
            "provider_id",
            sa.Uuid(),
            sa.ForeignKey("gateway.providers.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("label", sa.String(length=120), nullable=False, server_default=""),
        sa.Column("api_key_encrypted", sa.Text(), nullable=False, server_default=""),
        sa.Column("api_key_masked", sa.String(length=64), nullable=False, server_default=""),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("weight", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("request_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_balance", sa.String(length=80), nullable=True),
        sa.Column("last_balance_numeric", sa.Float(), nullable=True),
        sa.Column("last_balance_detail", sa.String(length=240), nullable=True),
        sa.Column("last_balance_error", sa.String(length=300), nullable=True),
        sa.Column("last_balance_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_provider_keys_tenant_id",
        "provider_keys",
        ["tenant_id"],
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_provider_keys_provider_id",
        "provider_keys",
        ["provider_id"],
        schema="gateway",
    )

    op.create_table(
        "route_groups",
        sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("slug", sa.String(length=80), nullable=False),
        sa.Column("description", sa.String(length=400), nullable=False, server_default=""),
        sa.Column("strategy", sa.String(length=32), nullable=False, server_default="priority"),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column(
            "semantic_pii_enabled", sa.Boolean(), nullable=False, server_default=sa.false()
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint(
            "tenant_id", "slug", name="uq_gateway_route_groups_tenant_slug"
        ),
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_route_groups_tenant_id",
        "route_groups",
        ["tenant_id"],
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_route_groups_slug", "route_groups", ["slug"], schema="gateway"
    )

    op.create_table(
        "route_group_members",
        sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column(
            "group_id",
            sa.Uuid(),
            sa.ForeignKey("gateway.route_groups.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "provider_id",
            sa.Uuid(),
            sa.ForeignKey("gateway.providers.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("model_id", sa.String(length=160), nullable=False),
        sa.Column("weight", sa.Integer(), nullable=False, server_default="100"),
        sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_route_group_members_tenant_id",
        "route_group_members",
        ["tenant_id"],
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_route_group_members_group_id",
        "route_group_members",
        ["group_id"],
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_route_group_members_provider_id",
        "route_group_members",
        ["provider_id"],
        schema="gateway",
    )

    op.create_table(
        "api_keys",
        sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=True),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("key_prefix", sa.String(length=24), nullable=False),
        sa.Column("key_hash", sa.String(length=64), nullable=False, unique=True),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("allowed_groups", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("rate_limit_rpm", sa.Integer(), nullable=False, server_default="60"),
        sa.Column(
            "semantic_pii_enabled", sa.Boolean(), nullable=False, server_default=sa.false()
        ),
        sa.Column("total_requests", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("total_tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_api_keys_tenant_id", "api_keys", ["tenant_id"], schema="gateway"
    )
    op.create_index(
        "ix_gateway_api_keys_workspace_id", "api_keys", ["workspace_id"], schema="gateway"
    )
    op.create_index(
        "ix_gateway_api_keys_key_hash",
        "api_keys",
        ["key_hash"],
        unique=True,
        schema="gateway",
    )

    op.create_table(
        "redaction_config",
        sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("fail_closed", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("ttl_seconds", sa.Integer(), nullable=False, server_default="3600"),
        sa.Column("hmac_salt", sa.String(length=128), nullable=False),
        sa.Column(
            "semantic_pii_url", sa.String(length=500), nullable=False, server_default=""
        ),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("tenant_id", name="uq_gateway_redaction_config_tenant"),
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_redaction_config_tenant_id",
        "redaction_config",
        ["tenant_id"],
        schema="gateway",
    )

    op.create_table(
        "redaction_rules",
        sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("category", sa.String(length=40), nullable=False, server_default="custom"),
        sa.Column("pattern", sa.Text(), nullable=False),
        sa.Column(
            "placeholder_prefix",
            sa.String(length=40),
            nullable=False,
            server_default="REDACTED",
        ),
        sa.Column("validator", sa.String(length=40), nullable=False, server_default=""),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("is_builtin", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("description", sa.String(length=300), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_redaction_rules_tenant_id",
        "redaction_rules",
        ["tenant_id"],
        schema="gateway",
    )

    op.create_table(
        "gateway_requests",
        sa.Column("id", sa.String(length=48), primary_key=True, nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=True),
        sa.Column(
            "api_key_id",
            sa.Uuid(),
            sa.ForeignKey("gateway.api_keys.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "api_key_name",
            sa.String(length=120),
            nullable=False,
            server_default="playground",
        ),
        sa.Column(
            "session_id", sa.String(length=120), nullable=False, server_default="default"
        ),
        sa.Column("agent_name", sa.String(length=80), nullable=False, server_default=""),
        sa.Column("requested_model", sa.String(length=160), nullable=False),
        sa.Column("resolved_group", sa.String(length=80), nullable=True),
        sa.Column("final_provider_slug", sa.String(length=80), nullable=True),
        sa.Column("final_model", sa.String(length=160), nullable=True),
        sa.Column("stream", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("status", sa.String(length=24), nullable=False, server_default="pending"),
        sa.Column("http_status", sa.Integer(), nullable=False, server_default="200"),
        sa.Column("redaction_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("prompt_tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("completion_tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("total_tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("cache_read_tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("cache_write_tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("context_window", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("prompt_breakdown", sa.JSON(), nullable=True),
        sa.Column("latency_ms", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("ttft_ms", sa.Integer(), nullable=True),
        sa.Column("tps", sa.Float(), nullable=True),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_requests_tenant_id", "gateway_requests", ["tenant_id"], schema="gateway"
    )
    op.create_index(
        "ix_gateway_requests_workspace_id",
        "gateway_requests",
        ["workspace_id"],
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_requests_created_at",
        "gateway_requests",
        ["created_at"],
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_requests_session_id",
        "gateway_requests",
        ["session_id"],
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_requests_status", "gateway_requests", ["status"], schema="gateway"
    )

    op.create_table(
        "request_attempts",
        sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column(
            "request_id",
            sa.String(length=48),
            sa.ForeignKey("gateway.gateway_requests.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("attempt_index", sa.Integer(), nullable=False),
        sa.Column("provider_slug", sa.String(length=80), nullable=False),
        sa.Column("provider_name", sa.String(length=120), nullable=False),
        sa.Column("model_id", sa.String(length=160), nullable=False),
        sa.Column("status", sa.String(length=24), nullable=False),
        sa.Column("http_status", sa.Integer(), nullable=False, server_default="200"),
        sa.Column("latency_ms", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("error_type", sa.String(length=80), nullable=True),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_request_attempts_tenant_id",
        "request_attempts",
        ["tenant_id"],
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_request_attempts_request_id",
        "request_attempts",
        ["request_id"],
        schema="gateway",
    )

    op.create_table(
        "alert_config",
        sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("mail_account_id", sa.Uuid(), nullable=True),
        sa.Column("to_emails", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("cooldown_minutes", sa.Integer(), nullable=False, server_default="15"),
        sa.Column(
            "alert_on_failover", sa.Boolean(), nullable=False, server_default=sa.true()
        ),
        sa.Column(
            "alert_on_all_failed", sa.Boolean(), nullable=False, server_default=sa.true()
        ),
        sa.Column(
            "alert_on_low_balance", sa.Boolean(), nullable=False, server_default=sa.true()
        ),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("tenant_id", name="uq_gateway_alert_config_tenant"),
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_alert_config_tenant_id",
        "alert_config",
        ["tenant_id"],
        schema="gateway",
    )

    op.create_table(
        "alert_logs",
        sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("event_type", sa.String(length=48), nullable=False),
        sa.Column("severity", sa.String(length=24), nullable=False, server_default="warning"),
        sa.Column("subject", sa.String(length=240), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("recipients", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("status", sa.String(length=24), nullable=False, server_default="sent"),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_alert_logs_tenant_id", "alert_logs", ["tenant_id"], schema="gateway"
    )
    op.create_index(
        "ix_gateway_alert_logs_event_type", "alert_logs", ["event_type"], schema="gateway"
    )
    op.create_index(
        "ix_gateway_alert_logs_created_at", "alert_logs", ["created_at"], schema="gateway"
    )

    # Enable & force PostgreSQL RLS on every gateway table
    for table in RLS_TABLES:
        policy = f"gateway_{table}_tenant_isolation"
        op.execute(f"ALTER TABLE gateway.{table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE gateway.{table} FORCE ROW LEVEL SECURITY")
        op.execute(f"DROP POLICY IF EXISTS {policy} ON gateway.{table}")
        op.execute(
            f"""
            CREATE POLICY {policy} ON gateway.{table}
            USING (
                tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
            )
            WITH CHECK (
                tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
            )
            """
        )

    # Controlled SECURITY DEFINER helper for data-plane /v1/* Bearer API key -> tenant_id resolution
    op.execute(
        """
        CREATE OR REPLACE FUNCTION gateway.resolve_api_key_tenant(p_key_hash text)
        RETURNS uuid
        LANGUAGE sql
        SECURITY DEFINER
        SET search_path = gateway, pg_temp
        AS $$
            SELECT tenant_id
            FROM gateway.api_keys
            WHERE key_hash = p_key_hash
              AND enabled = true
            LIMIT 1;
        $$;
        """
    )


def downgrade() -> None:
    op.execute("DROP FUNCTION IF EXISTS gateway.resolve_api_key_tenant(text)")
    for table in reversed(RLS_TABLES):
        policy = f"gateway_{table}_tenant_isolation"
        op.execute(f"DROP POLICY IF EXISTS {policy} ON gateway.{table}")
        op.execute(f"ALTER TABLE gateway.{table} NO FORCE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE gateway.{table} DISABLE ROW LEVEL SECURITY")
        op.drop_table(table, schema="gateway")
    op.execute("DROP SCHEMA IF EXISTS gateway CASCADE")
