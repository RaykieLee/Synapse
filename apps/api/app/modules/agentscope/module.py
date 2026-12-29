from app.modules.agentscope.application.bot_service import run_due_bot_handler
from app.modules.agentscope.application.mail_events import register_mail_event_handler
from app.modules.agentscope.application.mail_run_worker import run_due_mail_handler
from app.modules.agentscope.application.notifications import run_due_notifications
from app.modules.agentscope.application.revocation_handler import (
    register_agentscope_event_handlers,
)
from app.modules.agentscope.application.schedule_service import (
    run_due_schedule_handler,
)
from app.modules.agentscope.proxy import router as native_proxy_router
from app.modules.agentscope.routes import (
    agents_router,
    background_tasks_router,
    bots_router,
    channels_router,
    credentials_router,
    models_router,
    resources_router,
    schedules_router,
    sessions_router,
    sops_router,
    tool_policies_router,
)
from app.modules.agentscope.routes.agent_observations import (
    router as agent_observations_router,
)
from app.modules.agentscope.routes.audio import router as audio_router
from app.modules.agentscope.routes.channels import ingress
from app.modules.agentscope.routes.decisions import router as decisions_router
from app.modules.agentscope.routes.extensions_api import (
    router as extensions_api_router,
)
from app.modules.agentscope.routes.gateway_channels import (
    router as gateway_channels_router,
)
from app.modules.agentscope.routes.hub import router as hub_router
from app.modules.agentscope.routes.llm_text import router as llm_text_router
from app.modules.agentscope.routes.mail_rules import router as mail_rules_router
from app.modules.agentscope.routes.native_knowledge import (
    router as native_knowledge_router,
)
from app.modules.agentscope.routes.notifications import router as notifications_router
from app.modules.agentscope.routes.plugin_bindings import (
    internal_router as plugin_internal_router,
)
from app.modules.agentscope.routes.plugins import router as plugins_router
from app.modules.agentscope.routes.rag_runtime import (
    internal_router as rag_internal_router,
)
from app.modules.agentscope.routes.rag_runtime import (
    session_router as session_rag_router,
)
from app.modules.agentscope.routes.session_cards import router as session_cards_router
from app.modules.agentscope.routes.workspace_files import (
    router as workspace_files_router,
)
from app.modules.agentscope.routes.workspace_mounts import (
    router as workspace_mounts_router,
)
from app.modules.contracts import (
    EventContract,
    LifecycleHooks,
    MigrationSpec,
    ModuleDefinition,
    ScheduleHandler,
)
from app.platform.public_api.mail_events import MAIL_RECEIVED, MAIL_RECEIVED_VERSION


def register_event_handlers() -> None:
    register_agentscope_event_handlers()
    register_mail_event_handler()


# Retain the historical schema and Alembic revisions for rollback/export.
# Typed M1/M2 endpoints (/ai/agents, /ai/credentials, /ai/models, /ai/sessions,
# /ai/resources, /ai/tool-policies, /ai/tool-audits, /ai/schedules) co-exist
# with the bounded native bridge (/ai/native/*).
definition = ModuleDefinition(
    code="agentscope",
    version="2.0.0",
    dependencies=("platform", "gateway"),
    routers=(
        agents_router,
        bots_router,
        decisions_router,
        gateway_channels_router,
        session_cards_router,
        llm_text_router,
        notifications_router,
        credentials_router,
        models_router,
        sessions_router,
        audio_router,
        resources_router,
        tool_policies_router,
        schedules_router,
        native_knowledge_router,
        rag_internal_router,
        session_rag_router,
        native_proxy_router,
        background_tasks_router,
        channels_router,
        ingress,
        hub_router,
        plugins_router,
        plugin_internal_router,
        workspace_files_router,
        workspace_mounts_router,
        agent_observations_router,
        sops_router,
        extensions_api_router,
        mail_rules_router,
    ),
    api_prefix="/api/v1/ai",
    permission_prefix="agent",
    migration=MigrationSpec(
        namespace="agentscope",
        schema="agentscope",
        owned_tables=(
            "runtime_action_plans",
            "runtime_action_plan_pointers",
            "runtime_execution_grants",
            "plugin_artifact",
            "plugin_version",
            "plugin_binding",
            "plugin_audit_event",
            "tenant_plugin_catalog",
            "workflow",
            "conversation",
            "credential",
            "resource",
            "schedule",
            "schedule_dispatch",
            "run",
            "run_event",
            "run_dispatch",
            "runtime_resource",
            "runtime_credential",
            "runtime_schedule",
            "runtime_schedule_dispatch",
            "runtime_tool_policy",
            "runtime_tool_audit",
            "runtime_knowledge_base",
            "runtime_knowledge_document",
            "runtime_channel",
            "runtime_channel_route",
            "runtime_channel_event",
            "runtime_sop",
            "runtime_sop_run",
            "runtime_mail_rule",
            "runtime_mail_run",
            "runtime_bot",
            "runtime_bot_conversation",
            "runtime_bot_message",
            "runtime_bot_memory",
            "runtime_bot_item",
            "runtime_bot_item_event",
            "runtime_bot_item_link",
            "runtime_bot_run",
            "runtime_bot_question",
            "runtime_bot_schedule",
            "runtime_bot_channel",
            "runtime_bot_share",
            "runtime_bot_handoff",
            "runtime_bot_schedule_event",
        ),
    ),
    menus=("agent:read", "agent:configure", "agent:execute"),
    schedules=("agentscope.runtime-schedules",),
    event_subscribers=(
        EventContract("platform.workspace.archived", 1, True),
        EventContract("platform.workspace_member.revoked", 1, True),
        EventContract(MAIL_RECEIVED, MAIL_RECEIVED_VERSION, True),
    ),
    schedule_handlers=(
        ScheduleHandler(
            code="agentscope.notifications",
            interval_seconds=5,
            handler=run_due_notifications,
        ),
        ScheduleHandler(
            code="agentscope.mail-runs",
            interval_seconds=5,
            handler=run_due_mail_handler,
        ),
        ScheduleHandler(
            code="agentscope.runtime-schedules",
            interval_seconds=30,
            handler=run_due_schedule_handler,
        ),
        ScheduleHandler(
            code="agentscope.bot-runs",
            interval_seconds=10,
            handler=run_due_bot_handler,
        ),
    ),
    lifecycle=LifecycleHooks(
        register_event_handlers=register_event_handlers,
    ),
)
