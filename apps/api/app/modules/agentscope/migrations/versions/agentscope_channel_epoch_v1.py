"""Persist the gateway fencing watermark separately from configuration."""

from alembic import op

revision = "agentscope_channel_epoch_v1"
down_revision = "agentscope_notifications_v1"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""ALTER TABLE agentscope.runtime_channel
      ADD COLUMN transport_mode varchar(16) NOT NULL DEFAULT 'webhook' CHECK (transport_mode IN ('webhook','gateway')),
      ADD COLUMN lease_epoch bigint NOT NULL DEFAULT 0,
      ADD COLUMN lease_owner varchar(128) NOT NULL DEFAULT '',
      ADD COLUMN heartbeat_at timestamptz,
      ADD COLUMN config_json jsonb NOT NULL DEFAULT '{}'::jsonb""")


def downgrade():
    op.execute("""ALTER TABLE agentscope.runtime_channel DROP COLUMN config_json,
       DROP COLUMN heartbeat_at,DROP COLUMN lease_owner,DROP COLUMN lease_epoch,DROP COLUMN transport_mode""")
