"""Create the workspace AgentScope workflows, runs, events and durable dispatch queue."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "agentscope_workspace_runtime"
down_revision = None
branch_labels = None
depends_on = None

SCHEMA = "agentscope"
SCOPE_FILTER = """
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid
"""


def scope_columns():
    return (
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
    )


def workspace_fk(table):
    return sa.ForeignKeyConstraint(
        ["workspace_id", "tenant_id"],
        ["public.workspace.id", "public.workspace.tenant_id"],
        name=f"fk_agent_{table}_workspace",
        ondelete="CASCADE",
    )


def run_fk(table):
    return sa.ForeignKeyConstraint(
        ["run_id", "tenant_id", "workspace_id"],
        [
            "agentscope.run.id",
            "agentscope.run.tenant_id",
            "agentscope.run.workspace_id",
        ],
        name=f"fk_agent_{table}_run",
        ondelete="CASCADE",
    )


def upgrade() -> None:
    op.execute("CREATE SCHEMA agentscope")
    op.create_table(
        "workflow",
        sa.Column("id", sa.Uuid(), primary_key=True),
        *scope_columns(),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("specification", JSONB(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        workspace_fk("workflow"),
        schema=SCHEMA,
    )
    op.create_index(
        "ix_agent_workflow_scope",
        "workflow",
        ["tenant_id", "workspace_id", "updated_at", "id"],
        schema=SCHEMA,
    )
    op.create_table(
        "run",
        sa.Column("id", sa.Uuid(), primary_key=True),
        *scope_columns(),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("definition_id", sa.Uuid(), nullable=False),
        sa.Column("request_id", sa.Uuid(), nullable=False),
        sa.Column("title", sa.String(80), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("snapshot", JSONB(), nullable=False),
        sa.Column("message", sa.String(16000), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("result", JSONB(), nullable=True),
        sa.Column("pending", JSONB(), nullable=False),
        sa.Column("checkpoint", JSONB(), nullable=True),
        sa.Column("response", JSONB(), nullable=True),
        sa.Column("gateway_key_encrypted", sa.String(), nullable=True),
        sa.Column("error_code", sa.String(48), nullable=True),
        sa.Column("event_sequence", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        workspace_fk("run"),
        sa.UniqueConstraint(
            "id", "tenant_id", "workspace_id", name="uq_agent_run_scope"
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "owner_id",
            "request_id",
            name="uq_agent_run_request",
        ),
        schema=SCHEMA,
    )
    op.create_index(
        "ix_agent_run_owner",
        "run",
        ["tenant_id", "workspace_id", "owner_id", "created_at", "id"],
        schema=SCHEMA,
    )
    op.create_table(
        "run_event",
        sa.Column("run_id", sa.Uuid(), primary_key=True),
        sa.Column("sequence", sa.Integer(), primary_key=True),
        *scope_columns(),
        sa.Column("kind", sa.String(32), nullable=False),
        sa.Column("data", JSONB(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        run_fk("event"),
        schema=SCHEMA,
    )
    op.create_table(
        "run_dispatch",
        sa.Column("run_id", sa.Uuid(), primary_key=True),
        *scope_columns(),
        sa.Column("available_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("lease_id", sa.Uuid(), nullable=True),
        run_fk("dispatch"),
        schema=SCHEMA,
    )
    op.create_index(
        "ix_agent_dispatch_due",
        "run_dispatch",
        ["available_at", "run_id"],
        schema=SCHEMA,
    )
    for table in ("workflow", "run", "run_event"):
        op.execute(f"ALTER TABLE agentscope.{table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE agentscope.{table} FORCE ROW LEVEL SECURITY")
        op.execute(
            f"CREATE POLICY workspace_isolation ON agentscope.{table} USING ({SCOPE_FILTER}) WITH CHECK ({SCOPE_FILTER})"
        )


def downgrade() -> None:
    for table in ("run_dispatch", "run_event", "run", "workflow"):
        op.drop_table(table, schema=SCHEMA)
    op.execute("DROP SCHEMA agentscope")
