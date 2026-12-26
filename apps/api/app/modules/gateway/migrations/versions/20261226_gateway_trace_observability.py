"""Add trace observability columns to gateway_requests and create gateway.trace_spans with RLS.

Revision ID: gateway_trace_observability
Revises: gateway_balance_request_headers
Create Date: 2026-12-26
"""

import sqlalchemy as sa
from alembic import op

revision = "gateway_trace_observability"
down_revision = "gateway_balance_request_headers"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "gateway_requests",
        sa.Column("trace_id", sa.String(length=64), nullable=True),
        schema="gateway",
    )
    op.add_column(
        "gateway_requests",
        sa.Column("span_id", sa.String(length=32), nullable=True),
        schema="gateway",
    )
    op.add_column(
        "gateway_requests",
        sa.Column("parent_span_id", sa.String(length=32), nullable=True),
        schema="gateway",
    )
    op.add_column(
        "gateway_requests",
        sa.Column("reply_id", sa.String(length=80), nullable=True),
        schema="gateway",
    )
    op.add_column(
        "gateway_requests",
        sa.Column("turn_summary", sa.JSON(), nullable=True),
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_requests_trace_id",
        "gateway_requests",
        ["trace_id"],
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_requests_span_id",
        "gateway_requests",
        ["span_id"],
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_requests_parent_span_id",
        "gateway_requests",
        ["parent_span_id"],
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_requests_reply_id",
        "gateway_requests",
        ["reply_id"],
        schema="gateway",
    )

    op.create_table(
        "trace_spans",
        sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=True),
        sa.Column("trace_id", sa.String(length=64), nullable=False),
        sa.Column("span_id", sa.String(length=32), nullable=False),
        sa.Column("parent_span_id", sa.String(length=32), nullable=True),
        sa.Column(
            "session_id",
            sa.String(length=120),
            nullable=False,
            server_default="default",
        ),
        sa.Column("agent_name", sa.String(length=80), nullable=False, server_default=""),
        sa.Column("reply_id", sa.String(length=80), nullable=True),
        sa.Column("operation", sa.String(length=40), nullable=False),
        sa.Column("name", sa.String(length=160), nullable=False, server_default=""),
        sa.Column("status", sa.String(length=24), nullable=False, server_default="unset"),
        sa.Column("start_time_ms", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("end_time_ms", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("duration_ms", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("gateway_request_id", sa.String(length=48), nullable=True),
        sa.Column("attributes", sa.JSON(), nullable=False, server_default="{}"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint(
            "tenant_id",
            "trace_id",
            "span_id",
            name="uq_gateway_trace_spans_tenant_trace_span",
        ),
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_trace_spans_tenant_id",
        "trace_spans",
        ["tenant_id"],
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_trace_spans_workspace_id",
        "trace_spans",
        ["workspace_id"],
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_trace_spans_trace_id",
        "trace_spans",
        ["trace_id"],
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_trace_spans_session_id",
        "trace_spans",
        ["session_id"],
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_trace_spans_reply_id",
        "trace_spans",
        ["reply_id"],
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_trace_spans_gateway_request_id",
        "trace_spans",
        ["gateway_request_id"],
        schema="gateway",
    )
    op.create_index(
        "ix_gateway_trace_spans_created_at",
        "trace_spans",
        ["created_at"],
        schema="gateway",
    )

    policy = "gateway_trace_spans_tenant_isolation"
    op.execute("ALTER TABLE gateway.trace_spans ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE gateway.trace_spans FORCE ROW LEVEL SECURITY")
    op.execute(f"DROP POLICY IF EXISTS {policy} ON gateway.trace_spans")
    op.execute(
        f"""
        CREATE POLICY {policy} ON gateway.trace_spans
        USING (
            tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
        )
        WITH CHECK (
            tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
        )
        """
    )


def downgrade() -> None:
    policy = "gateway_trace_spans_tenant_isolation"
    op.execute(f"DROP POLICY IF EXISTS {policy} ON gateway.trace_spans")
    op.execute("ALTER TABLE gateway.trace_spans NO FORCE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE gateway.trace_spans DISABLE ROW LEVEL SECURITY")
    op.drop_index(
        "ix_gateway_trace_spans_created_at",
        table_name="trace_spans",
        schema="gateway",
    )
    op.drop_index(
        "ix_gateway_trace_spans_gateway_request_id",
        table_name="trace_spans",
        schema="gateway",
    )
    op.drop_index(
        "ix_gateway_trace_spans_reply_id",
        table_name="trace_spans",
        schema="gateway",
    )
    op.drop_index(
        "ix_gateway_trace_spans_session_id",
        table_name="trace_spans",
        schema="gateway",
    )
    op.drop_index(
        "ix_gateway_trace_spans_trace_id",
        table_name="trace_spans",
        schema="gateway",
    )
    op.drop_index(
        "ix_gateway_trace_spans_workspace_id",
        table_name="trace_spans",
        schema="gateway",
    )
    op.drop_index(
        "ix_gateway_trace_spans_tenant_id",
        table_name="trace_spans",
        schema="gateway",
    )
    op.drop_table("trace_spans", schema="gateway")

    op.drop_index(
        "ix_gateway_requests_reply_id",
        table_name="gateway_requests",
        schema="gateway",
    )
    op.drop_index(
        "ix_gateway_requests_parent_span_id",
        table_name="gateway_requests",
        schema="gateway",
    )
    op.drop_index(
        "ix_gateway_requests_span_id",
        table_name="gateway_requests",
        schema="gateway",
    )
    op.drop_index(
        "ix_gateway_requests_trace_id",
        table_name="gateway_requests",
        schema="gateway",
    )
    op.drop_column("gateway_requests", "turn_summary", schema="gateway")
    op.drop_column("gateway_requests", "reply_id", schema="gateway")
    op.drop_column("gateway_requests", "parent_span_id", schema="gateway")
    op.drop_column("gateway_requests", "span_id", schema="gateway")
    op.drop_column("gateway_requests", "trace_id", schema="gateway")
