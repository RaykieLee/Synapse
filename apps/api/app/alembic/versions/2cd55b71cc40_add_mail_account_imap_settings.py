"""Add dormant IMAP configuration to the tenant-scoped mail account."""

import sqlalchemy as sa
from alembic import op

revision = "2cd55b71cc40"
down_revision = "f0d7c2b9e4a6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "mailaccount",
        sa.Column(
            "imap_enabled", sa.Boolean(), nullable=False, server_default=sa.false()
        ),
    )
    op.add_column("mailaccount", sa.Column("imap_host", sa.String(255)))
    op.add_column(
        "mailaccount",
        sa.Column("imap_port", sa.Integer(), nullable=False, server_default="993"),
    )
    op.add_column(
        "mailaccount",
        sa.Column(
            "imap_tls_mode", sa.String(10), nullable=False, server_default="implicit"
        ),
    )
    op.add_column("mailaccount", sa.Column("imap_username", sa.String(255)))
    op.add_column("mailaccount", sa.Column("imap_password_encrypted", sa.String(3000)))
    op.create_check_constraint(
        "ck_mailaccount_imap_connection",
        "mailaccount",
        "imap_port BETWEEN 1 AND 65535 AND imap_tls_mode IN ('implicit', 'starttls') "
        "AND (NOT imap_enabled OR (imap_host IS NOT NULL AND imap_username IS NOT NULL "
        "AND imap_password_encrypted IS NOT NULL))",
    )


def downgrade() -> None:
    op.drop_constraint("ck_mailaccount_imap_connection", "mailaccount", type_="check")
    op.drop_column("mailaccount", "imap_password_encrypted")
    op.drop_column("mailaccount", "imap_username")
    op.drop_column("mailaccount", "imap_tls_mode")
    op.drop_column("mailaccount", "imap_port")
    op.drop_column("mailaccount", "imap_host")
    op.drop_column("mailaccount", "imap_enabled")
