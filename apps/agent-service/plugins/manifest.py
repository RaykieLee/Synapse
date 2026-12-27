"""Manifest parsing never imports or executes the uploaded package."""

import platform
from importlib.metadata import version
from typing import Any, Literal, Self

import yaml
from packaging.specifiers import InvalidSpecifier, SpecifierSet
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    ValidationError,
    field_validator,
    model_validator,
)

SYNAPSE_PLUGIN_API_VERSION = "1.0.0"
PluginType = Literal["agent_engine", "im_channel", "card_codec", "domain_pack"]
TrustTier = Literal["platform_builtin", "tenant_verified", "workspace_custom"]
IsolationMode = Literal["in_process", "subprocess", "k8s_sandbox", "data_only"]
LifecycleState = Literal["draft", "verified", "active", "deprecated", "yanked"]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, hide_input_in_errors=True)


class PluginCompatibility(Strict):
    synapse_plugin_api: str = ">=1.0.0,<2.0.0"
    agentscope: str = "==2.0.13"
    python: str = ">=3.12,<3.15"


class PluginEntrypoint(Strict):
    module: str = ""
    symbol: str = ""
    isolation_mode: IsolationMode

    @field_validator("module", "symbol")
    @classmethod
    def valid_path(cls, value: str) -> str:
        if value and not all(part.isidentifier() for part in value.split(".")):
            raise ValueError("expected a Python identifier")
        return value


class Vendor(Strict):
    name: str
    contact: str


class Artifact(Strict):
    format: Literal["whl", "zip"]
    sha256: str | None = Field(default=None, pattern="^[a-f0-9]{64}$")
    size_limit_mb: int = Field(16, ge=1, le=16)


class ModelGateway(Strict):
    roles: list[str] = []
    max_calls_per_turn: int = Field(12, ge=0, le=64)


class McpProxy(Strict):
    allowed_service_aliases: list[str] = []
    allow_stdio: Literal[False] = False


class Toggle(Strict):
    enabled: bool = False


class KvStore(Toggle):
    max_bytes_per_session: int = Field(65536, ge=0, le=262144)


class Events(Strict):
    emit_custom_events: bool = False
    emit_traces: bool = False


class Network(Strict):
    mode: Literal["none", "proxy_allowlist"] = "none"
    allowlist_domains: list[str] = []


class Filesystem(Strict):
    mode: Literal["none", "read_only_bundle", "scratch_tmp_16mb"] = "none"


class PluginPermissions(Strict):
    model_gateway: ModelGateway = ModelGateway()
    mcp_proxy: McpProxy = McpProxy()
    plan_store: Toggle = Toggle()
    kv_store: KvStore = KvStore()
    events: Events = Events()
    network_egress: Network = Network()
    filesystem: Filesystem = Filesystem()


class RuntimeCheck(Strict):
    timeout_ms: int = Field(2000, ge=1, le=30000)
    interval_seconds: int = Field(30, ge=1)
    startup_grace_seconds: int = Field(10, ge=0)


class ManifestCheck(Strict):
    mode: Literal["manifest_only"]
    timeout_seconds: int = Field(5, ge=1, le=30)


class CredentialSlot(Strict):
    slot: str = Field(pattern="^[a-zA-Z0-9_.-]{1,96}$")
    type: Literal["bearer_or_header"]
    required: bool


class Service(Strict):
    slot: str = Field(pattern="^[a-zA-Z0-9_.-]{1,96}$")
    expected_server_name: str | None = None
    contract_version: Literal["2.0"]
    transport: Literal["http"]
    endpoint_param: str = Field(pattern="^[A-Z][A-Z0-9_]*$")
    auth_credential_ref: CredentialSlot
    prepare_tool: str
    timeout_seconds: float = Field(15, gt=0, le=120)


class DomainPack(Strict):
    zero_code: Literal[True]
    contract_version: Literal["2.0"]
    compatible_engines: list[str]
    integrity: dict[str, Any]
    mcp_services: list[Service]
    disclosure: dict[str, Any]
    prompts: dict[str, Any]
    notifications: dict[str, Any]
    attachment_refs: dict[str, Any]
    recommended_agent_defaults: dict[str, Any]

    @field_validator("recommended_agent_defaults")
    @classmethod
    def validate_defaults(cls, values):
        domains = values.get("prepare_action_domains", [])
        if not isinstance(domains, list) or not all(
            isinstance(d, str) and d for d in domains
        ):
            raise ValueError("prepare_action_domains must be a list of domain names")
        if type(values.get("retain_readonly_results", False)) is not bool:
            raise ValueError("retain_readonly_results must be boolean")
        return values


class PluginManifest(Strict):
    schema_version: Literal["1.0"]
    id: str = Field(pattern=r"^[a-z0-9][a-z0-9._-]{2,95}$")
    display_name: str = Field(min_length=1, max_length=120)
    version: str = Field(
        max_length=64,
        pattern=r"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$",
    )
    plugin_type: PluginType
    trust_tier_requested: TrustTier = "workspace_custom"
    description: str = Field(default="", max_length=1000)
    vendor: Vendor | None = None
    compatibility: PluginCompatibility = PluginCompatibility()
    entrypoint: PluginEntrypoint
    artifact: Artifact
    permissions: PluginPermissions = PluginPermissions()
    config_schema: dict[str, Any] = {"type": "object", "properties": {}}
    health_check: RuntimeCheck | ManifestCheck = RuntimeCheck()
    domain_pack: DomainPack | None = None

    @model_validator(mode="after")
    def validate_kind(self) -> Self:
        entry = self.entrypoint
        if self.plugin_type == "domain_pack":
            if (
                not self.domain_pack
                or entry.isolation_mode != "data_only"
                or entry.module
                or entry.symbol
                or not isinstance(self.health_check, ManifestCheck)
            ):
                raise ValueError(
                    "domain_pack requires a data-only entrypoint and manifest check"
                )
            slots = [service.slot for service in self.domain_pack.mcp_services]
            if len(slots) != len(set(slots)) or set(slots) != set(
                self.permissions.mcp_proxy.allowed_service_aliases
            ):
                raise ValueError("mcp_services must match granted aliases")
        elif (
            self.domain_pack
            or entry.isolation_mode == "data_only"
            or not entry.symbol.isidentifier()
            or not all(part.isidentifier() for part in entry.module.split("."))
            or not isinstance(self.health_check, RuntimeCheck)
        ):
            raise ValueError("code plugins require a module, symbol and runtime check")
        return self

    def required_bindings(self) -> set[str]:
        if not self.domain_pack:
            return set(self.permissions.mcp_proxy.allowed_service_aliases)
        return {
            name
            for svc in self.domain_pack.mcp_services
            for name in (
                svc.endpoint_param,
                svc.auth_credential_ref.slot
                if svc.auth_credential_ref.required
                else None,
            )
            if name
        }

    def preview(self, bound_slots: set[str]) -> dict[str, Any]:
        return {
            **self.model_dump(
                include={
                    "id",
                    "display_name",
                    "plugin_type",
                    "version",
                    "compatibility",
                    "permissions",
                }
            ),
            "missing_bindings": sorted(self.required_bindings() - bound_slots),
        }

    def require_bindings(self, bound_slots: set[str]) -> None:
        if self.required_bindings() - bound_slots:
            raise ValueError(
                "plugin.yaml: bindings: bind all required endpoints and credentials"
            )


class UniqueLoader(yaml.SafeLoader):
    def compose_node(self, parent, index):
        if self.check_event(yaml.AliasEvent):
            raise ValueError("aliases disabled")
        return super().compose_node(parent, index)

    def construct_mapping(self, node, deep=False):
        result = super().construct_mapping(node, deep)
        if len(result) != len(node.value) or any(
            not isinstance(k, str) for k in result
        ):
            raise ValueError("use distinct string keys")
        return result


def parse_manifest(raw: bytes) -> PluginManifest:
    if len(raw) > 256 * 1024:
        raise ValueError("plugin.yaml: reduce size to 256 KiB")
    try:
        manifest = PluginManifest.model_validate(yaml.load(raw, Loader=UniqueLoader))
    except ValidationError as exc:
        error = exc.errors(include_input=False, include_context=False)[0]
        path = ".".join(map(str, error["loc"])) or "entrypoint/domain_pack"
        raise ValueError(
            f"plugin.yaml: {path}: {error['type']}, check the manifest schema"
        ) from None
    except (yaml.YAMLError, ValueError, RecursionError, OverflowError):
        raise ValueError(
            "plugin.yaml: use valid YAML with unique string keys and no aliases"
        ) from None
    for key, actual in (
        ("agentscope", version("agentscope")),
        ("python", platform.python_version()),
        ("synapse_plugin_api", SYNAPSE_PLUGIN_API_VERSION),
    ):
        spec = getattr(manifest.compatibility, key)
        try:
            if spec.strip() and actual in SpecifierSet(spec):
                continue
        except InvalidSpecifier:
            pass
        raise ValueError(
            f"plugin.yaml: compatibility.{key}: select a version supporting {actual}"
        )
    return manifest
