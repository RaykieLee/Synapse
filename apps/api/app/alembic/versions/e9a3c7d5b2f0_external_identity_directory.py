"""Add external identity connections, directory mappings and persistent sync jobs."""

from alembic import op
import sqlalchemy as sa

revision = "e9a3c7d5b2f0"
down_revision = "d8f2b6a4c1e9"
branch_labels = None
depends_on = None

TENANT_TABLES = (
    "externalobjectbinding",
    "externaldepartmentmembership",
    "externalpostmembership",
    "directorysyncrun",
    "directorysyncitem",
)

CONNECTION_COLUMNS = (
    sa.Column("code", sa.String(64), nullable=True),
    sa.Column("protocol", sa.String(32), nullable=False, server_default="social"),
    sa.Column("issuer", sa.String(1000), nullable=True),
    sa.Column("discovery_url", sa.String(1000), nullable=True),
    sa.Column("redirect_uri", sa.String(1000), nullable=True),
    sa.Column("frontend_login_url", sa.String(1000), nullable=True),
    sa.Column("scopes", sa.String(500), nullable=False, server_default="openid profile email"),
    sa.Column("login_enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
    sa.Column("auto_provision", sa.Boolean(), nullable=False, server_default=sa.false()),
    sa.Column("required_source", sa.String(64), nullable=True),
    sa.Column("claim_mapping", sa.JSON(), nullable=False, server_default="{}"),
    sa.Column("sync_client_id", sa.String(255), nullable=True),
    sa.Column("sync_client_secret", sa.String(500), nullable=True),
    sa.Column("sync_use_login_credentials", sa.Boolean(), nullable=False, server_default=sa.true()),
    sa.Column("sync_enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
    sa.Column("sync_schedule_enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
    sa.Column("sync_interval_seconds", sa.Integer(), nullable=False, server_default="900"),
    sa.Column("last_sync_at", sa.DateTime(timezone=True), nullable=True),
    sa.Column("last_sync_status", sa.String(32), nullable=True),
)


def tenant_column() -> sa.Column:
    return sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("tenant.id"), nullable=False)


def connection_fk() -> sa.ForeignKeyConstraint:
    return sa.ForeignKeyConstraint(
        ["connection_id", "tenant_id"],
        ["socialclient.id", "socialclient.tenant_id"],
        ondelete="RESTRICT",
    )


def created_column() -> sa.Column:
    return sa.Column("created_at", sa.DateTime(timezone=True), nullable=False)


def enable_tenant_isolation(table_name: str) -> None:
    op.create_index(f"ix_{table_name}_tenant_id", table_name, ["tenant_id"])
    op.execute(f'ALTER TABLE public."{table_name}" ENABLE ROW LEVEL SECURITY')
    op.execute(f'ALTER TABLE public."{table_name}" FORCE ROW LEVEL SECURITY')
    op.execute(
        f'''CREATE POLICY "{table_name}_tenant_isolation" ON public."{table_name}"
        USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
        WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)'''
    )


def upgrade() -> None:
    for column in CONNECTION_COLUMNS:
        op.add_column("socialclient", column)
    op.drop_constraint("uq_socialclient_tenant_social_type_user_type", "socialclient")
    op.create_index(
        "uq_socialclient_legacy_type", "socialclient",
        ["tenant_id", "social_type", "user_type"], unique=True,
        postgresql_where=sa.text("protocol <> 'oidc'"),
    )
    op.create_unique_constraint("uq_socialclient_connection_code", "socialclient", ["code"])
    op.add_column(
        "user", sa.Column(
            "password_login_enabled", sa.Boolean(), nullable=False, server_default=sa.true(),
        ),
    )
    op.add_column("enterpriseoidcidentity", sa.Column("issuer", sa.String(1000), nullable=True))
    op.add_column(
        "enterpriseoidcidentity",
        sa.Column("last_login_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_unique_constraint(
        "uq_enterpriseoidcidentity_issuer_subject", "enterpriseoidcidentity", ["issuer", "subject"],
    )
    for table_name in ("enterpriseoidcauthorizationstate", "enterpriseoidcloginticket"):
        op.add_column(
            table_name, sa.Column(
                "connection_id", sa.Uuid(), sa.ForeignKey("socialclient.id", ondelete="CASCADE"),
                nullable=True,
            ),
        )
        op.add_column(
            table_name, sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("tenant.id"), nullable=True),
        )
        op.add_column(
            table_name, sa.Column("browser_binding_hash", sa.String(128), nullable=True),
        )
    op.add_column(
        "enterpriseoidcauthorizationstate", sa.Column("return_path", sa.String(1000), nullable=True),
    )
    op.add_column(
        "enterpriseoidcloginticket",
        sa.Column(
            "external_identity_id", sa.Uuid(),
            sa.ForeignKey("enterpriseoidcidentity.id", ondelete="SET NULL"), nullable=True,
        ),
    )
    op.add_column(
        "usersession", sa.Column(
            "identity_connection_id", sa.Uuid(),
            sa.ForeignKey("socialclient.id", ondelete="SET NULL"), nullable=True,
        ),
    )
    op.add_column(
        "usersession", sa.Column(
            "external_identity_id", sa.Uuid(),
            sa.ForeignKey("enterpriseoidcidentity.id", ondelete="SET NULL"), nullable=True,
        ),
    )
    op.create_table(
        "externalobjectbinding",
        sa.Column("id", sa.Uuid(), primary_key=True),
        tenant_column(),
        sa.Column("connection_id", sa.Uuid(), nullable=False),
        sa.Column("object_type", sa.String(32), nullable=False),
        sa.Column("external_id", sa.String(255), nullable=False),
        sa.Column("internal_id", sa.Uuid(), nullable=True),
        sa.Column(
            "identity_id", sa.Uuid(),
            sa.ForeignKey("enterpriseoidcidentity.id", ondelete="SET NULL"), nullable=True,
        ),
        sa.Column("user_no", sa.String(128), nullable=True),
        sa.Column("external_username", sa.String(255), nullable=True),
        sa.Column("email", sa.String(255), nullable=True),
        sa.Column("display_name", sa.String(255), nullable=True),
        sa.Column("external_enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("source_managed", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("status", sa.String(32), nullable=False, server_default="linked"),
        sa.Column("reason_code", sa.String(100), nullable=True),
        sa.Column("metadata_json", sa.JSON(), nullable=False, server_default="{}"),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=True),
        created_column(),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        connection_fk(),
        sa.UniqueConstraint(
            "connection_id", "object_type", "external_id",
            name="uq_external_binding_source_object",
        ),
        sa.UniqueConstraint("id", "tenant_id", name="uq_external_binding_id_tenant"),
    )
    for column_name in ("connection_id", "object_type", "internal_id", "user_no"):
        op.create_index(
            f"ix_externalobjectbinding_{column_name}", "externalobjectbinding", [column_name],
        )
    op.create_table(
        "externaldepartmentmembership",
        sa.Column("connection_id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), primary_key=True),
        sa.Column("department_id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("is_primary", sa.Boolean(), nullable=False, server_default=sa.false()),
        created_column(),
        connection_fk(),
        sa.ForeignKeyConstraint(
            ["user_id", "tenant_id"],
            ["tenantmembership.user_id", "tenantmembership.tenant_id"], ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["department_id", "tenant_id"],
            ["department.id", "department.tenant_id"], ondelete="RESTRICT",
        ),
    )
    op.create_table(
        "externalpostmembership",
        sa.Column("connection_id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), primary_key=True),
        sa.Column("post_id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("owns_link", sa.Boolean(), nullable=False, server_default=sa.false()),
        created_column(),
        connection_fk(),
        sa.ForeignKeyConstraint(
            ["user_id", "post_id", "tenant_id"],
            ["userpost.user_id", "userpost.post_id", "userpost.tenant_id"], ondelete="CASCADE",
        ),
    )
    op.create_table(
        "directorysyncrun",
        sa.Column("id", sa.Uuid(), primary_key=True),
        tenant_column(),
        sa.Column("connection_id", sa.Uuid(), nullable=False),
        sa.Column("mode", sa.String(20), nullable=False, server_default="preview"),
        sa.Column("status", sa.String(32), nullable=False, server_default="pending"),
        sa.Column("stage", sa.String(32), nullable=False, server_default="queued"),
        sa.Column("preview_id", sa.Uuid(), nullable=True),
        sa.Column(
            "initiated_by", sa.Uuid(), sa.ForeignKey("user.id", ondelete="SET NULL"), nullable=True,
        ),
        sa.Column("idempotency_key", sa.String(128), nullable=True),
        sa.Column("stats_json", sa.JSON(), nullable=False, server_default="{}"),
        sa.Column("snapshot_json", sa.JSON(), nullable=False, server_default="{}"),
        sa.Column("lease_owner", sa.String(64), nullable=True),
        sa.Column("locked_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("heartbeat_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("error_code", sa.String(100), nullable=True),
        sa.Column("error_message", sa.String(500), nullable=True),
        created_column(),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        connection_fk(),
        sa.UniqueConstraint("id", "tenant_id", name="uq_directory_run_id_tenant"),
        sa.UniqueConstraint(
            "connection_id", "idempotency_key", name="uq_directory_run_idempotency",
        ),
        sa.ForeignKeyConstraint(
            ["preview_id", "tenant_id"],
            ["directorysyncrun.id", "directorysyncrun.tenant_id"], ondelete="RESTRICT",
        ),
    )
    op.create_index("ix_directorysyncrun_connection_id", "directorysyncrun", ["connection_id"])
    op.create_index("ix_directorysyncrun_status", "directorysyncrun", ["status"])
    op.create_index(
        "uq_directory_run_active_connection", "directorysyncrun", ["connection_id"],
        unique=True,
        postgresql_where=sa.text("status IN ('pending', 'collecting', 'applying')"),
    )
    op.create_table(
        "directorysyncitem",
        sa.Column("id", sa.Uuid(), primary_key=True),
        tenant_column(),
        sa.Column("run_id", sa.Uuid(), nullable=False),
        sa.Column("object_type", sa.String(32), nullable=False),
        sa.Column("external_id", sa.String(255), nullable=False),
        sa.Column("display_name", sa.String(255), nullable=True),
        sa.Column("internal_id", sa.Uuid(), nullable=True),
        sa.Column("action", sa.String(32), nullable=False),
        sa.Column("status", sa.String(32), nullable=False, server_default="pending"),
        sa.Column("reason_code", sa.String(100), nullable=True),
        sa.Column("message", sa.String(500), nullable=True),
        sa.Column("before_json", sa.JSON(), nullable=False, server_default="{}"),
        sa.Column("after_json", sa.JSON(), nullable=False, server_default="{}"),
        created_column(),
        sa.ForeignKeyConstraint(
            ["run_id", "tenant_id"],
            ["directorysyncrun.id", "directorysyncrun.tenant_id"], ondelete="CASCADE",
        ),
    )
    op.create_index("ix_directorysyncitem_run_id", "directorysyncitem", ["run_id"])
    for table_name in TENANT_TABLES:
        enable_tenant_isolation(table_name)
    op.execute(
        """CREATE FUNCTION public.synapse_public_oidc_connections(connection_code text DEFAULT NULL)
        RETURNS TABLE(id uuid, tenant_id uuid, code text, name text, tenant_name text)
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
        AS $$
            SELECT connection.id, connection.tenant_id, connection.code::text,
                   connection.name::text, tenant.name::text
            FROM public.socialclient AS connection
            JOIN public.tenant AS tenant ON tenant.id = connection.tenant_id
            WHERE connection.protocol = 'oidc' AND connection.is_active
              AND connection.login_enabled AND tenant.is_active
              AND connection.code IS NOT NULL
              AND (connection_code IS NULL OR connection.code = connection_code)
        $$"""
    )
    op.execute(
        "REVOKE ALL ON FUNCTION public.synapse_public_oidc_connections(text) FROM PUBLIC"
    )


def downgrade() -> None:
    connection = op.get_bind()
    duplicates = connection.execute(
        sa.text(
            "SELECT 1 FROM socialclient GROUP BY tenant_id,social_type,user_type "
            "HAVING count(*) > 1 LIMIT 1"
        )
    ).first()
    if duplicates:
        raise RuntimeError("Resolve duplicate legacy connection types before downgrade")
    op.execute("DROP FUNCTION public.synapse_public_oidc_connections(text)")
    for table_name in reversed(TENANT_TABLES):
        op.drop_table(table_name)
    for column_name in ("external_identity_id", "identity_connection_id"):
        op.drop_column("usersession", column_name)
    op.drop_column("enterpriseoidcloginticket", "external_identity_id")
    op.drop_column("enterpriseoidcauthorizationstate", "return_path")
    for table_name in ("enterpriseoidcauthorizationstate", "enterpriseoidcloginticket"):
        for column_name in ("browser_binding_hash", "tenant_id", "connection_id"):
            op.drop_column(table_name, column_name)
    op.drop_constraint(
        "uq_enterpriseoidcidentity_issuer_subject", "enterpriseoidcidentity", type_="unique",
    )
    op.drop_column("enterpriseoidcidentity", "last_login_at")
    op.drop_column("enterpriseoidcidentity", "issuer")
    op.drop_column("user", "password_login_enabled")
    op.drop_constraint("uq_socialclient_connection_code", "socialclient", type_="unique")
    op.drop_index("uq_socialclient_legacy_type", table_name="socialclient")
    op.create_unique_constraint(
        "uq_socialclient_tenant_social_type_user_type", "socialclient",
        ["tenant_id", "social_type", "user_type"],
    )
    for column in reversed(CONNECTION_COLUMNS):
        op.drop_column("socialclient", column.name)
