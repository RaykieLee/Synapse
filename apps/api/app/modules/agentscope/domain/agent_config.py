"""Synapse's typed representation of AgentScope 2.0.13 text agent settings."""

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

PermissionMode = Literal["default", "accept_edits", "explore", "bypass", "dont_ask"]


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


class AgentTeamConfig(ConfigModel):
    enabled: bool = False
    max_members: int = Field(default=3, ge=1, le=10)


class AgentMemoryConfig(ConfigModel):
    enabled: bool = False
    mode: Literal["static_control", "agent_control", "both"] = "both"
    top_k: int = Field(default=5, ge=1, le=20)


class AgentReplyBudget(ConfigModel):
    enabled: bool = False
    token_budget: float = Field(default=10000, ge=1, le=1_000_000)
    input_token_weight: float = Field(default=1, gt=0, le=100)
    output_token_weight: float = Field(default=1, gt=0, le=100)


class AgentBehavior(ConfigModel):
    chat_config: AgentChatConfig = Field(default_factory=AgentChatConfig)
    permission_mode: PermissionMode = "default"
    team: AgentTeamConfig = Field(default_factory=AgentTeamConfig)
    reme: AgentMemoryConfig = Field(default_factory=AgentMemoryConfig)
    reply_budget: AgentReplyBudget = Field(default_factory=AgentReplyBudget)
    tracing_enabled: bool = False

    @classmethod
    def from_resource(cls, config: dict):
        return cls.model_validate(
            {key: config[key] for key in cls.model_fields if key in config}
        )


class AgentBehaviorPatch(ConfigModel):
    chat_config: AgentChatConfig | None = None
    permission_mode: PermissionMode | None = None
    team: AgentTeamConfig | None = None
    reme: AgentMemoryConfig | None = None
    reply_budget: AgentReplyBudget | None = None
    tracing_enabled: bool | None = None
