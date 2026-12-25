"""Add optional rerank credential and model columns to runtime_knowledge_base."""

import sqlalchemy as sa
from alembic import op

revision = "agentscope_p7_knowledge_rerank"
down_revision = "agentscope_p6_sop"
branch_labels = None
depends_on = None
SCHEMA = "agentscope"


def upgrade() -> None:
    for column in (
        sa.Column("rerank_credential_id", sa.Uuid(), nullable=True),
        sa.Column("rerank_model", sa.String(160), nullable=True),
    ):
        op.add_column("runtime_knowledge_base", column, schema=SCHEMA)


def downgrade() -> None:
    for column in ("rerank_model", "rerank_credential_id"):
        op.drop_column("runtime_knowledge_base", column, schema=SCHEMA)
