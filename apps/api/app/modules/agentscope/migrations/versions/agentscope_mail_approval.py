"""Persist reply approval and SMTP outcomes."""

import sqlalchemy as sa
from alembic import op

revision = "agentscope_mail_approval"
down_revision = "agentscope_mail_execution"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "runtime_mail_run",
        sa.Column("decided_at", sa.DateTime(timezone=True)),
        schema="agentscope",
    )
    op.add_column(
        "runtime_mail_run", sa.Column("decided_by", sa.Uuid()), schema="agentscope"
    )
    op.add_column(
        "runtime_mail_run",
        sa.Column("outgoing_message_id", sa.String(450)),
        schema="agentscope",
    )


def downgrade() -> None:
    for column in ("outgoing_message_id", "decided_by", "decided_at"):
        op.drop_column("runtime_mail_run", column, schema="agentscope")
