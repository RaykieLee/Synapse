"""Workspace isolated notification queue and delivery leases."""

from alembic import op

revision = "agentscope_notifications_v1"
down_revision = "agentscope_plans_v1"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""CREATE TABLE agentscope.runtime_notification_jobs (
    id                      UUID PRIMARY KEY,
    tenant_id               UUID NOT NULL,
    workspace_id            UUID NOT NULL,
    agent_id                UUID NOT NULL,
    pack_id                 VARCHAR(120) NOT NULL,
    pack_version            VARCHAR(64)  NOT NULL,
    event_id                VARCHAR(128) NOT NULL,
    context_user_id         VARCHAR(128) NOT NULL DEFAULT '',
    context_channel_id      VARCHAR(128) NOT NULL DEFAULT '',
    context_channel_bot_id  VARCHAR(128) NOT NULL DEFAULT '',
    notification_kind       VARCHAR(64)  NOT NULL,
    event_schema_version    INTEGER      NOT NULL DEFAULT 1,
    event_json              JSONB        NOT NULL,
    fallback_text           TEXT         NOT NULL,
    rule_json               JSONB        NOT NULL,
    rule_sha256             VARCHAR(64)  NOT NULL,
    template_sha256         VARCHAR(64)  NOT NULL DEFAULT '',
    priority                INTEGER      NOT NULL DEFAULT 50,
    deadline_at             TIMESTAMPTZ  NOT NULL,
    status                  VARCHAR(32)  NOT NULL DEFAULT 'waiting',
    lease_owner             VARCHAR(128) NOT NULL DEFAULT '',
    lease_until             TIMESTAMPTZ,
    result_text             TEXT,
    result_source           VARCHAR(32)  NOT NULL DEFAULT '',
    gateway_request_id      VARCHAR(64),
    trace_id                VARCHAR(64),
    model_name              VARCHAR(160) NOT NULL DEFAULT '',
    input_tokens            INTEGER      NOT NULL DEFAULT 0,
    output_tokens           INTEGER      NOT NULL DEFAULT 0,
    latency_ms              INTEGER      NOT NULL DEFAULT 0,
    error_code              VARCHAR(512) NOT NULL DEFAULT '',
    created_at              TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ  NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_runtime_notif_jobs_workspace
        FOREIGN KEY (workspace_id, tenant_id) REFERENCES public.workspace(id, tenant_id) ON DELETE CASCADE,
    CONSTRAINT uq_runtime_notif_jobs_scope_id
        UNIQUE (id, tenant_id, workspace_id),
    CONSTRAINT uq_runtime_notif_jobs_event
        UNIQUE (tenant_id, workspace_id, event_id)
)""")
    op.execute("""CREATE INDEX ix_runtime_notif_jobs_claim
    ON agentscope.runtime_notification_jobs (status, priority DESC, created_at ASC)
    WHERE status IN ('waiting', 'running')""")
    op.execute("""CREATE INDEX ix_runtime_notif_jobs_deadline
    ON agentscope.runtime_notification_jobs (status, deadline_at)
    WHERE status IN ('waiting', 'running')""")
    op.execute(
        """ALTER TABLE agentscope.runtime_notification_jobs ENABLE ROW LEVEL SECURITY"""
    )
    op.execute(
        """ALTER TABLE agentscope.runtime_notification_jobs FORCE ROW LEVEL SECURITY"""
    )
    op.execute("""CREATE POLICY runtime_notif_jobs_ws_isolation ON agentscope.runtime_notification_jobs
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
       AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
       AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)""")
    op.execute("""CREATE TABLE agentscope.runtime_notification_deliveries (
    id                      UUID PRIMARY KEY,
    tenant_id               UUID NOT NULL,
    workspace_id            UUID NOT NULL,
    job_id                  UUID NOT NULL,
    delivery_id             VARCHAR(64)  NOT NULL,
    event_id                VARCHAR(128) NOT NULL,
    recipient_user_id       VARCHAR(128) NOT NULL,
    session_id              UUID,
    session_key             VARCHAR(128) NOT NULL DEFAULT '',
    notification_kind       VARCHAR(64)  NOT NULL,
    severity                VARCHAR(16)  NOT NULL DEFAULT 'normal',
    channel_id              VARCHAR(128) NOT NULL DEFAULT '',
    channel_bot_id          VARCHAR(128) NOT NULL DEFAULT '',
    idempotency_key         VARCHAR(255) NOT NULL,
    source_sequence         BIGINT       NOT NULL DEFAULT 0,
    priority                INTEGER      NOT NULL DEFAULT 50,
    status                  VARCHAR(32)  NOT NULL DEFAULT 'pending',
    attempts                INTEGER      NOT NULL DEFAULT 0,
    lease_owner             VARCHAR(128) NOT NULL DEFAULT '',
    lease_until             TIMESTAMPTZ,
    next_attempt_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    last_error              VARCHAR(512) NOT NULL DEFAULT '',
    result_json             JSONB        NOT NULL DEFAULT '{}'::jsonb,
    context_recorded        BOOLEAN      NOT NULL DEFAULT FALSE,
    created_at              TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ  NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_runtime_notif_deliveries_workspace
        FOREIGN KEY (workspace_id, tenant_id) REFERENCES public.workspace(id, tenant_id) ON DELETE CASCADE,
    CONSTRAINT fk_runtime_notif_deliveries_job
        FOREIGN KEY (job_id, tenant_id, workspace_id)
        REFERENCES agentscope.runtime_notification_jobs(id, tenant_id, workspace_id) ON DELETE CASCADE,
    CONSTRAINT uq_runtime_notif_deliveries_id
        UNIQUE (tenant_id, workspace_id, delivery_id),
    CONSTRAINT uq_runtime_notif_deliveries_idempotency
        UNIQUE (tenant_id, workspace_id, idempotency_key)
)""")
    op.execute("""CREATE INDEX ix_runtime_notif_deliveries_recipient_order
    ON agentscope.runtime_notification_deliveries (tenant_id, workspace_id, recipient_user_id, source_sequence, id)
    WHERE status <> 'sent'""")
    op.execute("""CREATE INDEX ix_runtime_notif_deliveries_claim
    ON agentscope.runtime_notification_deliveries (status, next_attempt_at, priority DESC)
    WHERE status IN ('pending', 'sending')""")
    op.execute(
        """ALTER TABLE agentscope.runtime_notification_deliveries ENABLE ROW LEVEL SECURITY"""
    )
    op.execute(
        """ALTER TABLE agentscope.runtime_notification_deliveries FORCE ROW LEVEL SECURITY"""
    )
    op.execute("""CREATE POLICY runtime_notif_deliveries_ws_isolation ON agentscope.runtime_notification_deliveries
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
       AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
       AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)""")
    op.execute("""CREATE TABLE agentscope.runtime_notification_leases (
    tenant_id               UUID NOT NULL,
    workspace_id            UUID NOT NULL,
    lease_key               VARCHAR(64)  NOT NULL,
    owner                   VARCHAR(128) NOT NULL,
    lease_until             TIMESTAMPTZ  NOT NULL,
    updated_at              TIMESTAMPTZ  NOT NULL DEFAULT NOW(),

    PRIMARY KEY (tenant_id, workspace_id, lease_key),
    CONSTRAINT fk_runtime_notif_leases_workspace
        FOREIGN KEY (workspace_id, tenant_id) REFERENCES public.workspace(id, tenant_id) ON DELETE CASCADE
)""")
    op.execute(
        """ALTER TABLE agentscope.runtime_notification_leases ENABLE ROW LEVEL SECURITY"""
    )
    op.execute(
        """ALTER TABLE agentscope.runtime_notification_leases FORCE ROW LEVEL SECURITY"""
    )
    op.execute("""CREATE POLICY runtime_notif_leases_ws_isolation ON agentscope.runtime_notification_leases
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
       AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
       AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)""")


def downgrade():
    for table in ("deliveries", "jobs", "leases"):
        op.drop_table("runtime_notification_" + table, schema="agentscope")
