"""Move provider request header and balance settings to each provider key.

Revision ID: gateway_provider_key_config
Revises: gateway_headers_balance_method
Create Date: 2026-12-16
"""

import sqlalchemy as sa
from alembic import op

revision = "gateway_provider_key_config"
down_revision = "gateway_headers_balance_method"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "provider_keys",
        sa.Column(
            "request_headers_encrypted",
            sa.Text(),
            nullable=False,
            server_default="",
        ),
        schema="gateway",
    )
    op.add_column(
        "provider_keys",
        sa.Column(
            "balance_url",
            sa.String(length=500),
            nullable=False,
            server_default="",
        ),
        schema="gateway",
    )
    op.add_column(
        "provider_keys",
        sa.Column(
            "balance_path",
            sa.String(length=200),
            nullable=False,
            server_default="",
        ),
        schema="gateway",
    )
    op.add_column(
        "provider_keys",
        sa.Column(
            "balance_method",
            sa.String(length=8),
            nullable=False,
            server_default="GET",
        ),
        schema="gateway",
    )
    op.add_column(
        "provider_keys",
        sa.Column(
            "balance_token_encrypted",
            sa.Text(),
            nullable=False,
            server_default="",
        ),
        schema="gateway",
    )
    op.add_column(
        "provider_keys",
        sa.Column(
            "balance_token_masked",
            sa.String(length=64),
            nullable=False,
            server_default="",
        ),
        schema="gateway",
    )
    op.add_column(
        "provider_keys",
        sa.Column("low_balance_threshold", sa.Float(), nullable=True),
        schema="gateway",
    )

    op.execute(
        """
        UPDATE gateway.provider_keys AS pk
        SET request_headers_encrypted = p.request_headers_encrypted,
            balance_url = p.balance_url,
            balance_path = p.balance_path,
            balance_method = p.balance_method,
            balance_token_encrypted = p.balance_token_encrypted,
            balance_token_masked = p.balance_token_masked,
            low_balance_threshold = p.low_balance_threshold
        FROM gateway.providers AS p
        WHERE pk.provider_id = p.id
        """
    )

    op.drop_column("providers", "low_balance_threshold", schema="gateway")
    op.drop_column("providers", "balance_token_masked", schema="gateway")
    op.drop_column("providers", "balance_token_encrypted", schema="gateway")
    op.drop_column("providers", "balance_method", schema="gateway")
    op.drop_column("providers", "balance_path", schema="gateway")
    op.drop_column("providers", "balance_url", schema="gateway")
    op.drop_column("providers", "request_headers_encrypted", schema="gateway")


def downgrade() -> None:
    op.add_column(
        "providers",
        sa.Column(
            "request_headers_encrypted",
            sa.Text(),
            nullable=False,
            server_default="",
        ),
        schema="gateway",
    )
    op.add_column(
        "providers",
        sa.Column(
            "balance_url",
            sa.String(length=500),
            nullable=False,
            server_default="",
        ),
        schema="gateway",
    )
    op.add_column(
        "providers",
        sa.Column(
            "balance_path",
            sa.String(length=200),
            nullable=False,
            server_default="",
        ),
        schema="gateway",
    )
    op.add_column(
        "providers",
        sa.Column(
            "balance_method",
            sa.String(length=8),
            nullable=False,
            server_default="GET",
        ),
        schema="gateway",
    )
    op.add_column(
        "providers",
        sa.Column(
            "balance_token_encrypted",
            sa.Text(),
            nullable=False,
            server_default="",
        ),
        schema="gateway",
    )
    op.add_column(
        "providers",
        sa.Column(
            "balance_token_masked",
            sa.String(length=64),
            nullable=False,
            server_default="",
        ),
        schema="gateway",
    )
    op.add_column(
        "providers",
        sa.Column("low_balance_threshold", sa.Float(), nullable=True),
        schema="gateway",
    )

    op.execute(
        """
        UPDATE gateway.providers AS p
        SET request_headers_encrypted = first_key.request_headers_encrypted,
            balance_url = first_key.balance_url,
            balance_path = first_key.balance_path,
            balance_method = first_key.balance_method,
            balance_token_encrypted = first_key.balance_token_encrypted,
            balance_token_masked = first_key.balance_token_masked,
            low_balance_threshold = first_key.low_balance_threshold
        FROM (
            SELECT DISTINCT ON (provider_id)
                provider_id,
                request_headers_encrypted,
                balance_url,
                balance_path,
                balance_method,
                balance_token_encrypted,
                balance_token_masked,
                low_balance_threshold
            FROM gateway.provider_keys
            ORDER BY provider_id, position ASC, id ASC
        ) AS first_key
        WHERE p.id = first_key.provider_id
        """
    )

    op.drop_column("provider_keys", "low_balance_threshold", schema="gateway")
    op.drop_column("provider_keys", "balance_token_masked", schema="gateway")
    op.drop_column("provider_keys", "balance_token_encrypted", schema="gateway")
    op.drop_column("provider_keys", "balance_method", schema="gateway")
    op.drop_column("provider_keys", "balance_path", schema="gateway")
    op.drop_column("provider_keys", "balance_url", schema="gateway")
    op.drop_column("provider_keys", "request_headers_encrypted", schema="gateway")
