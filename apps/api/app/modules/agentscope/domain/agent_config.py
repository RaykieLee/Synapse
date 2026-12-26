"""Synapse's typed representation of AgentScope 2.0.13 text agent settings."""

from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

PermissionMode = Literal["default", "accept_edits", "explore", "bypass", "dont_ask"]
MemoryEngine = Literal["reme", "agentic", "mem0"]


class ConfigModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class ChatContextConfig(ConfigModel):
    trigger_ratio: float = Field(default=0.8, gt=0, le=0.9)
    reserve_ratio: float = Field(default=0.1, gt=0, lt=0.9)
    context_buffer_ratio: float = Field(default=0.2, ge=0, le=1)
    compression_prompt: str | None = Field(default=None, max_length=16000)
    summary_template: str | None = Field(default=None, max_length=16000)
    summary_schema: dict[str, Any] | None = None
    tool_result_limit: int = Field(default=50000, ge=0)
    compression_fallback_to_truncation: bool = True
    compression_tool_enabled: bool = False
    max_image_num: int = Field(default=5, ge=0)

    @model_validator(mode="after")
    def valid_ratios(self):
        if max(self.reserve_ratio, self.context_buffer_ratio) >= self.trigger_ratio:
            raise ValueError(
                "Reserve and buffer ratios must be below the trigger ratio"
            )
        return self


class ChatReactConfig(ConfigModel):
    max_iters: int = Field(default=50, ge=0, le=500)
    structured_output_grace_iters: int = Field(default=5, gt=0, le=50)
    stop_on_reject: bool = False
    interruption_message: str = Field(
        default="I notice the interruption. How can I help you?", max_length=2000
    )
    interruption_raise_cancelled_error: bool = False


class ChatInviteConfig(ConfigModel):
    invitable: bool = False
    invite_description: str | None = Field(default=None, max_length=2000)

    @model_validator(mode="after")
    def description_required(self):
        if self.invitable and not (self.invite_description or "").strip():
            raise ValueError("An invitable agent needs an invitation description")
        return self


class AgentChatConfig(ConfigModel):
    context_config: ChatContextConfig = Field(default_factory=ChatContextConfig)
    react_config: ChatReactConfig = Field(default_factory=ChatReactConfig)
    invite_config: ChatInviteConfig = Field(default_factory=ChatInviteConfig)


class AgentInjectionConfig(ConfigModel):
    """P0.1: AgentScope 2.0.13 Environment Awareness (`InjectionConfig`)."""

    enabled: bool = True
    timezone: str = Field(default="Asia/Shanghai", min_length=1, max_length=64)
    time_interval: float = Field(default=0.5, ge=0, le=168)
    tool_retries_limit: int = Field(default=3, ge=3, le=20)
    context_buffer_ratio: float | None = Field(default=None, ge=0, le=1)
    emit_hint_event: bool = True


class AgentToolGroupConfig(ConfigModel):
    """P1.5: AgentScope 2.0.13 `ToolGroup` / `reset_tools` meta-tool definition."""

    name: str = Field(min_length=1, max_length=64)
    description: str = Field(default="", max_length=500)
    instructions: str = Field(default="", max_length=2000)
    tool_patterns: list[str] = Field(default_factory=list, max_length=50)

    @model_validator(mode="after")
    def valid_name(self):
        cleaned = self.name.strip()
        if not cleaned or cleaned == "basic":
            raise ValueError("Tool group name must be non-empty and not 'basic'")
        self.name = cleaned
        return self


class AgentA2AConfig(ConfigModel):
    """P1.7: Remote Agent2Agent (A2A) proxy configuration."""

    enabled: bool = False
    agent_card_url: str | None = Field(default=None, max_length=1024)
    auth_header_name: str | None = Field(default=None, max_length=120)
    timeout_seconds: int = Field(default=60, ge=5, le=300)
    resolved_name: str | None = Field(default=None, max_length=160)
    resolved_description: str | None = Field(default=None, max_length=1000)
    resolved_protocol_version: str | None = Field(default=None, max_length=32)

    @model_validator(mode="after")
    def validate_url(self):
        if self.agent_card_url:
            stripped = self.agent_card_url.strip()
            if not stripped.startswith(("http://", "https://")):
                raise ValueError(
                    "A2A Agent Card URL must start with http:// or https://"
                )
            self.agent_card_url = stripped
        if self.enabled and not self.agent_card_url:
            raise ValueError("Enabling A2A requires an agent_card_url")
        return self


class AgentGoalPipelineConfig(ConfigModel):
    """P1.8: AgentScope 2.0.13 `GoalPipeline` (Executor + Verifier loop)."""

    enabled: bool = False
    verifier_agent_id: UUID | None = None
    max_iters: int = Field(default=3, ge=1, le=20)
    max_retries: int = Field(default=2, ge=1, le=10)
    verifier_reset_context: bool = True
    acceptance_criteria: str = Field(default="", max_length=4000)

    @model_validator(mode="after")
    def validate_verifier(self):
        if self.enabled and self.verifier_agent_id is None:
            raise ValueError("Enabling Goal Pipeline requires a verifier_agent_id")
        return self


class AgentTeamConfig(ConfigModel):
    enabled: bool = False
    max_members: int = Field(default=3, ge=1, le=10)


class AgentMemoryConfig(ConfigModel):
    enabled: bool = False
    engine: MemoryEngine = "reme"
    mode: Literal["static_control", "agent_control", "both"] = "both"
    top_k: int = Field(default=5, ge=1, le=20)
    memory_dir: str = Field(default="Memory", min_length=1, max_length=64)


class AgentReplyBudget(ConfigModel):
    enabled: bool = False
    token_budget: float = Field(default=10000, ge=1, le=1_000_000)
    input_token_weight: float = Field(default=1, gt=0, le=100)
    output_token_weight: float = Field(default=1, gt=0, le=100)


class DecisionService(ConfigModel):
    resource_id: UUID
    prepare_tool: str = Field(min_length=1, max_length=120)
    allowed_domains: list[str] = Field(default_factory=list, max_length=64)
    direct_tools: list[str] = Field(default_factory=list, max_length=64)
    readonly_tools: list[str] = Field(default_factory=list, max_length=128)


class AgentBehavior(ConfigModel):
    engine: Literal["native_react", "builtin.harness.structured_decision"] = (
        "native_react"
    )
    decision_services: dict[str, DecisionService] = Field(
        default_factory=dict, max_length=16
    )

    chat_config: AgentChatConfig = Field(default_factory=AgentChatConfig)
    permission_mode: PermissionMode = "default"
    team: AgentTeamConfig = Field(default_factory=AgentTeamConfig)
    reme: AgentMemoryConfig = Field(default_factory=AgentMemoryConfig)
    reply_budget: AgentReplyBudget = Field(default_factory=AgentReplyBudget)
    tracing_enabled: bool = False
    injection_config: AgentInjectionConfig = Field(default_factory=AgentInjectionConfig)
    plan_tools_enabled: bool = False
    offload_enabled: bool = True
    tool_groups: list[AgentToolGroupConfig] = Field(default_factory=list, max_length=20)
    a2a_config: AgentA2AConfig = Field(default_factory=AgentA2AConfig)
    goal_pipeline: AgentGoalPipelineConfig = Field(
        default_factory=AgentGoalPipelineConfig
    )

    @classmethod
    def from_resource(cls, config: dict):
        return cls.model_validate(
            {key: config[key] for key in cls.model_fields if key in config}
        )


class AgentBehaviorPatch(ConfigModel):
    engine: Literal["native_react", "builtin.harness.structured_decision"] | None = None
    decision_services: dict[str, DecisionService] | None = Field(
        default=None, max_length=16
    )

    chat_config: AgentChatConfig | None = None
    permission_mode: PermissionMode | None = None
    team: AgentTeamConfig | None = None
    reme: AgentMemoryConfig | None = None
    reply_budget: AgentReplyBudget | None = None
    tracing_enabled: bool | None = None
    injection_config: AgentInjectionConfig | None = None
    plan_tools_enabled: bool | None = None
    offload_enabled: bool | None = None
    tool_groups: list[AgentToolGroupConfig] | None = None
    a2a_config: AgentA2AConfig | None = None
    goal_pipeline: AgentGoalPipelineConfig | None = None
