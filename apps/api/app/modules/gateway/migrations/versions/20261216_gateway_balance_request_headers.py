"""Split per-key balance query headers from model request headers.

Revision ID: gateway_balance_request_headers
Revises: gateway_provider_key_config
Create Date: 2026-12-16
"""

import sqlalchemy as sa
from alembic import op

revision = "gateway_balance_request_headers"
down_revision = "gateway_provider_key_config"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "provider_keys",
        sa.Column(
            "balance_request_headers_encrypted",
            sa.Text(),
            nullable=False,
            server_default="",
        ),
        schema="gateway",
    )
    op.execute(
        """
        UPDATE gateway.provider_keys
        SET balance_request_headers_encrypted = request_headers_encrypted
        """
    )


def downgrade() -> None:
    op.drop_column(
        "provider_keys",
        "balance_request_headers_encrypted",
        schema="gateway",
    )
