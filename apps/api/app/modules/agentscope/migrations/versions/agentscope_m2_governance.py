"""Add M2 dual-RLS schedule, lease dispatch, tool policy, and tool audit tables."""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "agentscope_m2_governance"
down_revision = "agentscope_runtime_core"
branch_labels = None
depends_on = None


def _enable_workspace_rls(table_name: str) -> None:
    op.execute(f"ALTER TABLE agentscope.{table_name} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE agentscope.{table_name} FORCE ROW LEVEL SECURITY")
    op.execute(f"""
        CREATE POLICY workspace_isolation ON agentscope.{table_name}
        USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
        WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
    """)


def upgrade() -> None:
    """Create runtime_schedule, runtime_schedule_dispatch, runtime_tool_policy, and runtime_tool_audit."""
    op.create_table(
        "runtime_schedule",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("owner_user_id", sa.Uuid(), nullable=False),
        sa.Column(
            "owner_display_name", sa.String(120), nullable=False, server_default=""
        ),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("agent_id", sa.Uuid(), nullable=False),
        sa.Column("credential_id", sa.Uuid(), nullable=False),
        sa.Column("model", sa.String(160), nullable=False),
        sa.Column("prompt", sa.Text(), nullable=False),
        sa.Column(
            "interval_minutes", sa.Integer(), nullable=False, server_default="60"
        ),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("status", sa.String(32), nullable=False, server_default="active"),
        sa.Column("status_reason", sa.Text(), nullable=False, server_default=""),
        sa.Column("next_run_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_run_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_run_status", sa.String(32), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("lease_owner", sa.String(120), nullable=True),
        sa.Column("lease_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["public.workspace.id", "public.workspace.tenant_id"],
            name="fk_runtime_schedule_workspace",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint(
            "id",
            "tenant_id",
            "workspace_id",
            name="uq_runtime_schedule_scope_identity",
        ),
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_schedule_due",
        "runtime_schedule",
        ["tenant_id", "status", "enabled", "next_run_at", "lease_until"],
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_schedule_owner",
        "runtime_schedule",
        ["tenant_id", "workspace_id", "owner_user_id", "updated_at"],
        schema="agentscope",
    )
    _enable_workspace_rls("runtime_schedule")

    op.create_table(
        "runtime_schedule_dispatch",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("schedule_id", sa.Uuid(), nullable=False),
        sa.Column("owner_user_id", sa.Uuid(), nullable=False),
        sa.Column(
            "trigger_kind", sa.String(32), nullable=False, server_default="scheduled"
        ),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("request_id", sa.String(128), nullable=False),
        sa.Column("runtime_session_id", sa.String(128), nullable=True),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["public.workspace.id", "public.workspace.tenant_id"],
            name="fk_runtime_schedule_dispatch_workspace",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["schedule_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_schedule.id",
                "agentscope.runtime_schedule.tenant_id",
                "agentscope.runtime_schedule.workspace_id",
            ],
            name="fk_runtime_schedule_dispatch_schedule",
            ondelete="CASCADE",
        ),
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_schedule_dispatch_lookup",
        "runtime_schedule_dispatch",
        ["tenant_id", "workspace_id", "schedule_id", "started_at"],
        schema="agentscope",
    )
    _enable_workspace_rls("runtime_schedule_dispatch")

    op.create_table(
        "runtime_tool_policy",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("tool_name", sa.String(160), nullable=False),
        sa.Column("action", sa.String(16), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("note", sa.Text(), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["public.workspace.id", "public.workspace.tenant_id"],
            name="fk_runtime_tool_policy_workspace",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "tool_name",
            name="uq_runtime_tool_policy_name",
        ),
        schema="agentscope",
    )
    _enable_workspace_rls("runtime_tool_policy")

    op.create_table(
        "runtime_tool_audit",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("actor_user_id", sa.Uuid(), nullable=False),
        sa.Column("session_id", sa.Uuid(), nullable=True),
        sa.Column("approval_id", sa.String(128), nullable=True),
        sa.Column("tool_name", sa.String(160), nullable=False),
        sa.Column("decision", sa.String(32), nullable=False),
        sa.Column("request_id", sa.String(128), nullable=False),
        sa.Column(
            "detail_json",
            JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["public.workspace.id", "public.workspace.tenant_id"],
            name="fk_runtime_tool_audit_workspace",
            ondelete="CASCADE",
        ),
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_tool_audit_lookup",
        "runtime_tool_audit",
        ["tenant_id", "workspace_id", "tool_name", "decision", "created_at"],
        schema="agentscope",
    )
    _enable_workspace_rls("runtime_tool_audit")


def downgrade() -> None:
    """Drop M2 governance tables cleanly."""
    op.drop_table("runtime_tool_audit", schema="agentscope")
    op.drop_table("runtime_tool_policy", schema="agentscope")
    op.drop_table("runtime_schedule_dispatch", schema="agentscope")
    op.drop_table("runtime_schedule", schema="agentscope")
