"""Link permissioned knowledge bases to native Qdrant-backed records."""

import sqlalchemy as sa
from alembic import op

revision = "agentscope_p1_native_rag"
down_revision = "agentscope_m2_5_knowledge"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for column in (
        sa.Column("native_id", sa.String(80), nullable=True),
        sa.Column("native_credential_id", sa.String(80), nullable=True),
        sa.Column("embedding_dimensions", sa.Integer(), nullable=True),
        sa.Column("chunk_size", sa.Integer(), nullable=False, server_default="512"),
        sa.Column("chunk_overlap", sa.Integer(), nullable=False, server_default="50"),
    ):
        op.add_column("runtime_knowledge_base", column, schema="agentscope")


def downgrade() -> None:
    for column in (
        "chunk_overlap",
        "chunk_size",
        "embedding_dimensions",
        "native_credential_id",
        "native_id",
    ):
        op.drop_column("runtime_knowledge_base", column, schema="agentscope")
