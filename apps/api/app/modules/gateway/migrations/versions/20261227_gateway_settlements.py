"""Retain single-use settlement records across UTC month boundaries."""

from alembic import op

revision = "gateway_budget_receipts"
down_revision = "gateway_monthly_budget"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""CREATE TABLE gateway.token_reservations (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL, key_id uuid NOT NULL REFERENCES gateway.api_keys(id) ON DELETE CASCADE,
        month varchar(7) NOT NULL, reserved bigint NOT NULL, actual bigint, created_at timestamptz NOT NULL DEFAULT now(),
        settled_at timestamptz, CHECK (reserved>0 AND actual>=0))""")
    op.execute("ALTER TABLE gateway.token_reservations ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE gateway.token_reservations FORCE ROW LEVEL SECURITY")
    op.execute("""CREATE POLICY token_scope ON gateway.token_reservations
        USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
        WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)""")


def downgrade():
    op.drop_table("token_reservations", schema="gateway")
