from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import AsyncIterator, Mapping
from datetime import datetime
from typing import Annotated, Any, Literal, Protocol
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, SecretStr

from .spi import PluginBase, PluginHostContext

TransportMode = Literal["webhook", "gateway", "internal_sse"]
OutboundKind = Literal[
    "text",
    "group_text",
    "card",
    "card_update",
    "stream_frame",
    "media",
    "group_ensure",
    "group_dissolve",
]


class ChannelCapabilities(BaseModel):
    """渠道插件能力声明（静态上限）；运行时与渠道实例配置取交集。"""

    model_config = ConfigDict(extra="forbid", frozen=True)

    transport_mode: TransportMode
    text: bool = True
    markdown: bool = False
    image: bool = False
    file: bool = False
    audio_video: bool = False
    streaming: bool = False
    interactive_cards: bool = False
    card_in_place_update: bool = False
    group_observe: bool = False
    group_ops: bool = False
    thread_routing: bool = False
    reply_mention: bool = False
    max_message_length: int = Field(default=4000, ge=100, le=65536)
    max_card_bytes: int = Field(default=32 * 1024, ge=1024, le=128 * 1024)
    supported_card_codecs: tuple[str, ...] = ("synapse_web",)
    default_card_codec: str = "synapse_web"


class ScopedChannelRef(BaseModel):
    """渠道实例的多租户不可变引用（严禁省略 tenant_id / workspace_id）。"""

    model_config = ConfigDict(extra="forbid", frozen=True)

    tenant_id: UUID
    workspace_id: UUID
    channel_id: UUID
    platform: str
    plugin_id: str
    plugin_version: str
    revision: int
    external_bot_id: str = ""
    authority_user_id: UUID


class AttachmentDescriptor(BaseModel):
    """平台解析后的附件元信息（仅供服务端与短期缓冲使用，不直接暴露给 LLM）。"""

    model_config = ConfigDict(extra="forbid")

    file_name: str
    bucket: str
    object_key: str
    content_type: str = "application/octet-stream"
    size_bytes: int = 0
    source_file_id: str = ""
    short_ref: str = ""  # 由 AttachmentRefTranslator 分配，如 "#1"


class NormalizedInboundEvent(BaseModel):
    """统一入站事件（Webhook 验签后 / Gateway 收包后输出）。"""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["challenge", "ignored", "message", "card_action", "unsupported"]
    message_id: str = ""
    chat_id: str = ""
    chat_base_id: str = ""  # 剥离多会话 #{token} 后的基础会话 ID
    sender_id: str = ""
    sender_name: str = ""
    guild_id: str | None = None
    thread_id: str | None = None
    is_group: bool = False
    mentioned: bool = False
    mention_all: bool = False  # 必须先于 mentioned 判定，防 @全体 误触发
    text: str = ""
    attachments: list[AttachmentDescriptor] = Field(default_factory=list)
    unsupported_reason: str = ""  # 例如 "语音" / "图片" / "视频"
    raw_card_action: dict[str, Any] | None = None  # 交由 CardCodecPlugin.decode_action
    reply_token: SecretStr | None = None
    acknowledgement: dict[str, Any] = Field(default_factory=dict)
    metadata: dict[str, Any] = Field(default_factory=dict)
    received_at: datetime | None = None


class OutboundEnvelope(BaseModel):
    """统一出站信封（写入 synapse:{<t>:<w>}:im:outbound:{channel_id}）。"""

    model_config = ConfigDict(extra="forbid")

    envelope_id: str
    tenant_id: UUID
    workspace_id: UUID
    channel_id: UUID
    revision: int
    kind: OutboundKind
    chat_id: str = ""
    payload: dict[str, Any] = Field(default_factory=dict)
    correlation: dict[str, Any] = Field(
        default_factory=dict
    )  # request_id / plan_id / generic_card 等
    reliable: bool = False  # True 时双写 outbound-log 支持崩溃重放
    attempt: int = 0
    created_at: datetime


class DeliveryReceipt(BaseModel):
    """平台发送回执。"""

    model_config = ConfigDict(extra="forbid")

    ok: bool
    external_message_id: str = ""
    error_code: str = ""
    error_message: str = ""
    retryable: bool = False


class GroupEnsureSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")

    group_key: str = Field(min_length=1, max_length=200)
    group_name: str = Field(default="", max_length=128)
    group_id: str = Field(default="", max_length=200)
    member_ids: list[str] = Field(default_factory=list, max_length=200)
    announce_text: str = ""
    idempotency_key: str = ""


class GroupEnsureResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    group_id: str
    created: bool
    members_present: list[str] = Field(default_factory=list)
    members_added: list[str] = Field(default_factory=list)
    members_failed: list[dict[str, str]] = Field(default_factory=list)
    member_check: Literal["ok", "unavailable"] = "ok"
    announce_status: Literal["skipped", "sent", "failed"] = "skipped"
    announce_error: str = ""


class GroupDissolveResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    group_id: str
    dissolved: bool
    already_absent: bool = False


class ScopedRedisPort(Protocol):
    """由宿主注入、强制自动拼接 synapse:{<t>:<w>}:im: 前缀的受限 Redis 端口。"""

    async def get(self, suffix: str) -> str | None: ...
    async def set(
        self, suffix: str, value: str, *, ex: int | None = None, nx: bool = False
    ) -> bool: ...
    async def delete_if(self, suffix: str, expected: str) -> bool: ...
    async def eval_lua(self, script: str, keys: list[str], args: list[str]) -> Any: ...
    async def queue_push(
        self, suffix: str, item: dict[str, Any], *, ttl_secs: int = 86400
    ) -> str: ...
    async def queue_drain(
        self, suffix: str, max_count: int = 50
    ) -> list[tuple[str, dict[str, Any]]]: ...
    async def log_append(
        self,
        suffix: str,
        item: dict[str, Any],
        *,
        max_len: int = 10000,
        ttl_secs: int = 604800,
    ) -> str: ...


class SignedInternalApiPort(Protocol):
    """由宿主注入的 Synapse HMAC-SHA256 签名内部调用端口（零静态 Bearer Token）。"""

    async def post_json(
        self,
        path: str,
        body: Mapping[str, Any],
        *,
        ref: ScopedChannelRef,
        request_id: str,
        timeout_s: float = 15.0,
    ) -> dict[str, Any]: ...


class IMChannelHostContext(Protocol):
    """IM 渠道宿主上下文：组合 02 设计的 PluginHostContext 并叠加渠道专属能力（不含 DB 会话或全局 env）。"""

    base: PluginHostContext  # 复用 02：identity / drain_silent_context() / drain_inbox() / telemetry.emit_event()
    ref: ScopedChannelRef
    lease_epoch: int  # Gateway 长连接 fencing epoch；Webhook 模式下固定为 0
    redis: ScopedRedisPort
    internal_api: SignedInternalApiPort
    card_codec: CardCodecPlugin | None
    pipeline_config: InboundPipelineConfig
    credentials: dict[str, SecretStr]  # 仅本渠道解密后的字段
    channel_config: dict[str, Any]  # 校验后的非敏感配置

    async def emit_inbound(self, event: NormalizedInboundEvent) -> None: ...
    async def push_silent_context(
        self, session_key: str, text: str, *, source: str = "im_notice"
    ) -> None: ...
    async def report_delivery_audit(
        self, event_id: str, receipt: DeliveryReceipt
    ) -> None: ...
    async def report_card_binding(
        self, message_id: str, correlation: dict[str, Any]
    ) -> None: ...
    async def dispatch_card_action(self, action: CardActionEvent) -> None: ...
    def record_metric(self, name: str, value: float = 1.0, **tags: str) -> None: ...


class IMChannelPlugin(PluginBase, ABC):
    """统一无状态 Webhook 与有状态长连接 Gateway 的 IM 渠道适配器插件 SPI（继承 02 的 PluginBase）。"""

    # 继承 PluginBase：manifest: PluginManifest / setup(host) / teardown() / health_check() -> PluginHealthStatus
    plugin_id: str
    platform: str
    display_name: str
    capabilities: ChannelCapabilities
    credentials_schema: type[BaseModel]
    config_schema: type[BaseModel]

    def effective_capabilities(
        self, channel_config: Mapping[str, Any]
    ) -> ChannelCapabilities:
        """默认返回静态上限；支持开关的渠道（如流式/卡片）覆写求交集。"""
        return self.capabilities

    async def probe_connection(
        self,
        credentials: Mapping[str, SecretStr],
        channel_config: Mapping[str, Any],
    ) -> bool:
        """验证平台凭据与连通性（不含持久化副作用）。"""
        raise NotImplementedError

    # ---- Webhook 型入口（transport_mode == "webhook"） ----
    def verify_webhook(
        self,
        raw_body: bytes,
        headers: Mapping[str, str],
        credentials: Mapping[str, SecretStr],
        channel_config: Mapping[str, Any],
    ) -> NormalizedInboundEvent:
        """无状态验签、解密、challenge 识别与消息归一化。"""
        raise NotImplementedError

    # ---- Gateway 长连接入口（transport_mode == "gateway"） ----
    async def start_gateway(self, host: IMChannelHostContext) -> None:
        """建立长连接并运行收包循环 + 出站队列消费循环；退出时负责清理资源。"""
        raise NotImplementedError

    async def stop_gateway(self) -> None:
        """优雅关闭长连接、刷新防抖缓冲并释放租约。"""
        raise NotImplementedError

    async def apply_config_update(
        self,
        channel_config: Mapping[str, Any],
        pipeline_config: InboundPipelineConfig,
    ) -> None:
        """热刷新非敏感开关（如旁听窗口、合并窗口、流式开关）；凭据变更触发重连。"""
        raise NotImplementedError

    # ---- 统一出站投递（Webhook / Gateway 共用） ----
    @abstractmethod
    async def deliver(
        self,
        envelope: OutboundEnvelope,
        credentials: Mapping[str, SecretStr],
        channel_config: Mapping[str, Any],
        *,
        host: IMChannelHostContext | None = None,
    ) -> DeliveryReceipt:
        """投递一条出站信封（text/card/card_update/stream_frame/media）。"""

    async def deliver_stream(
        self,
        chat_id: str,
        events: AsyncIterator[dict[str, Any]],
        *,
        host: IMChannelHostContext,
        mention_targets: tuple[str, ...] = (),
    ) -> DeliveryReceipt:
        """可选：将 AgentScope 事件流折叠为平台流式帧（如 Wildfire 91/14/15/20）。"""
        raise NotImplementedError


class GroupOpsCapable(Protocol):
    """可选能力协议：支持跨进程幂等群操作的渠道插件实现此接口。"""

    async def create_group(self, name: str, member_ids: list[str]) -> str: ...
    async def get_group_members(self, group_id: str) -> list[str] | None: ...
    async def add_group_members(self, group_id: str, member_ids: list[str]) -> None: ...
    async def send_group_text(
        self, group_id: str, text: str, *, mention_all: bool = False
    ) -> str | None: ...
    async def dismiss_group(self, group_id: str) -> GroupDissolveResult: ...


class InboundBatchConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool = True
    window_ms: int = Field(default=1000, ge=0, le=5000)
    max_messages: int = Field(default=5, ge=1, le=20)
    max_chars: int = Field(default=8000, ge=256, le=32000)


class GroupObserveConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool = False
    inject_mode: Literal["window", "incremental"] = "window"
    buffer_limit: int = Field(default=200, ge=1, le=500)
    ttl_days: int = Field(default=7, ge=1, le=30)
    inject_limit: int = Field(default=30, ge=1, le=200)
    message_max_chars: int = Field(default=800, ge=64, le=4000)
    total_budget_chars: int = Field(default=16000, ge=500, le=64000)
    record_outbound_bot_replies: bool = True
    allowed_group_ids: list[str] = Field(
        default_factory=list, max_length=500
    )  # 空表示不限


class ReadonlyRetentionConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool = False
    max_observations: int = Field(default=8, ge=1, le=32)
    max_text_chars: int = Field(default=120, ge=32, le=1000)
    max_items: int = Field(default=12, ge=1, le=50)
    max_keys: int = Field(default=24, ge=4, le=64)
    max_depth: int = Field(default=6, ge=2, le=10)
    ttl_turns: int = Field(default=10, ge=1, le=50)
    allowed_tool_prefixes: list[str] = Field(
        default_factory=list, max_length=50
    )  # 空表示全部只读工具


class AttachmentRefConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool = True
    alias_only_for_llm: bool = (
        True  # True 时契约缺失也尽量隐藏真实 bucket/key，或按 fail-open 兼容标记
    )
    max_pending_attachments: int = Field(default=5, ge=1, le=20)
    pending_ttl_seconds: int = Field(default=1800, ge=60, le=86400)
    fallback_on_missing_contract: Literal["passthrough", "reject"] = "passthrough"


class SessionPointerConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool = False
    commands_enabled: bool = True
    new_session_commands: list[str] = Field(
        default_factory=lambda: ["/new", "/新会话"], max_length=10
    )
    pointer_ttl_days: int = Field(default=30, ge=1, le=365)
    identity_cache_ttl_seconds: int = Field(default=300, ge=30, le=3600)


class InboundPipelineConfig(BaseModel):
    """挂接在 Channel config_json.pipeline 与 Agent config_json.inbound_pipeline（Patch 支持全部字段 Optional）。"""

    model_config = ConfigDict(extra="forbid")

    inbound_batch: InboundBatchConfig = Field(default_factory=InboundBatchConfig)
    group_observe: GroupObserveConfig = Field(default_factory=GroupObserveConfig)
    readonly_retention: ReadonlyRetentionConfig = Field(
        default_factory=ReadonlyRetentionConfig
    )
    attachment_refs: AttachmentRefConfig = Field(default_factory=AttachmentRefConfig)
    session_pointer: SessionPointerConfig = Field(default_factory=SessionPointerConfig)


class EntityRef(BaseModel):
    """通用业务实体引用（替代 taskCode / recordId / itemCode 硬编码）。"""

    model_config = ConfigDict(extra="forbid")

    entity_type: str = Field(pattern=r"^[a-z][a-z0-9_.-]{1,63}$")
    entity_id: str = Field(pattern=r"^[A-Za-z0-9_.:-]{1,128}$")
    sub_id: str = Field(default="", max_length=128)
    params: dict[str, str] = Field(default_factory=dict, max_length=12)


class OpenPanelAction(BaseModel):
    """渠道无关的侧栏/抽屉面板直达动作（替代 supervision_panel）。"""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    type: Literal["open_panel"] = "open_panel"
    panel_id: str = Field(pattern=r"^[a-z][a-z0-9_-]{1,63}$", alias="panelId")
    view_id: str = Field(
        default="detail", pattern=r"^[a-z][a-z0-9_-]{1,63}$", alias="viewId"
    )
    panel_action: str = Field(default="", alias="panelAction", max_length=64)
    entity_ref: EntityRef = Field(alias="entityRef")
    panel_uri: str = Field(default="", alias="panelUri", max_length=512)


class FormSubmitAction(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    type: Literal["submit"] = "submit"
    requires: list[str] = Field(default_factory=list)
    empty_message: str = Field(default="", alias="emptyMessage")
    reveal_inputs: list[str] = Field(default_factory=list, alias="revealInputs")
    revealed_text: str = Field(default="", alias="revealedText")
    submitted_state: dict[str, Any] | None = Field(default=None, alias="submittedState")


class CardLinkAction(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: Literal["link"] = "link"
    url: str = Field(max_length=2000)


class CardActionSpec(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    type: Literal[
        "confirm", "cancel", "detail", "jump", "link", "noop", "submit", "open_panel"
    ]
    title: str = ""
    tool: str = ""
    arguments: dict[str, Any] = Field(default_factory=dict)
    url: str = ""
    panel: OpenPanelAction | None = None
    target_chat_id: str = Field(default="", alias="targetChatId")
    prefill_text: str = Field(default="", alias="prefillText")


class CardButtonView(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=64)
    text: str = Field(min_length=1, max_length=64)
    style: Literal["primary", "normal", "light", "danger"] = "normal"
    enabled: bool = True
    action: CardActionSpec


class CardInputView(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    id: str = Field(min_length=1, max_length=64)
    label: str = Field(min_length=1, max_length=120)
    type: Literal["text", "datetime", "select", "textarea"] = "text"
    value: str = ""
    default_value: str = Field(default="", alias="defaultValue")
    placeholder: str = ""
    required: bool = False
    max_length: int = Field(default=500, ge=1, le=4000, alias="maxLength")
    min_lead_minutes: int = Field(default=0, ge=0, alias="minLeadMinutes")
    options: list[dict[str, str]] = Field(default_factory=list)
    helper: str = ""


class PlanCardView(BaseModel):
    """写动作预检 / 确认 / 终态回写卡片视图（与 PlanControlService 对齐）。"""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    card_type: Literal["plan"] = Field(default="plan", alias="cardType")
    v: int = 2
    plan_id: str = Field(alias="planId")
    state: Literal["pending", "expired", "done"]
    end_reason: str = Field(default="", alias="endReason")
    expire_at: int = Field(alias="expireAt")
    retry_text: str = Field(default="", alias="retryText")
    owner: dict[str, str]  # {"userId", "displayName"}
    title: str
    lines: list[str] = Field(default_factory=list)
    facts: list[dict[str, str]] = Field(default_factory=list)
    summary: list[dict[str, str]] = Field(default_factory=list)
    preview_items: list[dict[str, Any]] = Field(
        default_factory=list, alias="previewItems"
    )
    preview_note: str = Field(default="", alias="previewNote")
    inputs: list[CardInputView] = Field(default_factory=list)
    buttons: list[CardButtonView] = Field(default_factory=list)
    result: dict[str, Any] | None = (
        None  # {"status": success|partial|failed|unknown, "text", "items"}
    )
    layout: dict[str, Any] | None = None
    open_panel: OpenPanelAction | None = Field(default=None, alias="openPanel")


class DetailCardView(BaseModel):
    """只读明细卡片视图（最终 content JSON 沿用 ≤32KB 校验）。"""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    card_type: Literal["detail"] = Field(default="detail", alias="cardType")
    v: int = 2
    title: str
    subtitle: str = ""
    request_id: str = Field(alias="requestId")
    entity_ref: EntityRef | None = Field(default=None, alias="entityRef")
    owner: dict[str, str] | None = None
    sections: list[dict[str, Any]] = Field(
        default_factory=list
    )  # kind: kv|timeline|files|table|records


class FormCardView(BaseModel):
    """通用可填写表单卡片视图（驱动 callback_profile 业务回调）。"""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    card_type: Literal["form"] = Field(default="form", alias="cardType")
    v: int = 2
    title: str = Field(min_length=1)
    fields: list[dict[str, str]] = Field(default_factory=list)
    inputs: list[CardInputView] = Field(default_factory=list)
    buttons: list[CardButtonView] = Field(default_factory=list)
    state: Literal["pending", "expired", "done"] = "pending"
    expire_at: int | None = Field(default=None, alias="expireAt")
    entity_ref: EntityRef | None = Field(default=None, alias="entityRef")
    layout: dict[str, Any] | None = None


CardView = Annotated[
    PlanCardView | DetailCardView | FormCardView, Field(discriminator="card_type")
]


class CardActionEvent(BaseModel):
    """统一卡片动作回调事件（由 CardCodecPlugin.decode_action 产出，经 HMAC 投递至 API）。"""

    model_config = ConfigDict(extra="forbid")

    tenant_id: UUID
    workspace_id: UUID
    channel_id: UUID
    external_bot_id: str = ""
    codec_id: str
    v: int = 2
    action: Literal["confirm", "cancel", "detail", "submit", "open_panel"]
    card_message_id: str
    button_id: str
    request_id: str = ""
    event_message_id: str = ""  # 幂等去重标识（如 1103 消息 UID / 飞书 callback token）
    sender_id: str
    chat_id: str
    page: int = 0
    inputs: dict[str, str] = Field(default_factory=dict)
    panel: OpenPanelAction | None = None
    decided_at: str = ""


class EncodedCard(BaseModel):
    """编解码后的平台投递包。"""

    model_config = ConfigDict(extra="forbid")

    codec_id: str
    payload: dict[str, Any]
    fallback_text: str = ""
    byte_size: int = 0
    supports_in_place_update: bool = False


class CardCodecPlugin(PluginBase, ABC):
    """交互卡片编解码插件 SPI（继承 02 的 PluginBase，统一 manifest / health_check() -> PluginHealthStatus 生命周期）。"""

    codec_id: str
    display_name: str
    supports_in_place_update: bool = False
    max_payload_bytes: int = 32 * 1024

    @abstractmethod
    def encode(
        self,
        view: CardView,
        *,
        binding_meta: dict[str, Any] | None = None,
        options: dict[str, Any] | None = None,
    ) -> EncodedCard:
        """将通用卡片视图编码为平台协议载荷；超限抛出 ValueError。"""

    @abstractmethod
    def encode_terminal_state(
        self,
        view: PlanCardView,
        *,
        original_message_id: str,
        supports_update: bool,
        options: dict[str, Any] | None = None,
    ) -> tuple[Literal["update", "new_card"], EncodedCard, str]:
        """终态回写策略：返回 ('update'|'new_card', 载荷, 前置 lead_text)。"""

    @abstractmethod
    def decode_action(
        self,
        raw_payload: dict[str, Any],
        *,
        ref: ScopedChannelRef,
        sender_id: str,
        chat_id: str,
        event_message_id: str,
    ) -> CardActionEvent | None:
        """将平台点击回调解码为 CardActionEvent；非法/未知载荷安静返回 None（不抛异常）。"""
