from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import AsyncGenerator, Awaitable, Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Literal, Protocol, runtime_checkable
from uuid import UUID

from pydantic import BaseModel

from .manifest import PluginManifest
from .native import AgentEvent, ChatModelBase, MiddlewareBase, Msg, ToolBase


@dataclass(frozen=True, slots=True)
class PluginHealthStatus:
    healthy: bool
    message: str = "ok"
    latency_ms: int = 0
    details: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class ScopedTurnIdentity:
    """不可伪造的回合身份信封，由宿主从已签名 SynapseRequestContext 构造。"""

    tenant_id: UUID
    workspace_id: UUID
    actor_user_id: UUID
    agent_id: UUID
    session_id: str
    turn_id: str
    trace_id: str
    channel_id: UUID | None = None
    external_conversation_id: str | None = None
    operator_display_name: str = ""
    preferred_address: str = ""
    is_external_channel: bool = False


# --- 受限宿主能力门面（严禁暴露 DB/Redis/env/Secret） ---


@runtime_checkable
class ScopedModelGatewayPort(Protocol):
    """按角色提供绑定 syn_exec_v1.* 短时执行令牌的 Model Gateway 客户端。"""

    async def get_model(
        self,
        role: str = "default",
    ) -> ChatModelBase: ...


@runtime_checkable
class ScopedMcpCatalogPort(Protocol):
    """仅暴露当前 Workspace 与权限清单允许的 MCP v2.0 聚合服务（经宿主 SSRF 护栏）。"""

    async def discover(self, *, force_refresh: bool = False) -> dict[str, Any]: ...

    async def call_readonly(
        self,
        tool_name: str,
        arguments: dict[str, Any],
        *,
        track_id: str,
    ) -> dict[str, Any]: ...

    async def call_direct(
        self,
        tool_name: str,
        arguments: dict[str, Any],
        *,
        track_id: str,
    ) -> dict[str, Any]: ...

    async def call_prepare(
        self,
        service: str,
        prepare_tool: str,
        action_type: str,
        params: dict[str, Any],
        *,
        track_id: str,
    ) -> dict[str, Any]: ...

    async def call_execute_with_grant(
        self,
        plan_id: UUID,
        grant_id: UUID,
        *,
        track_id: str,
    ) -> dict[str, Any]:
        """执行票据 HMAC 签名在宿主/控制面内部完成，插件绝不接触签名私钥。"""
        ...


@runtime_checkable
class ScopedActionPlanStorePort(Protocol):
    """对应 PostgreSQL agentscope.runtime_action_plans / runtime_execution_grants（双层 FORCE RLS）。"""

    async def create_plan(
        self,
        draft: dict[str, Any],
        request_fingerprint: str,
    ) -> tuple[dict[str, Any], bool]: ...

    async def get_current_plan(self, now: datetime) -> dict[str, Any] | None: ...

    async def get_plan(self, plan_id: UUID) -> dict[str, Any] | None: ...

    async def apply_control(
        self,
        *,
        verdict: Literal["confirm", "cancel"],
        plan_id: UUID,
        plan_sha256: str,
        confirmation_code: str,
        decision_turn_id: str,
        confirmation_message_id: str,
        now: datetime,
    ) -> dict[str, Any] | None: ...

    async def issue_and_execute_grant(
        self,
        plan_id: UUID,
        *,
        idempotency_key: str,
    ) -> dict[str, Any]: ...

    async def record_execution_result(
        self,
        plan_id: UUID,
        grant_id: UUID,
        report: dict[str, Any],
        *,
        now: datetime,
    ) -> dict[str, Any] | None: ...

    async def set_blocked_request_pending(
        self,
        plan_id: UUID,
        pending: bool,
        *,
        summary: str = "",
    ) -> bool: ...

    async def consume_blocked_request_pending(self, plan_id: UUID) -> bool: ...


@runtime_checkable
class ScopedKVStorePort(Protocol):
    """受限于 synapse:{<tenant_id>:<workspace_id>}:plugin:state:{session_id}:{plugin_id}。"""

    async def get(self, key: str) -> str | None: ...
    async def set(self, key: str, value: str, *, ttl_seconds: int = 86400) -> None: ...
    async def delete(self, key: str) -> None: ...


@runtime_checkable
class ScopedCardPublisherPort(Protocol):
    """向渠道无关卡片抽象层发卡（由 CardCodecPlugin 渲染，关联 runtime_card_bindings）。"""

    async def publish_plan_card(
        self,
        card_view: dict[str, Any],
        *,
        plan_id: UUID,
        correlation: dict[str, Any],
    ) -> bool: ...


@runtime_checkable
class ScopedTelemetryPort(Protocol):
    async def emit_event(self, name: str, value: dict[str, Any]) -> None: ...
    async def emit_span(self, span: dict[str, Any]) -> None: ...


@dataclass(frozen=True, slots=True)
class PluginHostContext:
    """注入插件的唯一宿主入口；按 manifest.permissions 裁剪，未授权端口为 None。"""

    plugin_id: str
    plugin_version: str
    identity: ScopedTurnIdentity | None
    config: Mapping[str, Any]
    domain_pack: Mapping[str, Any]  # 当前 Agent 绑定的声明式 DomainPack 只读投影
    models: ScopedModelGatewayPort | None = None
    mcp: ScopedMcpCatalogPort | None = None
    plans: ScopedActionPlanStorePort | None = None
    kv: ScopedKVStorePort | None = None
    cards: ScopedCardPublisherPort | None = None
    telemetry: ScopedTelemetryPort | None = None
    read_bundle_file: Callable[[str], bytes] | None = None
    # 安全约束：read_bundle_file 仅允许相对 POSIX 路径，严禁 '..'、前导 '/'、'\\'、':'、'\x00' 与符号链接逃逸，
    # canonical realpath 必须严格位于包根目录内，单文件读取上限 <= 8 MiB，仅返回只读 bytes。
    drain_inbox: Callable[[], Awaitable[list[dict[str, Any]]]] | None = None
    # 消费官方 AgentScope inbox（防止绕过原生 _reasoning_impl 时因积压触发无限续跑）
    drain_silent_context: Callable[[], Awaitable[list[dict[str, Any]]]] | None = None
    # 消费 Synapse 自有 synapse:{<tenant_id>:<workspace_id>}:silent_context:* 静默上下文队列
    # （严禁调用官方 2.0.13 不存在的 deliver_to_inbox(..., wake=False)）


class PluginBase(ABC):
    """所有四类插件（agent_engine / im_channel / card_codec / domain_pack）的公共基类。"""

    manifest: PluginManifest

    async def setup(self, host: PluginHostContext) -> None:
        """热加载时执行一次性初始化（建只读缓存、校验 config）；严禁在此发起跨租户请求。"""
        return None

    async def health_check(self) -> PluginHealthStatus:
        """热部署切换前与周期健康探测；抛出异常或返回 healthy=False 将阻止切换/触发熔断。"""
        return PluginHealthStatus(healthy=True)

    async def teardown(self) -> None:
        """旧版本排空 (refcount==0 + grace) 后调用，释放内存句柄或外部子连接。"""
        return None


@dataclass(slots=True)
class EngineTurnRequest:
    """单回合执行请求（已通过 Synapse HMAC 与 Workspace 权限校验）。"""

    host: PluginHostContext
    inputs: Msg | list[Msg] | None
    system_prompt: str
    history: list[Msg]
    session_state: Any  # AgentState（仅读/通过受控写回接口持久化）
    toolkit_tools: Sequence[ToolBase]  # 已由宿主挂载并过 WorkspaceAssembly 校验的工具
    structured_schema: type[BaseModel] | None = None
    max_iters: int = 50


@dataclass(frozen=True, slots=True)
class EngineCapabilities:
    """引擎能力声明：供控制面 UI 与路由做能力协商。"""

    supports_streaming: bool = True
    supports_thinking_stream: bool = True
    supports_hitl_tool_confirm: bool = True
    supports_action_plans: bool = False  # 如 aiplus_harness 声明为 True
    supports_external_tools: bool = True
    supports_structured_output: bool = True
    exposes_native_tools_to_llm: bool = True  # Harness 模式为 False，模型工具面清零


class AgentEnginePlugin(PluginBase, ABC):
    """Agent 执行引擎插件标准 SPI（对应 plugin_type='agent_engine'）。"""

    @abstractmethod
    def capabilities(self) -> EngineCapabilities:
        """返回引擎能力声明。"""

    def build_middlewares(
        self,
        host: PluginHostContext,
    ) -> list[MiddlewareBase]:
        """可选：向 AgentScope 2.0.13 Agent 挂载引擎专属 MiddlewareBase。

        宿主强制把这些中间件置于 SynapseRunScopeMiddleware / TurnObservability /
        SynapseToolGuardMiddleware / GatewayModelOnly 之内层，保证护栏永不可被旁路。
        """
        return []

    def build_tools(
        self,
        host: PluginHostContext,
    ) -> list[ToolBase]:
        """可选：贡献引擎专属 ToolBase 实例（同样须通过 SynapseToolGuardMiddleware）。"""
        return []

    def supports_resume_event(self, event: object) -> bool:
        """是否由本引擎接管 UserConfirmResultEvent / ExternalExecutionResultEvent。

        默认返回 False，交由原生 AgentScope 2.0.13 Agent._reply_impl 处理。
        """
        return False

    @abstractmethod
    async def run_turn(
        self,
        request: EngineTurnRequest,
    ) -> AsyncGenerator[AgentEvent | Msg]:
        """执行一个回合，产出官方 AgentScope 2.0.13 AgentEvent 流与最终 AssistantMsg。

        约束：
        1. 必须以 ReplyStartEvent 开头、ReplyEndEvent 结尾，并最终 yield 一条 AssistantMsg；
        2. 模型调用必须使用 request.host.models.get_model(...)；
        3. 若需中断/取消，正确响应 asyncio.CancelledError 并在 finally 中释放句柄。
        """
        if False:
            yield  # pragma: no cover
