from alembic import context
from sqlalchemy import engine_from_config, pool

from app.core.config import settings
from app.modules.agentscope.infrastructure.models import AgentRun
from app.modules.agentscope.infrastructure.persistence.runtime_models import (  # noqa: F401
    RuntimeCredential,
    RuntimeKnowledgeBase,
    RuntimeKnowledgeDocument,
    RuntimeResource,
    RuntimeSchedule,
    RuntimeScheduleDispatch,
    RuntimeToolAudit,
    RuntimeToolPolicy,
)


def include_name(
    name: str | None, type_: str, parent_names: dict[str, str | None]
) -> bool:
    if type_ == "schema":
        return name == "agentscope"
    if type_ == "table":
        return parent_names.get("schema_name") == "agentscope"
    return True


def include_object(obj, _name, type_, _reflected, _compare_to) -> bool:
    return type_ != "table" or obj.schema == "agentscope"


options = {
    "target_metadata": AgentRun.metadata,
    "include_schemas": True,
    "include_name": include_name,
    "include_object": include_object,
    "version_table": "alembic_version_agentscope",
    "version_table_schema": "public",
}

if context.is_offline_mode():
    context.configure(
        url=str(settings.SQLALCHEMY_DATABASE_URI), literal_binds=True, **options
    )
    with context.begin_transaction():
        context.run_migrations()
else:
    configuration = context.config.get_section(context.config.config_ini_section) or {}
    configuration["sqlalchemy.url"] = str(settings.SQLALCHEMY_DATABASE_URI)
    connectable = engine_from_config(
        configuration, prefix="sqlalchemy.", poolclass=pool.NullPool
    )
    with connectable.connect() as connection:
        context.configure(connection=connection, **options)
        with context.begin_transaction():
            context.run_migrations()
