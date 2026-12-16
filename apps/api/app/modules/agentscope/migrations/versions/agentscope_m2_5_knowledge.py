"""Add M2.5 dual-RLS permissioned knowledge base and document tables."""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "agentscope_m2_5_knowledge"
down_revision = "agentscope_m2_governance"
branch_labels = None
depends_on = None


def _enable_workspace_rls(table_name: str) -> None:
    op.execute(f"ALTER TABLE agentscope.{table_name} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE agentscope.{table_name} FORCE ROW LEVEL SECURITY")
    op.execute(f"""
        CREATE POLICY workspace_isolation ON agentscope.{table_name}
        USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
        WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          AND workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
    """)


def upgrade() -> None:
    """Create runtime_knowledge_base and runtime_knowledge_document with FORCE RLS."""
    op.create_table(
        "runtime_knowledge_base",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("owner_user_id", sa.Uuid(), nullable=False),
        sa.Column(
            "owner_display_name", sa.String(120), nullable=False, server_default=""
        ),
        sa.Column(
            "resource_scope", sa.String(24), nullable=False, server_default="personal"
        ),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("embedding_credential_id", sa.Uuid(), nullable=True),
        sa.Column("embedding_model", sa.String(160), nullable=True),
        sa.Column("status", sa.String(24), nullable=False, server_default="active"),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["public.workspace.id", "public.workspace.tenant_id"],
            name="fk_runtime_kb_workspace",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint(
            "id",
            "tenant_id",
            "workspace_id",
            name="uq_runtime_kb_scope_identity",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "resource_scope",
            "owner_user_id",
            "name",
            name="uq_runtime_kb_name_scope",
        ),
        schema="agentscope",
    )
    _enable_workspace_rls("runtime_knowledge_base")

    op.create_table(
        "runtime_knowledge_document",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("knowledge_base_id", sa.Uuid(), nullable=False),
        sa.Column("owner_user_id", sa.Uuid(), nullable=False),
        sa.Column(
            "owner_display_name", sa.String(120), nullable=False, server_default=""
        ),
        sa.Column(
            "resource_scope", sa.String(24), nullable=False, server_default="workspace"
        ),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("file_asset_id", sa.Uuid(), nullable=True),
        sa.Column("content_text", sa.Text(), nullable=False, server_default=""),
        sa.Column("chunk_count", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("status", sa.String(24), nullable=False, server_default="active"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["public.workspace.id", "public.workspace.tenant_id"],
            name="fk_runtime_kb_doc_workspace",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["knowledge_base_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_knowledge_base.id",
                "agentscope.runtime_knowledge_base.tenant_id",
                "agentscope.runtime_knowledge_base.workspace_id",
            ],
            name="fk_runtime_kb_doc_base",
            ondelete="CASCADE",
        ),
        schema="agentscope",
    )
    op.create_index(
        "ix_runtime_kb_doc_lookup",
        "runtime_knowledge_document",
        ["tenant_id", "workspace_id", "knowledge_base_id", "created_at"],
        schema="agentscope",
    )
    _enable_workspace_rls("runtime_knowledge_document")


def downgrade() -> None:
    """Drop M2.5 knowledge base tables cleanly."""
    op.drop_table("runtime_knowledge_document", schema="agentscope")
    op.drop_table("runtime_knowledge_base", schema="agentscope")
