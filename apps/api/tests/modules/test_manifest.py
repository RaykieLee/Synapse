from pathlib import Path

import pytest
from fastapi import FastAPI
from starlette.routing import NoMatchFound

from app.api.main import create_api_router
from app.models import ModuleDesiredState, ModuleObservedState, ModuleRegistry
from app.modules.access import validate_module_runtime
from app.modules.contracts import MigrationSpec, ModuleDefinition
from app.modules.events import validate_event_contracts
from app.modules.manifest import (
    build_manifest,
    load_manifest_file,
    manifest_digest,
    resolve_module_definitions,
    write_manifest,
)
from app.modules.registry import get_module_definitions


def app_for(edition: str) -> FastAPI:
    app = FastAPI()
    app.include_router(create_api_router(edition=edition), prefix="/api/v1")
    return app


def schema_paths_for(edition: str) -> set[str]:
    return set(app_for(edition).openapi()["paths"])


def test_base_edition_contains_only_platform_routes() -> None:
    app = app_for("base")
    paths = set(app.openapi()["paths"])

    assert "/api/v1/platform/modules/manifest" in paths
    assert "/api/v1/items" not in paths
    assert "/api/v1/gateway/providers" not in paths
    with pytest.raises(NoMatchFound):
        app.url_path_for("native_proxy", path="agent/")


def test_items_edition_includes_all_delivered_business_modules() -> None:
    manifest = build_manifest(edition="items")
    app = app_for("items")
    paths = set(app.openapi()["paths"])

    assert [module.code for module in manifest.modules] == ["platform", "items", "gateway", "agentscope"]
    assert manifest.schema_version == 2
    assert len(manifest.source_revision) == 40
    assert manifest.modules[0].migration_heads
    assert manifest.modules[0].openapi_sha256.startswith("sha256:")
    assert "/api/v1/items" in paths
    assert "/api/v1/gateway/providers" in paths
    assert app.url_path_for("native_proxy", path="agent/") == "/api/v1/ai/native/agent/"
    assert manifest.manifest_digest == manifest_digest(manifest.canonical_payload())

    assert build_manifest(edition="items") == manifest


def test_manifest_digest_changes_with_module_contract_inputs(monkeypatch) -> None:
    baseline = build_manifest(edition="base")

    monkeypatch.setattr(
        "app.modules.manifest.module_migration_heads", lambda **_kwargs: ["next-head"]
    )
    changed_head = build_manifest(edition="base")

    assert changed_head.manifest_digest != baseline.manifest_digest

    monkeypatch.undo()
    monkeypatch.setattr(
        "app.modules.manifest.module_openapi_sha256",
        lambda _definition: "sha256:changed-contract",
    )
    changed_openapi = build_manifest(edition="base")
    assert changed_openapi.manifest_digest != baseline.manifest_digest


def test_manifest_file_is_verified_against_current_definitions(tmp_path: Path) -> None:
    output = tmp_path / "build-manifest.json"
    expected = write_manifest(edition="items", output=output)

    assert load_manifest_file(output) == expected

    output.write_text(
        output.read_text(encoding="utf-8").replace('"items"', '"base"', 1),
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match="digest"):
        load_manifest_file(output)


def test_manifest_file_load_does_not_require_git_at_runtime(
    monkeypatch, tmp_path: Path
) -> None:
    output = tmp_path / "build-manifest.json"
    expected = write_manifest(edition="base", output=output)

    monkeypatch.setattr(
        "app.modules.manifest.source_revision",
        lambda: (_ for _ in ()).throw(AssertionError("git must not be called")),
    )
    assert load_manifest_file(output) == expected


def test_module_dependency_cycles_are_rejected() -> None:
    definitions = {
        "first": ModuleDefinition(
            code="first",
            version="1.0.0",
            dependencies=("second",),
            routers=(),
            api_prefix="/first",
            permission_prefix="first",
            migration=MigrationSpec(namespace="first", schema="first"),
        ),
        "second": ModuleDefinition(
            code="second",
            version="1.0.0",
            dependencies=("first",),
            routers=(),
            api_prefix="/second",
            permission_prefix="second",
            migration=MigrationSpec(namespace="second", schema="second"),
        ),
    }

    with pytest.raises(ValueError, match="cycle"):
        resolve_module_definitions(["first"], definitions)


def test_edition_fails_closed_when_a_registered_module_is_missing() -> None:
    definitions = {"platform": get_module_definitions()["platform"]}

    with pytest.raises(ValueError, match="unknown module: items"):
        build_manifest(edition="items", definitions=definitions)


def test_runtime_validation_rejects_enabled_module_absent_from_manifest(db) -> None:
    registry = ModuleRegistry(
        code="unbundled",
        version="1.0.0",
        desired_state=ModuleDesiredState.ENABLED,
        observed_state=ModuleObservedState.READY,
        manifest_digest="sha256:test",
    )
    db.add(registry)
    db.commit()
    try:
        with pytest.raises(RuntimeError, match="unbundled"):
            validate_module_runtime(db)
    finally:
        db.delete(registry)
        db.commit()


def test_platform_event_contracts_cover_published_events() -> None:
    definition = get_module_definitions()["platform"]

    assert {
        (contract.event_type, contract.version, contract.allow_zero_subscribers)
        for contract in definition.event_publishers
    } == {
        ("platform.module.observed_state.changed", 1, True),
        ("platform.department.archived", 1, True),
        ("platform.post.archived", 1, True),
        ("platform.tenant.archived", 1, True),
        ("platform.user.archived", 1, True),
        ("platform.user.anonymized", 1, True),
        ("platform.workspace.archived", 1, True),
        ("platform.workspace_member.revoked", 1, True),
    }
    validate_event_contracts((definition,))


def test_items_publishes_a_versioned_public_event_contract() -> None:
    definition = get_module_definitions()["items"]

    assert [(event.event_type, event.version) for event in definition.event_publishers] == [
        ("items.item.changed", 1)
    ]


def test_edition_schemas_expose_m1_agentscope_routes() -> None:
    from fastapi import FastAPI

    from app.api.main import create_api_router

    items_app = FastAPI()
    items_app.include_router(create_api_router(edition="items"), prefix="/api/v1")
    items_paths = set(items_app.openapi()["paths"])
    for expected in (
        "/api/v1/ai/agents",
        "/api/v1/ai/credentials",
        "/api/v1/ai/models",
        "/api/v1/ai/sessions",
        "/api/v1/ai/sessions/{session_id}/messages",
        "/api/v1/ai/sessions/{session_id}/stream",
        "/api/v1/ai/sessions/{session_id}/interrupt",
    ):
        assert expected in items_paths

    base_app = FastAPI()
    base_app.include_router(create_api_router(edition="base"), prefix="/api/v1")
    base_paths = set(base_app.openapi()["paths"])
    assert not any(path.startswith("/api/v1/ai/") for path in base_paths)


def test_edition_schemas_expose_m2_agentscope_routes() -> None:
    from fastapi import FastAPI

    from app.api.main import create_api_router

    items_app = FastAPI()
    items_app.include_router(create_api_router(edition="items"), prefix="/api/v1")
    items_paths = set(items_app.openapi()["paths"])
    for expected in (
        "/api/v1/ai/sessions/{session_id}/approvals/{approval_id}",
        "/api/v1/ai/resources/{kind}",
        "/api/v1/ai/resources/{kind}/{resource_id}",
        "/api/v1/ai/tool-policies",
        "/api/v1/ai/tool-policies/{tool_name}",
        "/api/v1/ai/tool-audits",
        "/api/v1/ai/schedules",
        "/api/v1/ai/schedules/{schedule_id}",
        "/api/v1/ai/schedules/{schedule_id}/run",
        "/api/v1/ai/schedules/{schedule_id}/dispatches",
    ):
        assert expected in items_paths

    definition = get_module_definitions()["agentscope"]
    assert {(c.event_type, c.version) for c in definition.event_subscribers} == {
        ("platform.workspace.archived", 1),
        ("platform.workspace_member.revoked", 1),
    }
    assert "agentscope.runtime-schedules" in definition.schedules

    base_app = FastAPI()
    base_app.include_router(create_api_router(edition="base"), prefix="/api/v1")
    base_paths = set(base_app.openapi()["paths"])
    assert not any(path.startswith("/api/v1/ai/") for path in base_paths)


def test_edition_schemas_expose_native_knowledge_routes() -> None:
    from fastapi import FastAPI

    from app.api.main import create_api_router

    app = FastAPI()
    app.include_router(create_api_router(edition="items"), prefix="/api/v1")
    paths = set(app.openapi()["paths"])

    expected_native_knowledge_paths = {
        "/api/v1/ai/knowledge-bases",
        "/api/v1/ai/knowledge-bases/{kb_id}",
        "/api/v1/ai/knowledge-bases/{kb_id}/documents",
        "/api/v1/ai/knowledge-bases/{kb_id}/documents/{doc_id}",
        "/api/v1/ai/knowledge-bases/{kb_id}/documents/{doc_id}/chunks",
        "/api/v1/ai/knowledge-bases/{kb_id}/documents/{doc_id}/retry",
        "/api/v1/ai/knowledge-bases/{kb_id}/search",
    }
    assert expected_native_knowledge_paths.issubset(paths)
    assert not any(path.startswith("/api/v1/ai/knowledge/") for path in paths)

    base_app = FastAPI()
    base_app.include_router(create_api_router(edition="base"), prefix="/api/v1")
    base_paths = set(base_app.openapi()["paths"])
    assert not any(path.startswith("/api/v1/ai/knowledge") for path in base_paths)
