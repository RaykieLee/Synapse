"""Atomic UTC monthly token reservations per API key."""

from alembic import op

revision = "gateway_monthly_budget"
down_revision = "gateway_trace_observability"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""ALTER TABLE gateway.api_keys
        ADD COLUMN token_quota_monthly bigint CHECK (token_quota_monthly>=0),
        ADD COLUMN budget_month varchar(7) NOT NULL DEFAULT '',
        ADD COLUMN reserved_monthly bigint NOT NULL DEFAULT 0 CHECK (reserved_monthly>=0)""")
    op.execute(
        "UPDATE gateway.api_keys SET token_quota_monthly=1000000 WHERE key_prefix='syn-notify'"
    )


def downgrade():
    op.execute(
        "ALTER TABLE gateway.api_keys DROP COLUMN reserved_monthly,DROP COLUMN budget_month,DROP COLUMN token_quota_monthly"
    )
