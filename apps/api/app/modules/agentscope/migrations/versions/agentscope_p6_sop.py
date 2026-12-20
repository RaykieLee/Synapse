"""Workspace-scoped SOP definitions and persistent run state."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "agentscope_p6_sop"
down_revision = "agentscope_p5_channels"
branch_labels = None
depends_on = None
SCHEMA = "agentscope"


def _rls(table: str) -> None:
    name = f"{SCHEMA}.{table}"
    op.execute(f"ALTER TABLE {name} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {name} FORCE ROW LEVEL SECURITY")
    predicate = " AND ".join(
        f"{key} = NULLIF(current_setting('app.{key}', true), '')::uuid"
        for key in ("tenant_id", "workspace_id")
    )
    op.execute(
        f"CREATE POLICY workspace_isolation ON {name} USING ({predicate}) WITH CHECK ({predicate})"
    )
    op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE {name} TO app_runtime")


def upgrade() -> None:
    op.create_table(
        "runtime_sop",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("owner_user_id", sa.Uuid(), nullable=False),
        sa.Column("owner_display_name", sa.String(120), nullable=False, server_default=""),
        sa.Column("resource_scope", sa.String(16), nullable=False, server_default="workspace"),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("workspace_grain", sa.String(32), nullable=False, server_default="run"),
        sa.Column(
            "steps_json",
            sa.JSON().with_variant(JSONB(), "postgresql"),
            nullable=False,
        ),
        sa.Column("status", sa.String(24), nullable=False, server_default="active"),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["public.workspace.id", "public.workspace.tenant_id"],
            name="fk_runtime_sop_workspace",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint(
            "id",
            "tenant_id",
            "workspace_id",
            name="uq_runtime_sop_scope_identity",
        ),
        sa.CheckConstraint("resource_scope IN ('personal', 'workspace')"),
        sa.CheckConstraint("workspace_grain IN ('run', 'per_session_key')"),
        schema=SCHEMA,
    )
    op.create_index(
        "ix_runtime_sop_scope",
        "runtime_sop",
        ["tenant_id", "workspace_id", "resource_scope", "owner_user_id", "updated_at"],
        schema=SCHEMA,
    )
    _rls("runtime_sop")

    op.create_table(
        "runtime_sop_run",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("sop_id", sa.Uuid(), nullable=False),
        sa.Column("owner_user_id", sa.Uuid(), nullable=False),
        sa.Column("owner_display_name", sa.String(120), nullable=False, server_default=""),
        sa.Column("title", sa.String(160), nullable=False, server_default=""),
        sa.Column("input_text", sa.Text(), nullable=False, server_default=""),
        sa.Column("credential_id", sa.Uuid(), nullable=True),
        sa.Column("model", sa.String(160), nullable=True),
        sa.Column("phase", sa.String(24), nullable=False, server_default="pending"),
        sa.Column("current_step_index", sa.Integer(), nullable=False, server_default="0"),
        sa.Column(
            "steps_state_json",
            sa.JSON().with_variant(JSONB(), "postgresql"),
            nullable=False,
        ),
        sa.Column(
            "session_map_json",
            sa.JSON().with_variant(JSONB(), "postgresql"),
            nullable=False,
        ),
        sa.Column("final_output", sa.Text(), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["public.workspace.id", "public.workspace.tenant_id"],
            name="fk_runtime_sop_run_workspace",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["sop_id", "tenant_id", "workspace_id"],
            [
                f"{SCHEMA}.runtime_sop.id",
                f"{SCHEMA}.runtime_sop.tenant_id",
                f"{SCHEMA}.runtime_sop.workspace_id",
            ],
            name="fk_runtime_sop_run_sop",
            ondelete="CASCADE",
        ),
        sa.CheckConstraint(
            "phase IN ('pending', 'running', 'waiting_human', 'completed', 'failed', 'cancelled')"
        ),
        schema=SCHEMA,
    )
    op.create_index(
        "ix_runtime_sop_run_lookup",
        "runtime_sop_run",
        ["tenant_id", "workspace_id", "sop_id", "created_at"],
        schema=SCHEMA,
    )
    _rls("runtime_sop_run")


def downgrade() -> None:
    op.drop_table("runtime_sop_run", schema=SCHEMA)
    op.drop_table("runtime_sop", schema=SCHEMA)
