"""Scoped plan storage."""

from alembic import op

revision = "agentscope_plans_v1"
down_revision = "agentscope_plugins_v1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""CREATE TABLE agentscope.runtime_action_plans (
    id                      uuid PRIMARY KEY,
    tenant_id               uuid NOT NULL,
    workspace_id            uuid NOT NULL,
    owner_user_id           uuid NOT NULL,
    agent_id                uuid NOT NULL,
    session_id              uuid NULL,
    session_key             varchar(128) NOT NULL,
    conversation_id         varchar(128) NOT NULL,
    snapshot_id             varchar(80) NOT NULL,
    plan_sha256             char(64) NOT NULL,
    confirmation_code       varchar(16) NOT NULL,
    state                   varchar(24) NOT NULL DEFAULT 'awaiting_confirmation',
    mcp_service             varchar(80) NOT NULL DEFAULT '',
    prepare_tool            varchar(120) NOT NULL DEFAULT '',
    prepare_params_json     jsonb NOT NULL DEFAULT '{}'::jsonb,
    actions_json            jsonb NOT NULL,
    presentation_json       jsonb NOT NULL,
    inline_detail_json      jsonb NULL,
    public_replacements_json jsonb NOT NULL DEFAULT '{}'::jsonb,
    attachment_ref          varchar(32) NOT NULL DEFAULT '',
    source_turn_id          varchar(128) NOT NULL,
    confirmed_turn_id       varchar(128) NULL,
    confirmation_message_id varchar(128) NULL,
    card_binding_id         uuid NULL,
    card_channel_id         uuid NULL,
    prepare_request_id      char(64) NOT NULL,
    blocked_request_pending boolean NOT NULL DEFAULT false,
    blocked_request_summary varchar(80) NOT NULL DEFAULT '',
    expires_at              timestamptz NOT NULL,
    created_at              timestamptz NOT NULL DEFAULT now(),
    updated_at              timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT fk_action_plans_workspace
        FOREIGN KEY (workspace_id, tenant_id)
        REFERENCES public.workspace (id, tenant_id) ON DELETE CASCADE,
    CONSTRAINT uq_action_plans_scope_identity
        UNIQUE (id, tenant_id, workspace_id),
    CONSTRAINT uq_action_plans_snapshot
        UNIQUE (tenant_id, workspace_id, snapshot_id),
    CONSTRAINT uq_action_plans_confirm_code
        UNIQUE (tenant_id, workspace_id, confirmation_code),
    CONSTRAINT uq_action_plans_prepare_req
        UNIQUE (tenant_id, workspace_id, prepare_request_id),
    CONSTRAINT ck_action_plans_state
        CHECK (state IN ('pending','awaiting_confirmation','confirmed','executing','succeeded','failed','unknown','cancelled','expired','amended_replaced')),
    CONSTRAINT ck_action_plans_expiry
        CHECK (expires_at > created_at AND expires_at <= created_at + interval '24 hours')
)""")
    op.execute("""CREATE INDEX ix_action_plans_owner_state
    ON agentscope.runtime_action_plans (tenant_id, workspace_id, owner_user_id, conversation_id, state, updated_at DESC)""")
    op.execute("""CREATE INDEX ix_action_plans_card_binding
    ON agentscope.runtime_action_plans (tenant_id, workspace_id, card_binding_id)
    WHERE card_binding_id IS NOT NULL""")
    op.execute(
        """ALTER TABLE agentscope.runtime_action_plans ENABLE ROW LEVEL SECURITY"""
    )
    op.execute(
        """ALTER TABLE agentscope.runtime_action_plans FORCE ROW LEVEL SECURITY"""
    )
    op.execute("""CREATE POLICY workspace_isolation ON agentscope.runtime_action_plans
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
       AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
            AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)""")
    op.execute("""CREATE TABLE agentscope.runtime_action_plan_pointers (
    id              uuid PRIMARY KEY,
    tenant_id       uuid NOT NULL,
    workspace_id    uuid NOT NULL,
    owner_user_id   uuid NOT NULL,
    conversation_id varchar(128) NOT NULL,
    current_plan_id uuid NULL,
    updated_at      timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT fk_plan_pointers_workspace
        FOREIGN KEY (workspace_id, tenant_id)
        REFERENCES public.workspace (id, tenant_id) ON DELETE CASCADE,
    CONSTRAINT fk_plan_pointers_current_plan
        FOREIGN KEY (current_plan_id, tenant_id, workspace_id)
        REFERENCES agentscope.runtime_action_plans (id, tenant_id, workspace_id) ON DELETE SET NULL (current_plan_id),
    CONSTRAINT uq_plan_pointers_owner
        UNIQUE (tenant_id, workspace_id, owner_user_id, conversation_id)
)""")
    op.execute(
        """ALTER TABLE agentscope.runtime_action_plan_pointers ENABLE ROW LEVEL SECURITY"""
    )
    op.execute(
        """ALTER TABLE agentscope.runtime_action_plan_pointers FORCE ROW LEVEL SECURITY"""
    )
    op.execute("""CREATE POLICY workspace_isolation ON agentscope.runtime_action_plan_pointers
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
       AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
            AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)""")
    op.execute("""CREATE TABLE agentscope.runtime_execution_grants (
    id                   uuid PRIMARY KEY,
    tenant_id            uuid NOT NULL,
    workspace_id         uuid NOT NULL,
    plan_id              uuid NOT NULL,
    snapshot_id          varchar(80) NOT NULL,
    plan_sha256          char(64) NOT NULL,
    owner_user_id        uuid NOT NULL,
    conversation_id      varchar(128) NOT NULL,
    ticket_hmac_sha256   char(64) NOT NULL,
    signing_key_version  varchar(16) NOT NULL DEFAULT 'v1',
    ticket_state         varchar(16) NOT NULL DEFAULT 'issued',
    execution_request_id varchar(128) NOT NULL,
    result_json          jsonb NULL,
    consumed_at          timestamptz NULL,
    expires_at           timestamptz NOT NULL,
    created_at           timestamptz NOT NULL DEFAULT now(),
    updated_at           timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT fk_exec_grants_workspace
        FOREIGN KEY (workspace_id, tenant_id)
        REFERENCES public.workspace (id, tenant_id) ON DELETE CASCADE,
    CONSTRAINT fk_exec_grants_plan
        FOREIGN KEY (plan_id, tenant_id, workspace_id)
        REFERENCES agentscope.runtime_action_plans (id, tenant_id, workspace_id) ON DELETE CASCADE,
    CONSTRAINT uq_exec_grants_plan
        UNIQUE (tenant_id, workspace_id, plan_id),
    CONSTRAINT uq_exec_grants_exec_req
        UNIQUE (tenant_id, workspace_id, execution_request_id),
    CONSTRAINT ck_exec_grants_state
        CHECK (ticket_state IN ('issued', 'claimed', 'voided'))
)""")
    op.execute("""CREATE INDEX ix_exec_grants_lookup
    ON agentscope.runtime_execution_grants (tenant_id, workspace_id, ticket_state, expires_at)""")
    op.execute(
        """ALTER TABLE agentscope.runtime_execution_grants ENABLE ROW LEVEL SECURITY"""
    )
    op.execute(
        """ALTER TABLE agentscope.runtime_execution_grants FORCE ROW LEVEL SECURITY"""
    )
    op.execute("""CREATE POLICY workspace_isolation ON agentscope.runtime_execution_grants
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
       AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
            AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)""")


def downgrade() -> None:
    op.drop_table("runtime_execution_grants", schema="agentscope")
    op.drop_table("runtime_action_plan_pointers", schema="agentscope")
    op.drop_table("runtime_action_plans", schema="agentscope")
