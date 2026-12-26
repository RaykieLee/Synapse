"""Persist each native chat submission intent before crossing the network."""

import sqlalchemy as sa
from alembic import op

revision = "agentscope_mail_submit_intent"
down_revision = "agentscope_mail_delivery_key"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "runtime_mail_run",
        sa.Column("submitted_at", sa.DateTime(timezone=True)),
        schema="agentscope",
    )


def downgrade() -> None:
    op.drop_column("runtime_mail_run", "submitted_at", schema="agentscope")
