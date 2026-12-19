"""P2 contracts against the installed AgentScope 2.0.13 and filesystem."""

import asyncio
import io
import os
import sys
import zipfile
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi import HTTPException

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))


def test_installed_workspace_and_hub_surfaces():
    from agentscope.app._router._hub import hub_router
    from agentscope.app._router._workspace import workspace_router
    from agentscope.app._service._workspace import (
        TextFileSaveRequest,
        TextFileSnapshot,
        WorkspaceService,
    )
    from agentscope.app.hub import ClawSkillHub, GitHubMCPHub

    def methods(router):
        return {
            (route.path, method) for route in router.routes for method in route.methods
        }

    assert {
        ("/workspace/mcp", "GET"),
        ("/workspace/mcp", "POST"),
        ("/workspace/mcp/{mcp_name}", "DELETE"),
        ("/workspace/skill", "GET"),
        ("/workspace/skill/upload", "POST"),
        ("/workspace/skill/{skill_name}", "DELETE"),
        ("/workspace/directories", "GET"),
        ("/workspace/files", "GET"),
        ("/workspace/files/text", "GET"),
        ("/workspace/files/text", "PUT"),
        ("/workspace/files/download-token", "POST"),
    } <= methods(workspace_router)
    for name in ("mcp", "skill"):
        assert ("/hub/" + name + "/{hub_id}/cards", "GET") in methods(hub_router)
        assert (
            "/hub/" + name + "/{hub_id}/cards/{card_id:path}/install",
            "POST",
        ) in methods(hub_router)
    assert set(TextFileSnapshot.model_fields) == {"path", "text", "revision"}
    assert set(TextFileSaveRequest.model_fields) == {
        "text",
        "revision",
        "expected_path",
    }
    assert callable(WorkspaceService.install_skill)
    assert (
        ClawSkillHub(base_url="http://localhost:9999").base_url
        == "http://localhost:9999"
    )
    assert (
        GitHubMCPHub(base_url="http://localhost:9999").base_url
        == "http://localhost:9999"
    )


def test_stdio_native_remains_enforced_and_local_does_not_spawn():
    from agentscope.app._router._workspace import _stdio_rejection_reason
    from agentscope.mcp import MCPClient, StdioMCPConfig
    from extensions.workspace_resources import WorkspaceAssembly

    native = MCPClient(
        name="test", is_stateful=True, mcp_config=StdioMCPConfig(command="fixture-mcp")
    )
    assert _stdio_rejection_reason(native, frozenset())
    with pytest.raises(HTTPException, match="Allowed commands"):
        WorkspaceAssembly((), trusted_local=False).validate_mcp(native)
    with pytest.raises(HTTPException, match="sandbox"):
        WorkspaceAssembly(("fixture-mcp",), trusted_local=True).validate_mcp(native)
    WorkspaceAssembly(("fixture-mcp",), trusted_local=False).validate_mcp(native)


def test_local_workspace_manager_distinct_session_roots(tmp_path):
    from extensions.managed_workspace import SynapseLocalWorkspaceManager

    async def verify():
        manager = SynapseLocalWorkspaceManager(str(tmp_path))
        first = await manager.get_workspace(
            "actor", "agent", "session-a", "workspace-a"
        )
        again = await manager.get_workspace(
            "actor", "agent", "session-a", "workspace-a"
        )
        other = await manager.get_workspace(
            "actor", "agent", "session-b", "workspace-b"
        )
        assert first is again
        assert first.workdir != other.workdir
        assert not (Path(first.workdir) / ".mcp").exists()
        await manager.close_all()

    asyncio.run(verify())


def test_resource_reconcile_versions_and_removes():
    from extensions.workspace_resources import DesiredMounts, Mount, WorkspaceAssembly

    class Workspace:
        def __init__(self):
            self.mcps = {}
            self.events = []

        async def list_skills(self, **kwargs):
            return []

        async def add_mcp(self, client, **kwargs):
            self.events.append("add")
            self.mcps[client.name] = client

        async def remove_mcp(self, name, **kwargs):
            self.events.append("remove")
            self.mcps.pop(name)

    async def verify():
        ws = Workspace()
        assembly = WorkspaceAssembly((), trusted_local=True)
        mount = Mount(
            id=uuid4(),
            name="demo",
            revision=1,
            kind="mcp",
            mcp_config={
                "is_stateful": True,
                "mcp_config": {"type": "http_mcp", "url": "https://example.com/mcp"},
            },
        )
        for item in (mount, mount, mount.model_copy(update={"revision": 2})):
            result = await assembly.reconcile(
                ws, None, "ag", "sid", DesiredMounts(items=[item])
            )
            assert not result.failed
        assert ws.events == ["add", "remove", "add"]
        await assembly.reconcile(ws, None, "ag", "sid", DesiredMounts(items=[]))
        assert not ws.mcps
        bad = mount.model_copy(
            update={
                "mcp_config": {
                    "mcp_config": {"type": "stdio_mcp", "command": "blocked"}
                }
            }
        )
        assert (
            await assembly.reconcile(ws, None, "ag", "sid", DesiredMounts(items=[bad]))
        ).failed == [bad.id]

    asyncio.run(verify())


@pytest.mark.parametrize(
    "path",
    [
        "../x",
        "a/../../x",
        "/x",
        "a//x",
        "C:/x",
        "a\\x",
        "x%2fy",
        "x:stream",
        "skills/x",
        ".mcp",
        "nul.txt",
    ],
)
def test_browser_paths_are_portable_and_confined(path, tmp_path):
    from extensions.workspace_file_io import FileFault, operate

    with pytest.raises(FileFault) as fault:
        operate(tmp_path, "metadata", path, 200)
    assert fault.value.code == "invalid_path"


def test_files_crud_revision_and_download_limits(tmp_path):
    from extensions.workspace_file_io import FileFault, operate

    (tmp_path / "reports").mkdir()
    operate(tmp_path, "create", "reports/note.txt", 1024, content="初稿".encode())
    assert operate(tmp_path, "list", "", 1024) == [
        {"name": "reports", "is_dir": True, "size": None}
    ]
    assert operate(tmp_path, "list", "reports", 1024) == [
        {"name": "note.txt", "is_dir": False, "size": len("初稿".encode())},
    ]
    snapshot = operate(tmp_path, "text", "reports/note.txt", 1024)
    assert snapshot["text"] == "初稿"
    operate(
        tmp_path, "write", "reports/note.txt", 1024, snapshot["revision"], b"updated"
    )
    for op, path, limit, code in [
        ("write", "reports/note.txt", 1024, "conflict"),
        ("download", "reports/note.txt", 2, "oversize"),
    ]:
        with pytest.raises(FileFault) as fault:
            operate(tmp_path, op, path, limit, snapshot["revision"], b"third")
        assert fault.value.code == code
    (tmp_path / "binary.bin").write_bytes(b"\xff\x00")
    with pytest.raises(FileFault) as fault:
        operate(tmp_path, "text", "binary.bin", 10)
    assert fault.value.code == "binary"
    assert operate(tmp_path, "download", "binary.bin", 10) == b"\xff\x00"
    operate(tmp_path, "delete", "reports/note.txt", 1024)
    assert operate(tmp_path, "list", "reports", 1024) == []


def test_links_are_excluded_and_never_followed(tmp_path):
    from extensions.workspace_file_io import FileFault, operate

    root = tmp_path / "workspace"
    root.mkdir()
    external = tmp_path / "fixture.txt"
    external.write_text("outside")
    os.link(external, root / "hard.txt")
    with pytest.raises(FileFault):
        operate(root, "download", "hard.txt", 1024)
    try:
        (root / "directory-link").symlink_to(tmp_path, target_is_directory=True)
    except OSError:
        if os.name != "nt":
            raise
        import subprocess

        result = subprocess.run(
            [
                "cmd.exe",
                "/d",
                "/c",
                "mklink",
                "/J",
                str(root / "directory-link"),
                str(tmp_path),
            ],
            capture_output=True,
        )
        assert result.returncode == 0, result.stderr
    for method in ("metadata", "text", "write", "download", "delete"):
        with pytest.raises(FileFault):
            operate(root, method, "directory-link/fixture.txt", 1024)
    assert external.read_text() == "outside"
    assert operate(root, "list", "", 1024) == []


def test_hub_skill_preserves_files_and_rejects_unsafe_archive_members():
    from extensions.hub_packages import normalize_package

    def bundle(additional):
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as archive:
            archive.writestr(
                "skill/SKILL.md",
                "---\nname: test\ndescription: Test\n---\nTest instructions",
            )
            archive.writestr(additional, "reference")
        return buffer.getvalue()

    result = normalize_package("zip", bundle("skill/reference.txt"))
    assert result["instructions"] == "Test instructions"
    assert result["files"]["reference.txt"] == "cmVmZXJlbmNl"
    with pytest.raises(ValueError):
        normalize_package("zip", bundle("skill/../fixture.txt"))
