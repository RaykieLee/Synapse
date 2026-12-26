"""结构化决策契约：类型、输入上下文与两级 Schema 校验。

决策模型产出 reply / clarify / readonly / direct / prepare / confirm / cancel /
amend / workflow 九类结构化 Decision；harness 依据决策发起 MCP 调用或计划
控制，模型不再主动调用业务工具。本模块不包含任何具体业务词、字段或
Schema，业务能力通过 ``DecisionCapabilities`` 注入。
"""

from __future__ import annotations

from copy import deepcopy
from typing import Annotated, Any, Literal

from jsonschema import Draft202012Validator
from jsonschema.exceptions import SchemaError
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator


class DecisionValidationError(ValueError):
    """决策与能力清单或参数 Schema 不一致。"""


class PlanControlConflict(DecisionValidationError):
    """模型输出了服务端当前并不存在的计划控制动作（确认/取消/修改）。"""

    code = "PLAN_CONTROL_WITHOUT_PENDING_PLAN"


class ReplyDecision(BaseModel):
    """闲聊或不需要系统事实的直接回答。"""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["reply"] = "reply"
    text: str = Field(min_length=1)
    status_query: bool = False


class ClarifyDecision(BaseModel):
    """对象不唯一或必填参数缺失时的澄清问题。"""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["clarify"] = "clarify"
    question: str = Field(min_length=1)
    status_query: bool = False


class ReadonlyDecision(BaseModel):
    """要求 harness 发起只读 MCP 调用。"""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["readonly"] = "readonly"
    tool_name: str = Field(min_length=1)
    arguments: dict[str, Any] = Field(default_factory=dict)


class DirectDecision(BaseModel):
    """要求 harness 调用一项明确披露且无需二次确认的直接执行工具。"""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["direct"] = "direct"
    tool_name: str = Field(min_length=1)
    arguments: dict[str, Any] = Field(default_factory=dict)


class PrepareDecision(BaseModel):
    """要求 harness 发起写动作预检。"""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["prepare"] = "prepare"
    action_type: str = Field(min_length=1)
    params: dict[str, Any] = Field(default_factory=dict)


class AmendDecision(BaseModel):
    """模型判断当前用户要求修改服务端待确认计划的参数。"""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["amend"] = "amend"
    action_type: str = Field(min_length=1)
    params: dict[str, Any] = Field(default_factory=dict)


class ConfirmDecision(BaseModel):
    """模型判断当前用户同意执行服务端待确认计划。"""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["confirm"] = "confirm"


class CancelDecision(BaseModel):
    """模型判断当前用户取消服务端待确认计划。"""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["cancel"] = "cancel"


class WorkflowStep(BaseModel):
    """组合决策中的单个只读或预检步骤。"""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1)
    kind: Literal["readonly", "prepare"]
    tool_name: str = ""
    arguments: dict[str, Any] = Field(default_factory=dict)
    action_type: str = ""
    params: dict[str, Any] = Field(default_factory=dict)
    depends_on: list[str] = Field(default_factory=list)
    bindings: dict[str, dict[str, str]] = Field(default_factory=dict)


class WorkflowDecision(BaseModel):
    """由能力清单中的组合规则约束的多步骤决策。"""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["workflow"] = "workflow"
    rule_id: str
    composition: Literal["dependent", "independent"]
    steps: list[WorkflowStep]
    on_error: Literal["stop"] = "stop"


def _first_error_detail(exc: ValidationError) -> str:
    """取第一条校验错误的“位置 + 说明”，用于纠正提示词。"""
    errors = exc.errors()
    if not errors:
        return "格式不合法"
    first = errors[0]
    location = "/".join(str(part) for part in first.get("loc") or ()) or "<root>"
    return f"{location}：{first.get('msg') or '格式不合法'}"


class SlottedDecision(BaseModel):
    """模型直接输出的决策结构：字段按 kind 分槽，未用到的槽位留空。

    模型侧不再面对“九选一”的判别联合——实测部分网关模型遇到联合类型时会
    把动作塌缩成某一个分支——而是同一个扁平对象；本类负责把槽位映射回内部
    八类决策，下游只认识内部类型，不感知模型输出的形态。
    """

    model_config = ConfigDict(extra="forbid")

    kind: Literal[
        "reply",
        "clarify",
        "readonly",
        "direct",
        "prepare",
        "amend",
        "confirm",
        "cancel",
        "workflow",
    ]
    text: str = ""
    status_query: bool = False
    question: str = ""
    readonly_tool_name: str = ""
    readonly_arguments: dict[str, Any] = Field(default_factory=dict)
    direct_tool_name: str = ""
    direct_arguments: dict[str, Any] = Field(default_factory=dict)
    prepare_action_type: str = ""
    prepare_params: dict[str, Any] = Field(default_factory=dict)
    rule_id: str = ""
    composition: str = ""
    steps: list[dict[str, Any]] = Field(default_factory=list)
    on_error: str = ""

    @model_validator(mode="before")
    @classmethod
    def _treat_null_slot_as_empty(cls, data: Any) -> Any:
        """未用到的槽位被填成 null 时按“留空”处理，避免无意义的纠正回合。"""
        if isinstance(data, dict):
            return {key: value for key, value in data.items() if value is not None}
        return data

    def to_decision(self) -> Decision:
        """按 kind 把槽位映射成内部决策；字段缺失或类型不符按契约错误处理。"""
        # 可选默认值会把“漏填”悄悄当成 false；状态查询必须显式表态。
        if (
            self.kind in {"reply", "clarify"}
            and "status_query" not in self.model_fields_set
        ):
            raise DecisionValidationError(
                f"结构化决策字段缺失：{self.kind} 必须显式提供 status_query"
            )
        try:
            if self.kind == "reply":
                return ReplyDecision(text=self.text, status_query=self.status_query)
            if self.kind == "clarify":
                return ClarifyDecision(
                    question=self.question, status_query=self.status_query
                )
            if self.kind == "readonly":
                return ReadonlyDecision(
                    tool_name=self.readonly_tool_name,
                    arguments=dict(self.readonly_arguments),
                )
            if self.kind == "direct":
                return DirectDecision(
                    tool_name=self.direct_tool_name,
                    arguments=dict(self.direct_arguments),
                )
            if self.kind in {"prepare", "amend"}:
                decision_cls = (
                    PrepareDecision if self.kind == "prepare" else AmendDecision
                )
                return decision_cls(
                    action_type=self.prepare_action_type,
                    params=dict(self.prepare_params),
                )
            if self.kind == "confirm":
                return ConfirmDecision()
            if self.kind == "cancel":
                return CancelDecision()
            return WorkflowDecision(
                rule_id=self.rule_id,
                composition=self.composition,
                steps=[WorkflowStep.model_validate(step) for step in self.steps],
                on_error=self.on_error or "stop",
            )
        except ValidationError as exc:
            raise DecisionValidationError(
                "结构化决策字段缺失或格式不合法：" + _first_error_detail(exc)
            ) from exc


class CompositionRule(BaseModel):
    """业务契约披露的一项组合规则。"""

    model_config = ConfigDict(extra="forbid")

    rule_id: str
    composition: str
    title: str = ""
    description: str = ""
    query_step: dict[str, Any] | None = None
    write_steps: list[dict[str, Any]] = Field(default_factory=list)
    requires_binding: bool = False
    fan_out: bool = False
    any_single_step: bool = False


Decision = Annotated[
    ReplyDecision
    | ClarifyDecision
    | ReadonlyDecision
    | DirectDecision
    | PrepareDecision
    | ConfirmDecision
    | CancelDecision
    | AmendDecision
    | WorkflowDecision,
    Field(discriminator="kind"),
]


class DecisionEnvelope(BaseModel):
    """供模型结构化输出使用的外层信封。"""

    model_config = ConfigDict(extra="forbid")

    decision: SlottedDecision


def parse_decision(raw: Any) -> Decision:
    """把模型原始结构化输出解析成内部决策。

    信封或槽位不符合契约时统一抛 ``DecisionValidationError``，交给上层走一次
    有界纠正；不能让 pydantic 的 ValidationError 漏出去，否则会被当成模型
    服务故障。
    """
    try:
        envelope = DecisionEnvelope.model_validate(raw)
    except ValidationError as exc:
        raise DecisionValidationError(
            "结构化输出不符合决策契约：" + _first_error_detail(exc)
        ) from exc
    return envelope.decision.to_decision()


class ReadonlyCapability(BaseModel):
    """一项只读能力的模型可见契约。"""

    model_config = ConfigDict(extra="forbid")

    tool_name: str
    description: str = ""
    input_schema: dict[str, Any]


class DirectCapability(BaseModel):
    """一项无需二次确认的直接执行能力契约。"""

    model_config = ConfigDict(extra="forbid")

    tool_name: str
    description: str = ""
    input_schema: dict[str, Any]


class PrepareCapability(BaseModel):
    """一项写动作的模型可见契约。"""

    model_config = ConfigDict(extra="forbid")

    action_type: str
    description: str = ""
    input_schema: dict[str, Any]
    wrapper_schema: dict[str, Any]


class DecisionCapabilities(BaseModel):
    """本轮决策模型可见的能力清单。"""

    model_config = ConfigDict(extra="forbid")

    readonly: list[ReadonlyCapability] = Field(default_factory=list)
    direct_actions: list[DirectCapability] = Field(default_factory=list)
    prepare_actions: list[PrepareCapability] = Field(default_factory=list)
    composition_rules: list[CompositionRule] = Field(default_factory=list)
    prepare_tool: str = ""


class PlannerMessage(BaseModel):
    """决策输入里裁剪后的对话文本。"""

    model_config = ConfigDict(extra="forbid")

    role: Literal["user", "assistant"]
    text: str


class PublicPlanView(BaseModel):
    """交给决策模型的用户可见计划视图，不含票据或真实对象引用。"""

    model_config = ConfigDict(extra="forbid")

    plan_id: str
    state: str
    presentation: dict[str, Any] = Field(default_factory=dict)
    expires_at: str = ""


class PublicUserIdentity(BaseModel):
    """可进入模型上下文的当前用户公开身份。"""

    model_config = ConfigDict(extra="forbid")

    user_id: str = ""
    name: str = ""
    department: str = ""
    posts: list[str] = Field(default_factory=list)
    preferred_address: str = ""


class PendingAttachmentContext(BaseModel):
    """附件在模型上下文中只暴露短引用、展示名与上传时间。"""

    model_config = ConfigDict(extra="forbid")

    ref: str
    name: str
    display_name: str = ""
    upload_time: str = ""


class TrustedDecisionContext(BaseModel):
    """每轮现算、不可由历史伪造的决策可信上下文。"""

    model_config = ConfigDict(extra="forbid")

    current_user: PublicUserIdentity = Field(default_factory=PublicUserIdentity)
    server_time: str = ""
    server_time_display: str = ""
    timezone: str = "Asia/Shanghai"
    pending_attachments: list[PendingAttachmentContext] = Field(default_factory=list)


class ReadonlyObservation(BaseModel):
    """一次真实只读调用后的不可变观察事实。"""

    model_config = ConfigDict(extra="forbid")

    sequence: int
    tool_name: str
    visible_arguments: dict[str, Any] = Field(default_factory=dict)
    action_result: str
    visible_payload: dict[str, Any] = Field(default_factory=dict)
    track_id: str = ""


class DirectObservation(BaseModel):
    """一次直接执行工具调用的不可变结果观察。"""

    model_config = ConfigDict(extra="forbid")

    sequence: int
    tool_name: str
    visible_arguments: dict[str, Any] = Field(default_factory=dict)
    action_result: str
    visible_payload: dict[str, Any] = Field(default_factory=dict)
    track_id: str = ""


class PrepareFailureFeedback(BaseModel):
    """一次可恢复的 prepare 失败反馈，供决策模型生成修正候选。"""

    model_config = ConfigDict(extra="forbid")

    action_type: str
    code: str = ""
    message: str = ""
    params: dict[str, Any] = Field(default_factory=dict)
    repair: dict[str, Any] = Field(default_factory=dict)
    attempt: int = 0
    attempts_used: int = 0
    max_attempts: int = 0
    closed: bool = False


class PlannerInput(BaseModel):
    """DecisionPlanner 的完整输入契约。"""

    model_config = ConfigDict(extra="forbid")

    current_user_text: str
    history: list[PlannerMessage] = Field(default_factory=list)
    capabilities: DecisionCapabilities
    pending_plan: PublicPlanView | None = None
    pending_plan_requires_choice: bool = False
    latest_plan: PublicPlanView | None = None
    trusted_context: TrustedDecisionContext = Field(
        default_factory=TrustedDecisionContext
    )
    observations: list[ReadonlyObservation] = Field(default_factory=list)
    direct_observations: list[DirectObservation] = Field(default_factory=list)
    # 同一会话此前轮次成功只读工具返回的真实结果（已裁剪）；
    # 用于复用其中的对象编号，不代替本轮新查询。
    previous_observations: list[ReadonlyObservation] = Field(default_factory=list)
    prepare_feedback: list[PrepareFailureFeedback] = Field(default_factory=list)
    skill_instructions: list[str] = Field(default_factory=list)
    readonly_used: int = 0
    max_readonly_calls: int = 8
    prepare_used: bool = False
    system_prompt: str = ""


def find_readonly(
    capabilities: DecisionCapabilities, tool_name: str
) -> ReadonlyCapability:
    matches = [item for item in capabilities.readonly if item.tool_name == tool_name]
    if len(matches) != 1:
        raise DecisionValidationError(f"只读工具 {tool_name!r} 不在本轮能力清单中")
    return matches[0]


def find_prepare(
    capabilities: DecisionCapabilities, action_type: str
) -> PrepareCapability:
    matches = [
        item for item in capabilities.prepare_actions if item.action_type == action_type
    ]
    if len(matches) != 1:
        raise DecisionValidationError(f"写动作 {action_type!r} 不在本轮能力清单中")
    return matches[0]


def find_direct(capabilities: DecisionCapabilities, tool_name: str) -> DirectCapability:
    """按工具名查询本轮披露的直接执行能力。"""
    matches = [
        item for item in capabilities.direct_actions if item.tool_name == tool_name
    ]
    if len(matches) != 1:
        raise DecisionValidationError(f"直接执行工具 {tool_name!r} 不在本轮能力清单中")
    return matches[0]


def validate_json_schema(value: Any, schema: dict[str, Any], label: str) -> None:
    """按 MCP 原 Schema 校验参数；Schema 非法按契约错误处理。"""
    if not isinstance(schema, dict) or schema.get("type") != "object":
        raise DecisionValidationError(f"{label} 的 Schema 必须为 object")
    try:
        Draft202012Validator.check_schema(schema)
    except SchemaError as exc:
        raise DecisionValidationError(f"{label} 的 Schema 非法：{exc.message}") from exc
    errors = sorted(
        Draft202012Validator(schema).iter_errors(value),
        key=lambda item: list(item.path),
    )
    if errors:
        first = errors[0]
        location = "/".join(str(part) for part in first.path) or "<root>"
        raise DecisionValidationError(
            f"{label} 参数不合法（{location}）：{first.message}"
        )


def _workflow_error(code: str, message: str) -> DecisionValidationError:
    return DecisionValidationError(f"{code}：{message}")


def _workflow_rule(
    decision: WorkflowDecision,
    capabilities: DecisionCapabilities,
) -> CompositionRule:
    matches = [
        rule
        for rule in capabilities.composition_rules
        if rule.rule_id == decision.rule_id
    ]
    if len(matches) != 1:
        raise _workflow_error(
            "WORKFLOW_RULE_UNKNOWN",
            f"组合规则 {decision.rule_id!r} 不在本轮能力清单中",
        )
    return matches[0]


def _validate_workflow_step_shape(decision: WorkflowDecision) -> None:
    if decision.on_error != "stop":
        raise _workflow_error(
            "WORKFLOW_STEP_KIND_INVALID",
            "组合决策的 on_error 只能是 stop",
        )
    seen: set[str] = set()
    for step in decision.steps:
        if not str(step.id or "").strip() or step.id in seen:
            raise _workflow_error(
                "WORKFLOW_STEP_KIND_INVALID",
                "组合步骤 id 必须非空且不得重复",
            )
        seen.add(step.id)
        if step.kind not in {"readonly", "prepare"}:
            raise _workflow_error(
                "WORKFLOW_STEP_KIND_INVALID",
                f"步骤 {step.id!r} 的 kind 只能为 readonly 或 prepare",
            )
        tool_name = str(step.tool_name or "").strip()
        action_type = str(step.action_type or "").strip()
        if tool_name and action_type:
            raise _workflow_error(
                "WORKFLOW_STEP_KIND_INVALID",
                f"步骤 {step.id!r} 不能同时填写 tool_name 与 action_type",
            )
        if step.kind == "readonly" and (not tool_name or action_type):
            raise _workflow_error(
                "WORKFLOW_STEP_KIND_INVALID",
                f"只读步骤 {step.id!r} 必须且只能填写 tool_name",
            )
        if step.kind == "prepare" and (not action_type or tool_name):
            raise _workflow_error(
                "WORKFLOW_STEP_KIND_INVALID",
                f"预检步骤 {step.id!r} 必须且只能填写 action_type",
            )
        if not isinstance(step.arguments, dict) or not isinstance(step.params, dict):
            raise _workflow_error(
                "WORKFLOW_STEP_KIND_INVALID",
                f"步骤 {step.id!r} 的 arguments/params 必须为对象",
            )
        if not isinstance(step.depends_on, list) or not isinstance(step.bindings, dict):
            raise _workflow_error(
                "WORKFLOW_STEP_KIND_INVALID",
                f"步骤 {step.id!r} 的依赖或绑定格式非法",
            )


def _workflow_write_steps(rule: CompositionRule) -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = []
    for item in rule.write_steps:
        if not isinstance(item, dict) or not str(item.get("action_type") or "").strip():
            raise _workflow_error(
                "WORKFLOW_ORDER_UNSUPPORTED",
                f"规则 {rule.rule_id!r} 的写步骤契约非法",
            )
        result.append(item)
    return result


def _validate_workflow_order(
    decision: WorkflowDecision,
    rule: CompositionRule,
    capabilities: DecisionCapabilities,
) -> list[dict[str, Any]]:
    if decision.composition != rule.composition:
        raise _workflow_error(
            "WORKFLOW_ORDER_UNSUPPORTED",
            f"规则 {rule.rule_id!r} 的 composition 不匹配",
        )
    write_steps = _workflow_write_steps(rule)
    steps = decision.steps
    query_step = rule.query_step
    if query_step is not None:
        if (
            not isinstance(query_step, dict)
            or not str(query_step.get("tool_name") or "").strip()
        ):
            raise _workflow_error(
                "WORKFLOW_ORDER_UNSUPPORTED",
                f"规则 {rule.rule_id!r} 的查询步骤契约非法",
            )
        if len(steps) != len(write_steps) + 1 or not steps:
            raise _workflow_error(
                "WORKFLOW_ORDER_UNSUPPORTED",
                f"规则 {rule.rule_id!r} 要求一个查询步骤和 {len(write_steps)} 个写步骤",
            )
        first = steps[0]
        if first.kind != "readonly" or first.tool_name != str(
            query_step.get("tool_name") or ""
        ):
            raise _workflow_error(
                "WORKFLOW_ORDER_UNSUPPORTED",
                f"规则 {rule.rule_id!r} 的第一步必须使用指定查询工具",
            )
        for step, expected in zip(steps[1:], write_steps, strict=True):
            if step.kind != "prepare" or step.action_type != expected["action_type"]:
                raise _workflow_error(
                    "WORKFLOW_ORDER_UNSUPPORTED",
                    f"规则 {rule.rule_id!r} 的写步骤顺序或动作类型不匹配",
                )
        return write_steps

    if rule.composition == "independent" or rule.any_single_step:
        if not rule.any_single_step or len(steps) < 2:
            raise _workflow_error(
                "WORKFLOW_ORDER_UNSUPPORTED",
                "独立动作组合至少需要两个预检步骤",
            )
        allowed = {item.action_type for item in capabilities.prepare_actions}
        for step in steps:
            if step.kind != "prepare":
                raise _workflow_error(
                    "WORKFLOW_ORDER_UNSUPPORTED",
                    "独立动作组合不允许只读步骤",
                )
            if step.depends_on or step.bindings:
                raise _workflow_error(
                    "WORKFLOW_ORDER_UNSUPPORTED",
                    "独立动作步骤不允许依赖或绑定",
                )
            if step.action_type not in allowed:
                raise _workflow_error(
                    "WORKFLOW_ORDER_UNSUPPORTED",
                    f"动作 {step.action_type!r} 不在本轮预检白名单中",
                )
        return write_steps

    if len(steps) != len(write_steps) or not write_steps:
        raise _workflow_error(
            "WORKFLOW_ORDER_UNSUPPORTED",
            f"规则 {rule.rule_id!r} 的步骤数量不匹配",
        )
    for step, expected in zip(steps, write_steps, strict=True):
        if step.kind != "prepare" or step.action_type != expected["action_type"]:
            raise _workflow_error(
                "WORKFLOW_ORDER_UNSUPPORTED",
                f"规则 {rule.rule_id!r} 的写步骤顺序或动作类型不匹配",
            )
    return write_steps


def _validate_workflow_dependencies(decision: WorkflowDecision) -> None:
    seen: set[str] = set()
    for step in decision.steps:
        for dependency in step.depends_on:
            if not isinstance(dependency, str) or dependency not in seen:
                raise _workflow_error(
                    "WORKFLOW_ORDER_UNSUPPORTED",
                    f"步骤 {step.id!r} 引用了不存在或未先执行的依赖",
                )
        seen.add(step.id)


def _validate_workflow_bindings(
    decision: WorkflowDecision,
    rule: CompositionRule,
    write_steps: list[dict[str, Any]],
) -> None:
    prepare_steps = [step for step in decision.steps if step.kind == "prepare"]
    query_step = rule.query_step
    if query_step is None:
        if any(step.bindings for step in prepare_steps):
            raise _workflow_error(
                "WORKFLOW_BINDING_REQUIRED",
                "无查询步骤的组合不能声明结果绑定",
            )
        return
    query_id = decision.steps[0].id
    query_output = str(query_step.get("output") or "").strip()
    if rule.requires_binding and not query_output:
        raise _workflow_error(
            "WORKFLOW_ORDER_UNSUPPORTED",
            f"规则 {rule.rule_id!r} 缺少查询输出名",
        )
    for step, write_step in zip(prepare_steps, write_steps, strict=True):
        bind = write_step.get("bind")
        if not isinstance(bind, dict):
            raise _workflow_error(
                "WORKFLOW_ORDER_UNSUPPORTED",
                f"规则 {rule.rule_id!r} 的绑定契约非法",
            )
        if rule.requires_binding and query_id not in step.depends_on:
            raise _workflow_error(
                "WORKFLOW_BINDING_REQUIRED",
                f"步骤 {step.id!r} 必须依赖查询步骤 {query_id!r}",
            )
        for parameter, source in bind.items():
            if source != query_output:
                raise _workflow_error(
                    "WORKFLOW_ORDER_UNSUPPORTED",
                    f"规则 {rule.rule_id!r} 的参数绑定输出不一致",
                )
            binding = step.bindings.get(str(parameter))
            if not isinstance(binding, dict):
                raise _workflow_error(
                    "WORKFLOW_BINDING_REQUIRED",
                    f"步骤 {step.id!r} 缺少参数 {parameter!r} 的结果绑定",
                )
            if (
                str(binding.get("from_step") or "") != query_id
                or str(binding.get("output") or "") != query_output
            ):
                raise _workflow_error(
                    "WORKFLOW_BINDING_REQUIRED",
                    f"参数 {parameter!r} 必须绑定查询步骤和 {query_output!r} 输出",
                )
            if parameter in step.params:
                raise _workflow_error(
                    "WORKFLOW_BINDING_REQUIRED",
                    f"参数 {parameter!r} 必须通过 bindings 引用查询结果，"
                    "不能直接写入 params",
                )
        unexpected = set(step.bindings) - set(bind)
        if unexpected:
            raise _workflow_error(
                "WORKFLOW_BINDING_REQUIRED",
                f"步骤 {step.id!r} 包含规则未声明的绑定参数",
            )


def _workflow_params_for_step(
    step: WorkflowStep,
    write_step: dict[str, Any] | None,
) -> tuple[dict[str, Any], set[str]]:
    params = dict(step.params)
    bound = set()
    if write_step is not None and isinstance(write_step.get("bind"), dict):
        bound = {str(key) for key in write_step["bind"]}
    for key in bound:
        params.pop(key, None)
    return params, bound


def _validate_workflow_params(
    decision: WorkflowDecision,
    capabilities: DecisionCapabilities,
    rule: CompositionRule,
    write_steps: list[dict[str, Any]],
) -> None:
    query_offset = 0 if rule.query_step is None else 1
    readonly_capabilities = {item.tool_name: item for item in capabilities.readonly}
    prepare_capabilities = {
        item.action_type: item for item in capabilities.prepare_actions
    }
    for index, step in enumerate(decision.steps):
        try:
            if step.kind == "readonly":
                capability = readonly_capabilities.get(step.tool_name)
                if capability is None:
                    raise _workflow_error(
                        "WORKFLOW_ORDER_UNSUPPORTED",
                        f"只读工具 {step.tool_name!r} 不在本轮能力清单中",
                    )
                validate_json_schema(
                    step.arguments,
                    capability.input_schema,
                    f"组合只读步骤 {step.id}",
                )
                continue
            capability = prepare_capabilities.get(step.action_type)
            if capability is None:
                raise _workflow_error(
                    "WORKFLOW_ORDER_UNSUPPORTED",
                    f"写动作 {step.action_type!r} 不在本轮能力清单中",
                )
            write_index = index - query_offset
            write_step = (
                write_steps[write_index]
                if 0 <= write_index < len(write_steps)
                else None
            )
            params, bound = _workflow_params_for_step(step, write_step)
            schema = deepcopy(capability.input_schema)
            required = schema.get("required")
            if isinstance(required, list):
                schema["required"] = [item for item in required if item not in bound]
            validate_json_schema(
                params,
                schema,
                f"组合预检步骤 {step.id} 内部参数",
            )
            validate_json_schema(
                {
                    "action_type": step.action_type,
                    "params": params,
                },
                capability.wrapper_schema,
                "通用 prepare 入口参数",
            )
        except DecisionValidationError as exc:
            if str(exc).startswith("WORKFLOW_"):
                raise
            raise _workflow_error(
                "WORKFLOW_PARAM_INVALID",
                f"步骤 {step.id!r} 参数不合法：{exc}",
            ) from exc


def _validate_workflow_decision(
    decision: WorkflowDecision,
    capabilities: DecisionCapabilities,
) -> None:
    rule = _workflow_rule(decision, capabilities)
    _validate_workflow_step_shape(decision)
    write_steps = _validate_workflow_order(decision, rule, capabilities)
    _validate_workflow_dependencies(decision)
    _validate_workflow_bindings(decision, rule, write_steps)
    _validate_workflow_params(decision, capabilities, rule, write_steps)


def validate_plan_control(
    decision: Decision,
    pending_plan: PublicPlanView | None,
) -> Decision:
    """没有待确认计划时，禁止模型输出 confirm / cancel / amend。

    模型可能因为历史里出现过计划、或用户说了“确认”就误判；服务端此刻并没有
    可执行计划，继续走下去只能落到“计划不存在”。这里把该事实做成确定性校验，
    让上层退回模型基于本轮输入重判一次，意图不明确时应当向用户澄清。
    """
    if pending_plan is None and isinstance(
        decision, (ConfirmDecision, CancelDecision, AmendDecision)
    ):
        raise PlanControlConflict(
            "当前没有待确认计划，不能输出 confirm/cancel/amend；"
            "请基于本轮输入重新判断用户意图，需要补充信息时用 clarify 澄清"
        )
    return decision


def validate_decision(
    decision: Decision,
    capabilities: DecisionCapabilities,
) -> Decision:
    """按能力清单与两级 Schema 校验决策。"""
    if isinstance(decision, WorkflowDecision):
        _validate_workflow_decision(decision, capabilities)
        return decision
    if isinstance(decision, ReadonlyDecision):
        capability = find_readonly(capabilities, decision.tool_name)
        validate_json_schema(
            decision.arguments,
            capability.input_schema,
            f"只读工具 {decision.tool_name}",
        )
        return decision
    if isinstance(decision, DirectDecision):
        capability = find_direct(capabilities, decision.tool_name)
        validate_json_schema(
            decision.arguments,
            capability.input_schema,
            f"直接执行工具 {decision.tool_name}",
        )
        return decision
    if isinstance(decision, (PrepareDecision, AmendDecision)):
        capability = find_prepare(capabilities, decision.action_type)
        validate_json_schema(
            decision.params,
            capability.input_schema,
            f"写动作 {decision.action_type} 内部参数",
        )
        wrapper = {
            "action_type": decision.action_type,
            "params": decision.params,
        }
        validate_json_schema(
            wrapper,
            capability.wrapper_schema,
            "通用 prepare 入口参数",
        )
        return decision
    return decision


__all__ = [
    "AmendDecision",
    "CancelDecision",
    "ClarifyDecision",
    "CompositionRule",
    "ConfirmDecision",
    "Decision",
    "DecisionCapabilities",
    "DecisionEnvelope",
    "DecisionValidationError",
    "DirectCapability",
    "DirectDecision",
    "DirectObservation",
    "PendingAttachmentContext",
    "PlanControlConflict",
    "PlannerInput",
    "PlannerMessage",
    "PrepareCapability",
    "PrepareDecision",
    "PrepareFailureFeedback",
    "PublicPlanView",
    "PublicUserIdentity",
    "ReadonlyCapability",
    "ReadonlyDecision",
    "ReadonlyObservation",
    "ReplyDecision",
    "SlottedDecision",
    "TrustedDecisionContext",
    "WorkflowDecision",
    "WorkflowStep",
    "find_direct",
    "find_prepare",
    "find_readonly",
    "parse_decision",
    "validate_decision",
    "validate_json_schema",
    "validate_plan_control",
]
