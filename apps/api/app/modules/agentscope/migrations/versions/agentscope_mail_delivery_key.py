"""Deduplicate repeated SMTP delivery for each rule and original message identity."""

import sqlalchemy as sa
from alembic import op

revision = "agentscope_mail_delivery_key"
down_revision = "agentscope_mail_approval"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "runtime_mail_run",
        sa.Column("delivery_key", sa.String(64)),
        schema="agentscope",
    )
    op.execute("ALTER TABLE agentscope.runtime_mail_run DISABLE ROW LEVEL SECURITY")
    op.execute(
        "UPDATE agentscope.runtime_mail_run SET delivery_key = replace(mail_id::text, '-', '')"
    )
    op.execute("ALTER TABLE agentscope.runtime_mail_run ENABLE ROW LEVEL SECURITY")
    op.alter_column(
        "runtime_mail_run", "delivery_key", nullable=False, schema="agentscope"
    )
    op.create_unique_constraint(
        "uq_runtime_mail_delivery_key",
        "runtime_mail_run",
        ["rule_id", "delivery_key"],
        schema="agentscope",
    )


def downgrade() -> None:
    op.drop_constraint(
        "uq_runtime_mail_delivery_key",
        "runtime_mail_run",
        schema="agentscope",
        type_="unique",
    )
    op.drop_column("runtime_mail_run", "delivery_key", schema="agentscope")
