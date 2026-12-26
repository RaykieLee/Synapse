"""Workspace plugin registry and tenant catalog."""

from alembic import op

revision = "agentscope_plugins_v1"
down_revision = "agentscope_mail_submit_intent"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""CREATE TABLE agentscope.plugin_artifact (
    id                 uuid PRIMARY KEY,
    tenant_id          uuid NOT NULL,
    workspace_id       uuid NOT NULL,
    plugin_id          varchar(96) NOT NULL,
    plugin_type        varchar(24) NOT NULL,
    trust_tier         varchar(24) NOT NULL,
    display_name       varchar(120) NOT NULL,
    description        text NOT NULL DEFAULT '',
    owner_user_id      uuid NOT NULL,
    source_catalog_id  uuid NULL,
    status             varchar(24) NOT NULL DEFAULT 'active',
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT fk_plugin_artifact_workspace
        FOREIGN KEY (workspace_id, tenant_id)
        REFERENCES public.workspace (id, tenant_id) ON DELETE CASCADE,
    CONSTRAINT uq_plugin_artifact_scope_identity
        UNIQUE (id, tenant_id, workspace_id),
    CONSTRAINT uq_plugin_artifact_plugin_id
        UNIQUE (tenant_id, workspace_id, plugin_id),
    CONSTRAINT ck_plugin_artifact_type
        CHECK (plugin_type IN ('agent_engine', 'im_channel', 'card_codec', 'domain_pack')),
    CONSTRAINT ck_plugin_artifact_trust_tier
        CHECK (trust_tier IN ('platform_builtin', 'tenant_verified', 'workspace_custom'))
)""")
    op.execute("""CREATE INDEX ix_plugin_artifact_list
    ON agentscope.plugin_artifact (tenant_id, workspace_id, plugin_type, status, updated_at DESC)""")
    op.execute("""ALTER TABLE agentscope.plugin_artifact ENABLE ROW LEVEL SECURITY""")
    op.execute("""ALTER TABLE agentscope.plugin_artifact FORCE ROW LEVEL SECURITY""")
    op.execute("""CREATE POLICY workspace_isolation ON agentscope.plugin_artifact
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
       AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
            AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)""")
    op.execute("""CREATE TABLE agentscope.plugin_version (
    id                  uuid PRIMARY KEY,
    tenant_id           uuid NOT NULL,
    workspace_id        uuid NOT NULL,
    artifact_id         uuid NOT NULL,
    plugin_id           varchar(96) NOT NULL,
    semver              varchar(64) NOT NULL,
    plugin_type         varchar(24) NOT NULL,
    trust_tier          varchar(24) NOT NULL,
    lifecycle_state     varchar(24) NOT NULL DEFAULT 'draft',
    artifact_format     varchar(8) NOT NULL,
    object_bucket       varchar(128) NOT NULL,
    object_key          varchar(512) NOT NULL,
    sha256              char(64) NOT NULL,
    size_bytes          bigint NOT NULL CHECK (size_bytes > 0),
    synapse_api_range   varchar(64) NOT NULL,
    agentscope_spec     varchar(64) NOT NULL,
    isolation_mode      varchar(24) NOT NULL,
    entrypoint_module   varchar(256) NOT NULL DEFAULT '',
    entrypoint_symbol   varchar(128) NOT NULL DEFAULT '',
    manifest_json       jsonb NOT NULL,
    permissions_json    jsonb NOT NULL DEFAULT '{}'::jsonb,
    scan_report_json    jsonb NOT NULL DEFAULT '{}'::jsonb,
    signature_jws       text NULL,
    signing_key_id      varchar(128) NULL,
    yank_reason         text NULL,
    uploaded_by         uuid NOT NULL,
    verified_at         timestamptz NULL,
    activated_at        timestamptz NULL,
    yanked_at           timestamptz NULL,
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT fk_plugin_version_workspace
        FOREIGN KEY (workspace_id, tenant_id)
        REFERENCES public.workspace (id, tenant_id) ON DELETE CASCADE,
    CONSTRAINT fk_plugin_version_artifact
        FOREIGN KEY (artifact_id, tenant_id, workspace_id)
        REFERENCES agentscope.plugin_artifact (id, tenant_id, workspace_id) ON DELETE CASCADE,
    CONSTRAINT uq_plugin_version_scope_identity
        UNIQUE (id, tenant_id, workspace_id),
    CONSTRAINT uq_plugin_version_semver
        UNIQUE (tenant_id, workspace_id, plugin_id, semver),
    CONSTRAINT uq_plugin_version_object_key
        UNIQUE (object_bucket, object_key),
    CONSTRAINT ck_plugin_version_lifecycle
        CHECK (lifecycle_state IN ('draft', 'verified', 'active', 'deprecated', 'yanked')),
    CONSTRAINT ck_plugin_version_format
        CHECK (artifact_format IN ('zip', 'whl')),
    CONSTRAINT ck_plugin_version_isolation
        CHECK (isolation_mode IN ('in_process', 'subprocess', 'k8s_sandbox', 'data_only'))
)""")
    op.execute("""CREATE INDEX ix_plugin_version_lookup
    ON agentscope.plugin_version (tenant_id, workspace_id, plugin_id, lifecycle_state, created_at DESC)""")
    op.execute("""CREATE INDEX ix_plugin_version_sha256
    ON agentscope.plugin_version (tenant_id, workspace_id, sha256)""")
    op.execute("""ALTER TABLE agentscope.plugin_version ENABLE ROW LEVEL SECURITY""")
    op.execute("""ALTER TABLE agentscope.plugin_version FORCE ROW LEVEL SECURITY""")
    op.execute("""CREATE POLICY workspace_isolation ON agentscope.plugin_version
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
       AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
            AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)""")
    op.execute("""CREATE TABLE agentscope.plugin_binding (
    id                  uuid PRIMARY KEY,
    tenant_id           uuid NOT NULL,
    workspace_id        uuid NOT NULL,
    target_kind         varchar(16) NOT NULL,
    target_id           uuid NOT NULL,
    plugin_type         varchar(24) NOT NULL,
    plugin_id           varchar(96) NOT NULL,
    active_version_id   uuid NOT NULL,
    previous_version_id uuid NULL,
    pinned_semver       varchar(64) NOT NULL,
    pinned_sha256       char(64) NOT NULL,
    pin_mode            varchar(16) NOT NULL DEFAULT 'exact',
    config_json         jsonb NOT NULL DEFAULT '{}'::jsonb,
    auto_rollback_yank  boolean NOT NULL DEFAULT true,
    enabled             boolean NOT NULL DEFAULT true,
    health_state        varchar(24) NOT NULL DEFAULT 'pending',
    last_health_error   text NULL,
    binding_revision    integer NOT NULL DEFAULT 1,
    updated_by          uuid NOT NULL,
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT fk_plugin_binding_workspace
        FOREIGN KEY (workspace_id, tenant_id)
        REFERENCES public.workspace (id, tenant_id) ON DELETE CASCADE,
    CONSTRAINT fk_plugin_binding_active_version
        FOREIGN KEY (active_version_id, tenant_id, workspace_id)
        REFERENCES agentscope.plugin_version (id, tenant_id, workspace_id) ON DELETE RESTRICT,
    CONSTRAINT fk_plugin_binding_previous_version
        FOREIGN KEY (previous_version_id, tenant_id, workspace_id)
        REFERENCES agentscope.plugin_version (id, tenant_id, workspace_id) ON DELETE SET NULL (previous_version_id),
    CONSTRAINT uq_plugin_binding_target
        UNIQUE (tenant_id, workspace_id, target_kind, target_id, plugin_type, plugin_id),
    CONSTRAINT ck_plugin_binding_target_kind
        CHECK (target_kind IN ('workspace', 'agent')),
    CONSTRAINT ck_plugin_binding_pin_mode
        CHECK (pin_mode = 'exact'),
    CONSTRAINT ck_plugin_binding_health
        CHECK (health_state IN ('pending', 'healthy', 'degraded', 'circuit_open'))
)""")
    op.execute("""CREATE INDEX ix_plugin_binding_resolve
    ON agentscope.plugin_binding (tenant_id, workspace_id, target_kind, target_id, enabled)""")
    op.execute("""CREATE UNIQUE INDEX uq_plugin_binding_single_engine
    ON agentscope.plugin_binding (tenant_id, workspace_id, target_kind, target_id)
    WHERE plugin_type = 'agent_engine' AND enabled = true""")
    op.execute("""ALTER TABLE agentscope.plugin_binding ENABLE ROW LEVEL SECURITY""")
    op.execute("""ALTER TABLE agentscope.plugin_binding FORCE ROW LEVEL SECURITY""")
    op.execute("""CREATE POLICY workspace_isolation ON agentscope.plugin_binding
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
       AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
            AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)""")
    op.execute("""CREATE TABLE agentscope.plugin_audit_event (
    id              uuid PRIMARY KEY,
    tenant_id       uuid NOT NULL,
    workspace_id    uuid NOT NULL,
    plugin_id       varchar(96) NOT NULL,
    version_id      uuid NULL,
    binding_id      uuid NULL,
    action          varchar(32) NOT NULL,
    actor_user_id   uuid NULL,
    pod_id          varchar(128) NULL,
    request_id      varchar(128) NOT NULL,
    detail_json     jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at      timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT fk_plugin_audit_workspace
        FOREIGN KEY (workspace_id, tenant_id)
        REFERENCES public.workspace (id, tenant_id) ON DELETE CASCADE
)""")
    op.execute("""CREATE INDEX ix_plugin_audit_lookup
    ON agentscope.plugin_audit_event (tenant_id, workspace_id, plugin_id, created_at DESC)""")
    op.execute(
        """ALTER TABLE agentscope.plugin_audit_event ENABLE ROW LEVEL SECURITY"""
    )
    op.execute("""ALTER TABLE agentscope.plugin_audit_event FORCE ROW LEVEL SECURITY""")
    op.execute("""CREATE POLICY workspace_isolation ON agentscope.plugin_audit_event
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
       AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
            AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)""")
    op.execute("""CREATE TABLE agentscope.tenant_plugin_catalog (
    id                  uuid PRIMARY KEY,
    tenant_id           uuid NOT NULL,
    plugin_id           varchar(96) NOT NULL,
    semver              varchar(64) NOT NULL,
    plugin_type         varchar(24) NOT NULL,
    object_bucket       varchar(128) NOT NULL,
    object_key          varchar(512) NOT NULL,
    sha256              char(64) NOT NULL,
    signature_jws       text NOT NULL,
    signing_key_id      varchar(128) NOT NULL,
    manifest_json       jsonb NOT NULL,
    lifecycle_state     varchar(24) NOT NULL DEFAULT 'verified',
    approved_by         uuid NOT NULL,
    approved_at         timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_tenant_plugin_catalog_ver
        UNIQUE (tenant_id, plugin_id, semver)
)""")
    op.execute("""CREATE INDEX ix_tenant_plugin_catalog_list
    ON agentscope.tenant_plugin_catalog (tenant_id, plugin_type, lifecycle_state)""")
    op.execute(
        """ALTER TABLE agentscope.tenant_plugin_catalog ENABLE ROW LEVEL SECURITY"""
    )
    op.execute(
        """ALTER TABLE agentscope.tenant_plugin_catalog FORCE ROW LEVEL SECURITY"""
    )
    op.execute("""CREATE POLICY tenant_isolation ON agentscope.tenant_plugin_catalog
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)""")


def downgrade() -> None:
    op.drop_table("tenant_plugin_catalog", schema="agentscope")
    op.drop_table("plugin_audit_event", schema="agentscope")
    op.drop_table("plugin_binding", schema="agentscope")
    op.drop_table("plugin_version", schema="agentscope")
    op.drop_table("plugin_artifact", schema="agentscope")
