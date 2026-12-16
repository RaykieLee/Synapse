"""Allow the gateway API key resolver to read keys under forced RLS.

Revision ID: gateway_api_key_resolver_rls
Revises: 20261206_gateway_baseline_rls
Create Date: 2026-12-16
"""

from alembic import op
from sqlalchemy import text

revision = "gateway_api_key_resolver_rls"
down_revision = "20261206_gateway_baseline_rls"
branch_labels = None
depends_on = None


def _resolver_owner() -> str:
    return op.get_bind().execute(
        text(
            """
            SELECT pg_get_userbyid(p.proowner)
            FROM pg_proc AS p
            JOIN pg_namespace AS n ON n.oid = p.pronamespace
            WHERE n.nspname = 'gateway'
              AND p.proname = 'resolve_api_key_tenant'
            """
        )
    ).scalar_one()


def upgrade() -> None:
    owner = _resolver_owner().replace('"', '""')
    op.execute(
        "DROP POLICY IF EXISTS gateway_api_keys_resolver_owner ON gateway.api_keys"
    )
    op.execute(
        f"""
        CREATE POLICY gateway_api_keys_resolver_owner
        ON gateway.api_keys
        FOR SELECT
        TO "{owner}"
        USING (true)
        """
    )


def downgrade() -> None:
    op.execute(
        "DROP POLICY IF EXISTS gateway_api_keys_resolver_owner ON gateway.api_keys"
    )
