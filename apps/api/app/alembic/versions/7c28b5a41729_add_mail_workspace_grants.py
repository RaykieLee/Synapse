"""Allow tenant administrators to grant Workspace access to a mailbox."""

import sqlalchemy as sa
from alembic import op

revision = "7c28b5a41729"
down_revision = "c25f244428d1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "mail_workspace_grant",
        sa.Column("account_id", sa.Uuid(), primary_key=True),
        sa.Column("workspace_id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("granted_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["account_id", "tenant_id"],
            ["mailaccount.id", "mailaccount.tenant_id"],
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            ondelete="CASCADE",
        ),
    )
    op.create_index(
        "ix_mail_workspace_grant_tenant_id", "mail_workspace_grant", ["tenant_id"]
    )
    op.execute("ALTER TABLE mail_workspace_grant ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE mail_workspace_grant FORCE ROW LEVEL SECURITY")
    scope = "tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid"
    op.execute(
        f"CREATE POLICY mail_workspace_grant_tenant ON mail_workspace_grant USING ({scope}) WITH CHECK ({scope})"
    )


def downgrade() -> None:
    op.drop_table("mail_workspace_grant")
