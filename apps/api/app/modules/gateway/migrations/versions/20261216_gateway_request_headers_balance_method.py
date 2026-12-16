"""Add provider request header storage and balance query HTTP method.

Revision ID: gateway_request_headers_balance_method
Revises: gateway_api_key_resolver_rls
Create Date: 2026-12-16
"""

import sqlalchemy as sa
from alembic import op

revision = "gateway_request_headers_balance_method"
down_revision = "gateway_api_key_resolver_rls"
branch_labels = None
depends_on = None


def upgrade() -> None:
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
            "balance_method",
            sa.String(length=8),
            nullable=False,
            server_default="GET",
        ),
        schema="gateway",
    )


def downgrade() -> None:
    op.drop_column("providers", "balance_method", schema="gateway")
    op.drop_column("providers", "request_headers_encrypted", schema="gateway")
