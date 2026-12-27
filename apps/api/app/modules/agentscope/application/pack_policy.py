"""The explicit agent binding takes precedence over a workspace default."""

from sqlmodel import select

from ..infrastructure.persistence.plugin_models import PluginBinding, PluginVersion


def selected_pack(session, ws, agent):
    candidates = session.exec(
        select(PluginBinding).where(
            PluginBinding.enabled,
            PluginBinding.plugin_type == "domain_pack",
            (
                (PluginBinding.target_kind == "agent")
                & (PluginBinding.target_id == agent.id)
            )
            | (
                (PluginBinding.target_kind == "workspace")
                & (PluginBinding.target_id == ws.workspace_id)
            ),
        )
    ).all()
    candidates = [b for b in candidates if b.target_kind == "agent"] or candidates
    return candidates


def inbound_defaults(session, ws, agent):
    configured = agent.config_json.get("inbound_pipeline") or {}
    retention = configured.get("readonly_retention") or {}
    if "enabled" in retention:
        return configured
    bindings = selected_pack(session, ws, agent)
    if len(bindings) != 1 or bindings[0].health_state != "healthy":
        return configured
    binding = bindings[0]
    version = session.get(PluginVersion, binding.active_version_id)
    if (
        not version
        or version.lifecycle_state != "active"
        or version.sha256 != binding.pinned_sha256
    ):
        return configured
    defaults = version.manifest_json["domain_pack"].get(
        "recommended_agent_defaults", {}
    )
    if defaults.get("retain_readonly_results") is True:
        return {**configured, "readonly_retention": {**retention, "enabled": True}}
    return configured
