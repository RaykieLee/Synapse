"""Add cron and private session bindings to existing RLS-protected tables."""

import sqlalchemy as sa
from alembic import op

revision = "agentscope_p4_cron"
down_revision = "agentscope_p1_native_rag"
branch_labels = None
depends_on = None

SCHEMA = "agentscope"


def upgrade() -> None:
    op.add_column(
        "runtime_schedule", sa.Column("cron_expr", sa.String(120)), schema=SCHEMA
    )
    op.add_column(
        "runtime_schedule",
        sa.Column("timezone", sa.String(128), nullable=False, server_default="UTC"),
        schema=SCHEMA,
    )
    op.add_column(
        "runtime_schedule",
        sa.Column(
            "session_mode", sa.String(16), nullable=False, server_default="stateless"
        ),
        schema=SCHEMA,
    )
    op.add_column(
        "runtime_schedule", sa.Column("bound_session_id", sa.Uuid()), schema=SCHEMA
    )
    op.add_column(
        "runtime_schedule_dispatch", sa.Column("session_id", sa.Uuid()), schema=SCHEMA
    )
    op.create_check_constraint(
        "ck_runtime_schedule_session_mode",
        "runtime_schedule",
        "session_mode IN ('stateful', 'stateless') AND (session_mode = 'stateful' OR bound_session_id IS NULL)",
        schema=SCHEMA,
    )


def downgrade() -> None:
    op.drop_constraint(
        "ck_runtime_schedule_session_mode",
        "runtime_schedule",
        type_="check",
        schema=SCHEMA,
    )
    op.drop_column("runtime_schedule_dispatch", "session_id", schema=SCHEMA)
    for column in ("bound_session_id", "session_mode", "timezone", "cron_expr"):
        op.drop_column("runtime_schedule", column, schema=SCHEMA)
