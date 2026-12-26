"""Track leases, private sessions, and proposed drafts for mail-triggered runs."""

import sqlalchemy as sa
from alembic import op

revision = "agentscope_mail_execution"
down_revision = "agentscope_mail_rule"
branch_labels = None
depends_on = None

COLUMNS = (
    sa.Column("lease_id", sa.Uuid()),
    sa.Column("lease_until", sa.DateTime(timezone=True)),
    sa.Column("next_attempt_at", sa.DateTime(timezone=True)),
    sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
    sa.Column("session_id", sa.Uuid()),
    sa.Column("runtime_reply_id", sa.String(128)),
    sa.Column("thread_message_id", sa.String(998)),
    sa.Column("thread_sender", sa.String(320)),
    sa.Column("draft_body", sa.String()),
)


def upgrade() -> None:
    for column in COLUMNS:
        op.add_column("runtime_mail_run", column, schema="agentscope")


def downgrade() -> None:
    for column in reversed(COLUMNS):
        op.drop_column("runtime_mail_run", column.name, schema="agentscope")
