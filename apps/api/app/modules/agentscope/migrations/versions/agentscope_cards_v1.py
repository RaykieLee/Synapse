"""Workspace-bound plan, form and detail cards."""

from alembic import op

revision = "agentscope_cards_v1"
down_revision = "agentscope_channel_epoch_v1"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""CREATE TABLE agentscope.runtime_card_bindings (
    id UUID PRIMARY KEY,
    tenant_id UUID NOT NULL,
    workspace_id UUID NOT NULL,
    channel_id UUID NOT NULL,
    card_codec_id VARCHAR(120) NOT NULL,
    binding_kind VARCHAR(16) NOT NULL CHECK (binding_kind IN ('plan', 'form', 'detail')),
    card_message_id VARCHAR(200) NOT NULL,
    external_bot_id VARCHAR(200) NOT NULL DEFAULT '',
    conversation_id VARCHAR(200) NOT NULL,
    recipient_id VARCHAR(200) NOT NULL DEFAULT '',
    session_id UUID NULL,
    session_key VARCHAR(128) NOT NULL DEFAULT '',

    plan_id UUID NULL,
    callback_profile_code VARCHAR(120) NULL,
    external_ref VARCHAR(200) NULL,
    entity_ref_json JSONB NULL,
    card_context_json JSONB NULL,
    state VARCHAR(16) NOT NULL DEFAULT 'pending'
        CHECK (state IN ('pending', 'done', 'expired', 'superseded')),
    supersedes_binding_id UUID NULL,
    idempotency_key VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT fk_card_binding_workspace
        FOREIGN KEY (workspace_id, tenant_id) REFERENCES public.workspace (id, tenant_id) ON DELETE CASCADE,
    CONSTRAINT fk_card_binding_channel
        FOREIGN KEY (channel_id, tenant_id, workspace_id)
        REFERENCES agentscope.runtime_channel (id, tenant_id, workspace_id) ON DELETE CASCADE,
    CONSTRAINT uq_card_binding_msg
        UNIQUE (tenant_id, workspace_id, channel_id, card_message_id),
    CONSTRAINT ck_card_binding_target
        CHECK (
            (binding_kind = 'plan' AND plan_id IS NOT NULL)
            OR (binding_kind = 'form' AND callback_profile_code IS NOT NULL AND external_ref IS NOT NULL)
            OR (binding_kind = 'detail')
        )
)""")
    op.execute(
        """CREATE INDEX ix_card_binding_plan ON agentscope.runtime_card_bindings (tenant_id, workspace_id, plan_id, updated_at DESC) WHERE plan_id IS NOT NULL"""
    )
    op.execute(
        """CREATE INDEX ix_card_binding_ext_ref ON agentscope.runtime_card_bindings (tenant_id, workspace_id, callback_profile_code, external_ref) WHERE external_ref IS NOT NULL"""
    )
    op.execute(
        """ALTER TABLE agentscope.runtime_card_bindings ENABLE ROW LEVEL SECURITY"""
    )
    op.execute(
        """ALTER TABLE agentscope.runtime_card_bindings FORCE ROW LEVEL SECURITY"""
    )
    op.execute("""CREATE POLICY workspace_isolation ON agentscope.runtime_card_bindings
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
       AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
            AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)""")
    op.execute("""CREATE TABLE agentscope.runtime_card_callback_profiles (
    id UUID PRIMARY KEY,
    tenant_id UUID NOT NULL,
    workspace_id UUID NOT NULL,
    profile_code VARCHAR(120) NOT NULL,
    display_name VARCHAR(120) NOT NULL DEFAULT '',
    card_sent_url VARCHAR(2000) NOT NULL DEFAULT '',
    card_action_url VARCHAR(2000) NOT NULL DEFAULT '',
    auth_mode VARCHAR(24) NOT NULL DEFAULT 'synapse_hmac'
        CHECK (auth_mode IN ('synapse_hmac', 'credential_bearer')),
    encrypted_secrets TEXT NOT NULL DEFAULT '{}',
    timeout_ms INTEGER NOT NULL DEFAULT 5000 CHECK (timeout_ms BETWEEN 500 AND 30000),
    enabled BOOLEAN NOT NULL DEFAULT true,
    revision INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT fk_card_cb_profile_workspace
        FOREIGN KEY (workspace_id, tenant_id) REFERENCES public.workspace (id, tenant_id) ON DELETE CASCADE,
    CONSTRAINT uq_card_cb_profile_code
        UNIQUE (tenant_id, workspace_id, profile_code)
)""")
    op.execute(
        """ALTER TABLE agentscope.runtime_card_callback_profiles ENABLE ROW LEVEL SECURITY"""
    )
    op.execute(
        """ALTER TABLE agentscope.runtime_card_callback_profiles FORCE ROW LEVEL SECURITY"""
    )
    op.execute("""CREATE POLICY workspace_isolation ON agentscope.runtime_card_callback_profiles
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
       AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
            AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)""")

    op.execute("""ALTER TABLE agentscope.runtime_card_bindings
      ADD COLUMN owner_user_id uuid NOT NULL, ADD COLUMN channel_revision integer NOT NULL,
      ADD COLUMN expires_at timestamptz NOT NULL,
      ADD CONSTRAINT card_plan_fk FOREIGN KEY(plan_id,tenant_id,workspace_id)
      REFERENCES agentscope.runtime_action_plans(id,tenant_id,workspace_id) ON DELETE CASCADE""")
    op.execute("""CREATE UNIQUE INDEX uq_card_click ON agentscope.runtime_card_bindings
      (tenant_id,workspace_id,channel_id,idempotency_key) WHERE idempotency_key<>''""")


def downgrade():
    op.drop_table("runtime_card_callback_profiles", schema="agentscope")
    op.drop_table("runtime_card_bindings", schema="agentscope")
