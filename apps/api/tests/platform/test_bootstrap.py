from unittest.mock import MagicMock

from sqlmodel import Session, SQLModel, create_engine, select

from app.core.cache import CacheNamespace, redis_cache
from app.platform.bootstrap import init_db
from app.platform.bootstrap_navigation import seed_menus
from app.platform.bootstrap_rbac import (
    bind_role_menus,
    ensure_default_tenant_plan_menus,
)
from app.platform.core.authorization_models import Menu, Role, RoleMenu
from app.platform.core.tenancy_models import TenantPlan, TenantPlanMenu


def test_bootstrap_menu_bindings_deduplicate_repeated_menu_objects() -> None:
    session = MagicMock()
    session.exec.return_value.all.return_value = []
    menu = Menu(title="Shared permission", permission_code="example:read")
    plan = TenantPlan(code="default", name="Default", is_default=True)
    role = Role(code="admin", name="Admin")

    ensure_default_tenant_plan_menus(
        session=session,
        plan=plan,
        menus=[menu, menu],
    )

    plan_bindings = [
        call.args[0]
        for call in session.add.call_args_list
        if isinstance(call.args[0], TenantPlanMenu)
    ]
    assert len(plan_bindings) == 1

    session.reset_mock()
    session.exec.return_value.all.return_value = []
    bind_role_menus(session=session, role=role, menus=[menu, menu])

    role_bindings = [
        call.args[0]
        for call in session.add.call_args_list
        if isinstance(call.args[0], RoleMenu)
    ]
    assert len(role_bindings) == 1


def test_seed_menus_idempotent_for_shared_agent_permission_and_backfill() -> None:
    sqlite_engine = create_engine("sqlite://")
    SQLModel.metadata.tables["menu"].create(sqlite_engine)
    SQLModel.metadata.tables["rolemenu"].create(sqlite_engine)

    expected_visible_paths = {
        "/w/:workspaceId/agents",
        "/w/:workspaceId/agent-library",
        "/w/:workspaceId/chat",
        "/w/:workspaceId/sessions",
        "/w/:workspaceId/credential",
        "/w/:workspaceId/knowledge",
        "/w/:workspaceId/mcp",
        "/w/:workspaceId/skills",
        "/w/:workspaceId/bot",
        "/w/:workspaceId/schedule",
        "/w/:workspaceId/channel",
    }
    expected_hidden_paths = {
        "/w/:workspaceId/sop",
        "/w/:workspaceId/voice-profile",
    }
    expected_all_paths = expected_visible_paths | expected_hidden_paths

    with Session(sqlite_engine) as session:
        # Simulate an older database where two AgentScope menus existed without permission_code.
        session.add_all(
            [
                Menu(
                    title="智能体",
                    type="menu",
                    route_path="/w/:workspaceId/agent-library",
                    route_name="WorkspaceAgentLibrary",
                    icon="lucide:bot",
                    permission_code=None,
                    is_visible=True,
                    sort=11,
                ),
                Menu(
                    title="MCP",
                    type="menu",
                    route_path="/w/:workspaceId/mcp",
                    route_name="WorkspaceAgentMcp",
                    icon="lucide:plug",
                    permission_code=None,
                    is_visible=True,
                    sort=17,
                ),
            ]
        )
        session.commit()

        seed_menus(session=session)
        session.commit()
        seed_menus(session=session)
        session.commit()

        all_menus = session.exec(select(Menu)).all()
        agent_menus = [
            m
            for m in all_menus
            if m.type == "menu" and (m.route_path or "").startswith("/w/:workspaceId/")
            and m.route_path != "/w/:workspaceId/items"
        ]
        assert len(agent_menus) == 13
        assert {m.route_path for m in agent_menus} == expected_all_paths
        assert all(m.permission_code == "agent:read" for m in agent_menus)
        assert {m.route_path for m in agent_menus if m.is_visible} == expected_visible_paths
        assert {
            m.route_path for m in agent_menus if not m.is_visible
        } == expected_hidden_paths

    sqlite_engine.dispose()


def test_init_db_invalidates_access_caches(db, monkeypatch) -> None:
    invalidated: list[CacheNamespace] = []
    monkeypatch.setattr(redis_cache, "bump_namespace", invalidated.append)

    init_db(db)

    assert CacheNamespace.RBAC in invalidated
    assert CacheNamespace.MODULE_ACCESS in invalidated
    assert CacheNamespace.PUBLIC_SETTINGS in invalidated
