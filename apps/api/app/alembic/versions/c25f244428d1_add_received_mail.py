"""Create tenant-isolated IMAP synchronization and received mail tables."""

import sqlalchemy as sa
from alembic import op

revision = "c25f244428d1"
down_revision = "2cd55b71cc40"
branch_labels = None
depends_on = None

TABLE_INDEXES = {
    "mail_receive_state": ("tenant_id",),
    "received_mail": ("tenant_id", "account_id", "received_at"),
    "received_mail_attachment": ("tenant_id", "mail_id"),
    "mail_sync_record": ("tenant_id", "account_id", "recorded_at"),
}


def _account_fk() -> sa.ForeignKeyConstraint:
    return sa.ForeignKeyConstraint(
        ["account_id", "tenant_id"],
        ["mailaccount.id", "mailaccount.tenant_id"],
        ondelete="CASCADE",
    )


def upgrade() -> None:
    op.create_table(
        "mail_receive_state",
        sa.Column("account_id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("mailbox_key", sa.String(64), nullable=False),
        sa.Column("uidvalidity", sa.BigInteger()),
        sa.Column("last_uid", sa.BigInteger(), nullable=False),
        sa.Column("historical_through_uid", sa.BigInteger(), nullable=False),
        sa.Column("lease_id", sa.Uuid()),
        sa.Column("lease_until", sa.DateTime(timezone=True)),
        sa.Column("next_attempt_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("status", sa.String(24), nullable=False),
        sa.Column("last_synced_at", sa.DateTime(timezone=True)),
        _account_fk(),
    )
    op.create_table(
        "received_mail",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("account_id", sa.Uuid(), nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("mailbox_key", sa.String(64), nullable=False),
        sa.Column("uidvalidity", sa.BigInteger(), nullable=False),
        sa.Column("uid", sa.BigInteger(), nullable=False),
        sa.Column("historical", sa.Boolean(), nullable=False),
        sa.Column("received_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("message_id", sa.String(998)),
        sa.Column("in_reply_to", sa.String(998)),
        sa.Column("references", sa.String(4096)),
        sa.Column("sender", sa.String(320), nullable=False),
        sa.Column("recipients", sa.String(4096), nullable=False),
        sa.Column("subject", sa.String(998), nullable=False),
        sa.Column("body", sa.String(), nullable=False),
        sa.Column("automatic", sa.Boolean(), nullable=False),
        sa.Column("read", sa.Boolean(), nullable=False),
        sa.Column("starred", sa.Boolean(), nullable=False),
        sa.Column("archived", sa.Boolean(), nullable=False),
        sa.Column("deleted", sa.Boolean(), nullable=False),
        sa.UniqueConstraint("account_id", "mailbox_key", "uidvalidity", "uid"),
        sa.UniqueConstraint("id", "tenant_id"),
        _account_fk(),
    )
    op.create_table(
        "received_mail_attachment",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("mail_id", sa.Uuid(), nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("filename", sa.String(255), nullable=False),
        sa.Column("content_type", sa.String(127), nullable=False),
        sa.Column("content", sa.LargeBinary(), nullable=False),
        sa.ForeignKeyConstraint(
            ["mail_id", "tenant_id"],
            ["received_mail.id", "received_mail.tenant_id"],
            ondelete="CASCADE",
        ),
    )
    op.create_table(
        "mail_sync_record",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("account_id", sa.Uuid(), nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("status", sa.String(24), nullable=False),
        sa.Column("imported", sa.Integer(), nullable=False),
        sa.Column("skipped", sa.Integer(), nullable=False),
        _account_fk(),
    )
    for table, columns in TABLE_INDEXES.items():
        for column in columns:
            op.create_index(f"ix_{table}_{column}", table, [column])
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        tenant = "tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid"
        op.execute(
            f"CREATE POLICY {table}_tenant ON {table} USING ({tenant}) WITH CHECK ({tenant})"
        )


def downgrade() -> None:
    for table in reversed(TABLE_INDEXES):
        op.drop_table(table)
