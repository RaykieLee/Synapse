"""Persist Workspace mail rules and run snapshots."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "agentscope_mail_rule"
down_revision = "agentscope_p7_knowledge_rerank"
branch_labels = None
depends_on = None
SCHEMA = "agentscope"


def upgrade() -> None:
    op.create_table(
        "runtime_mail_rule",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("agent_id", sa.Uuid(), nullable=False),
        sa.Column("account_id", sa.Uuid(), nullable=False),
        sa.Column("owner_user_id", sa.Uuid(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "config_json", sa.JSON().with_variant(JSONB(), "postgresql"), nullable=False
        ),
        sa.ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["public.workspace.id", "public.workspace.tenant_id"],
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint("id", "tenant_id", "workspace_id"),
        schema=SCHEMA,
    )
    op.create_table(
        "runtime_mail_run",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("rule_id", sa.Uuid(), nullable=False),
        sa.Column("agent_id", sa.Uuid(), nullable=False),
        sa.Column("account_id", sa.Uuid(), nullable=False),
        sa.Column("mail_id", sa.Uuid(), nullable=False),
        sa.Column("owner_user_id", sa.Uuid(), nullable=False),
        sa.Column("rule_version", sa.Integer(), nullable=False),
        sa.Column(
            "snapshot_json",
            sa.JSON().with_variant(JSONB(), "postgresql"),
            nullable=False,
        ),
        sa.Column("status", sa.String(24), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["rule_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_mail_rule.id",
                "agentscope.runtime_mail_rule.tenant_id",
                "agentscope.runtime_mail_rule.workspace_id",
            ],
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint("rule_id", "mail_id"),
        schema=SCHEMA,
    )
    for table, columns in (
        ("runtime_mail_rule", ["tenant_id", "workspace_id", "account_id", "enabled"]),
        ("runtime_mail_run", ["tenant_id", "workspace_id", "rule_id", "created_at"]),
    ):
        op.create_index(f"ix_{table}_scope", table, columns, schema=SCHEMA)
        name = f"{SCHEMA}.{table}"
        op.execute(f"ALTER TABLE {name} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {name} FORCE ROW LEVEL SECURITY")
        predicate = " AND ".join(
            f"{key} = nullif(current_setting('app.{key}', true), '')::uuid"
            for key in ("tenant_id", "workspace_id")
        )
        op.execute(
            f"CREATE POLICY workspace_isolation ON {name} USING ({predicate}) WITH CHECK ({predicate})"
        )


def downgrade() -> None:
    op.drop_table("runtime_mail_run", schema=SCHEMA)
    op.drop_table("runtime_mail_rule", schema=SCHEMA)
